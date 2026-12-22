import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DATA_DIR } from "./db/client.ts";

/**
 * Every draft comes from Claude with a schema, so the rest of the app only ever sees validated
 * objects. Two ways in:
 *
 * - `ANTHROPIC_API_KEY` (or `HERALD_LLM=api` with an `ant auth login` profile) uses the Messages
 *   API through the SDK, billed to that Console account.
 * - Otherwise the local `claude` CLI runs headless with `--json-schema`, on your Claude
 *   subscription. No key needed.
 */

export interface Ask<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Lets Claude search and read the web, for news and for finding posts to answer. */
  web?: boolean;
  model: string;
  effort: "low" | "medium" | "high";
  /** Shown in errors and logs. */
  label: string;
}

export type LlmMode = "api" | "cli" | "none";

export class LlmError extends Error {
  override name = "LlmError";
}

const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";
// The CLI runs in an empty folder, so no project's CLAUDE.md or settings leak into a draft.
const WORKDIR = join(DATA_DIR, "llm");

/**
 * Whether the CLI has a sign-in to use: a token in the environment, or the credentials file
 * `claude` writes on Linux and Windows. macOS keeps it in the Keychain, so there we trust it.
 */
function cliSignedIn(): boolean {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN || process.platform === "darwin") return true;
  const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  return existsSync(join(dir, ".credentials.json"));
}

export class Llm {
  private client: Anthropic | null = null;
  readonly mode: LlmMode;
  readonly detail: string;

  constructor() {
    const env = process.env;
    const wantsApi =
      env.HERALD_LLM === "api" || (!!env.ANTHROPIC_API_KEY && env.HERALD_LLM !== "cli");
    const cli = Bun.which(CLAUDE_BIN);
    if (wantsApi) {
      this.client = new Anthropic();
      this.mode = "api";
      this.detail = "Claude API";
    } else if (cli && cliSignedIn()) {
      this.mode = "cli";
      this.detail = env.CLAUDE_CODE_OAUTH_TOKEN
        ? "Claude Code with your subscription token"
        : "Claude Code on this machine";
    } else if (cli) {
      this.mode = "none";
      this.detail =
        "Claude Code is installed but not signed in. Set CLAUDE_CODE_OAUTH_TOKEN (from claude setup-token) or ANTHROPIC_API_KEY.";
    } else {
      this.mode = "none";
      this.detail = "Install Claude Code or set ANTHROPIC_API_KEY";
    }
    mkdirSync(WORKDIR, { recursive: true });
  }

  async ask<T>(ask: Ask<T>): Promise<T> {
    if (this.mode === "none") throw new LlmError(this.detail);
    const started = Date.now();
    try {
      return this.mode === "api" ? await this.viaApi(ask) : await this.viaCli(ask);
    } finally {
      console.log(`[herald] llm ${ask.label} took ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  }

  private async viaApi<T>(ask: Ask<T>): Promise<T> {
    const client = this.client as Anthropic;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: ask.prompt }];
    const tools: Anthropic.Beta.BetaToolUnion[] = ask.web
      ? [
          { type: "web_search_20260318", name: "web_search", max_uses: 6 },
          { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 },
        ]
      : [];
    // Server tools can pause a long turn; it resumes by sending the partial answer back.
    for (let round = 0; round < 4; round += 1) {
      const response = await client.beta.messages.parse({
        model: ask.model,
        max_tokens: 16_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: ask.system,
        messages,
        ...(tools.length ? { tools } : {}),
        output_config: { effort: ask.effort, format: betaZodOutputFormat(ask.schema) },
      });
      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      if (response.stop_reason === "refusal") {
        throw new LlmError(`Claude declined to write the ${ask.label}`);
      }
      if (response.stop_reason !== "end_turn" || !response.parsed_output) {
        throw new LlmError(`The ${ask.label} came back incomplete (${response.stop_reason})`);
      }
      return response.parsed_output as T;
    }
    throw new LlmError(`The ${ask.label} took too many rounds`);
  }

  private async viaCli<T>(ask: Ask<T>): Promise<T> {
    // The CLI validates the schema itself and does not resolve the `$schema` meta reference.
    const { $schema: _meta, ...schema } = z.toJSONSchema(ask.schema, { target: "draft-2020-12" });
    const args = [
      CLAUDE_BIN,
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(schema),
      "--model",
      ask.model,
      "--effort",
      ask.effort,
      "--no-session-persistence",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--system-prompt",
      ask.system,
    ];
    if (ask.web) args.push("--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch");
    else args.push("--tools", "");

    const child = Bun.spawn(args, {
      cwd: WORKDIR,
      stdin: new TextEncoder().encode(ask.prompt),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: "herald" },
    });
    const timer = setTimeout(() => child.kill(), (ask.web ? 12 : 6) * 60_000);
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    clearTimeout(timer);

    let result: { is_error?: boolean; result?: string; structured_output?: unknown } | null = null;
    try {
      result = JSON.parse(out);
    } catch {
      // Falls through to the error below with whatever the CLI printed.
    }
    if (!result || code !== 0 || result.is_error) {
      const reason = (result?.result || err || out || `exit code ${code}`).trim().slice(0, 400);
      throw new LlmError(`Claude Code could not write the ${ask.label}: ${reason}`);
    }
    const parsed = ask.schema.safeParse(result.structured_output);
    if (!parsed.success) {
      throw new LlmError(
        `The ${ask.label} did not match its shape: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      );
    }
    return parsed.data;
  }
}

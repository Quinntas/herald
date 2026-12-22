/**
 * Sends your work from this computer to a Herald running elsewhere (Dokploy, a VPS). The server
 * cannot see your repositories, your T3 Code threads or your Firefox, so this does the reading
 * here and posts the result to it:
 *
 *   - commits in your local repositories and your GitHub pull requests (through `gh`),
 *   - your recent T3 Code threads (Herald pulls the takeaways out on the server),
 *   - the LinkedIn session from your everyday Firefox, so the server can post approved comments.
 *
 *   HERALD_URL=https://herald.example.com HERALD_SYNC_TOKEN=... bun run sync
 *   bun run sync --watch          keep going, every 6 hours
 *   bun run sync --days 30        look further back
 *   bun run sync --no-linkedin    leave the LinkedIn session out
 *
 * The token is in Herald under Settings → Sync from your computer. Put both in .env to skip typing.
 */
import { collectActivity, discoverRepos, gitIdentity } from "../src/server/activity.ts";
import { firefoxLinkedInSession } from "../src/server/firefox.ts";
import { DEFAULT_SETTINGS } from "../src/server/store.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

const url = (option("url") ?? process.env.HERALD_URL ?? "").replace(/\/$/, "");
const token = option("token") ?? process.env.HERALD_SYNC_TOKEN ?? "";
const days = Number(option("days") ?? 14);
if (!url || !token) {
  console.error(
    "Set HERALD_URL and HERALD_SYNC_TOKEN (Settings → Sync from your computer), or pass --url and --token.",
  );
  process.exit(1);
}

async function once() {
  const identity = await gitIdentity().catch(() => ({ names: [] as string[], login: "" }));
  const repos = await discoverRepos(identity.names).catch(() => []);
  const settings = {
    ...DEFAULT_SETTINGS,
    sources: {
      ...DEFAULT_SETTINGS.sources,
      repos,
      authors: identity.names,
      github: identity.login,
    },
  };
  const { items, errors } = await collectActivity(settings, days);
  const linkedin = flag("no-linkedin") ? null : firefoxLinkedInSession();
  const response = await fetch(`${url}/api/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      items,
      linkedin,
      from: `${process.env.COMPUTERNAME ?? process.env.HOSTNAME ?? "your computer"}`,
    }),
  });
  const answer = (await response.json().catch(() => ({}))) as { detail?: string; error?: string };
  const threads = items.filter((item) => item.kind === "thread").length;
  const stamp = new Date().toLocaleString();
  if (!response.ok) {
    console.error(`[${stamp}] Herald refused: ${answer.error ?? response.status}`);
    return false;
  }
  console.log(
    `[${stamp}] Sent ${items.length - threads} commits and PRs from ${repos.length} repositories and ${threads} T3 threads${linkedin ? ", plus your LinkedIn session" : ""}. ${answer.detail ?? ""}`,
  );
  if (errors.length) console.log(`  Skipped: ${errors.slice(0, 3).join("; ")}`);
  return true;
}

const ok = await once().catch((error: unknown) => {
  console.error(
    `Could not reach Herald at ${url}: ${error instanceof Error ? error.message : String(error)}`,
  );
  return false;
});
if (flag("watch")) {
  setInterval(
    () => void once().catch((error: unknown) => console.error(String(error))),
    6 * 3_600_000,
  );
} else if (!ok) process.exit(1);

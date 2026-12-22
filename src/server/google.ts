import type { GmailMessage } from "./mail.ts";
import type { Vault } from "./vault.ts";

/**
 * Gmail and Drive through your own Google Cloud OAuth client, with the narrowest scopes that do
 * the job: `gmail.send` sends mail, `gmail.readonly` reads it to find replies to your
 * applications, and `drive.file` reaches only the files Herald creates (your CVs, converted to
 * PDF, and an archive of what was published). Google lets you leave any of them out when you
 * connect; without the reading one, everything else still works.
 */

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const READ_MAIL = "https://www.googleapis.com/auth/gmail.readonly";
const SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  READ_MAIL,
  "https://www.googleapis.com/auth/drive.file",
];
const FOLDER = "application/vnd.google-apps.folder";

export interface GoogleSession {
  refreshToken: string;
  accessToken: string;
  expiresAt: number;
  email: string;
  folderId: string | null;
  /** What you allowed. Missing on sessions from before Herald could read mail. */
  scopes?: string[];
}

export class GoogleError extends Error {
  override name = "GoogleError";
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export interface Attachment {
  name: string;
  type: string;
  bytes: Uint8Array;
}

const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** RFC 2047, so names and subjects with accents arrive intact. */
const header = (text: string) =>
  /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`;

export function mime(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachments: Attachment[];
}): string {
  const boundary = `herald-${crypto.randomUUID()}`;
  const lines = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${header(input.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(input.text).toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  for (const file of input.attachments) {
    lines.push(
      `--${boundary}`,
      `Content-Type: ${file.type}; name="${header(file.name)}"`,
      `Content-Disposition: attachment; filename="${header(file.name)}"`,
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(file.bytes).toString("base64").replace(/.{76}/g, "$&\r\n"),
    );
  }
  lines.push(`--${boundary}--`, "");
  return lines.join("\r\n");
}

export class Google {
  private refreshing: Promise<GoogleSession> | null = null;

  constructor(
    private readonly vault: Vault,
    private readonly clientId: string | undefined,
    private readonly clientSecret: string | undefined,
    private readonly redirectUri: string,
  ) {}

  get configured() {
    return Boolean(this.clientId && this.clientSecret);
  }

  session() {
    return this.vault.get<GoogleSession>("google");
  }

  authorizeUrl(state: string): string {
    if (!this.clientId) throw new GoogleError("Set GOOGLE_CLIENT_ID in .env first");
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    return `${AUTH}?${params}`;
  }

  private async token(params: Record<string, string>) {
    const response = await fetch(TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.clientId ?? "",
        client_secret: this.clientSecret ?? "",
        ...params,
      }),
    });
    const data = (await response.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    } | null;
    if (!response.ok || !data?.access_token) {
      const reason = data?.error_description ?? data?.error ?? `status ${response.status}`;
      throw new GoogleError(
        data?.error === "invalid_grant"
          ? "Google signed Herald out. Reconnect Google in Settings."
          : `Google: ${reason}`,
        response.status,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
  }

  async finish(code: string): Promise<GoogleSession> {
    const data = await this.token({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.redirectUri,
    });
    if (!data.refresh_token) {
      throw new GoogleError(
        "Google sent no refresh token. Remove Herald's access in your Google account and connect again.",
      );
    }
    const me = (await this.fetch(
      data.access_token,
      "https://openidconnect.googleapis.com/v1/userinfo",
    )) as {
      email: string;
    };
    const session: GoogleSession = {
      refreshToken: data.refresh_token,
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      email: me.email,
      folderId: null,
      scopes: data.scope?.split(" ") ?? [],
    };
    await this.vault.set("google", session);
    session.folderId = await this.folder(session).catch(() => null);
    return session;
  }

  async disconnect() {
    const session = await this.session();
    if (session) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${session.refreshToken}`, {
        method: "POST",
      }).catch(() => {});
    }
    await this.vault.delete("google");
  }

  private async live(): Promise<GoogleSession> {
    const session = await this.session();
    if (!session) throw new GoogleError("Connect Google in Settings first");
    if (session.expiresAt > Date.now() + 60_000) return session;
    this.refreshing ??= (async () => {
      const data = await this.token({
        grant_type: "refresh_token",
        refresh_token: session.refreshToken,
      });
      const next = {
        ...session,
        accessToken: data.access_token,
        expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      };
      await this.vault.set("google", next);
      return next;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async fetch(token: string, url: string, init: RequestInit = {}): Promise<unknown> {
    const response = await fetch(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...(init.headers as object) },
    });
    if (!response.ok) {
      const text = await response.text();
      let message = text.slice(0, 300);
      try {
        message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message;
      } catch {
        // Keep the raw text.
      }
      throw new GoogleError(`Google ${response.status}: ${message}`, response.status);
    }
    const type = response.headers.get("content-type") ?? "";
    return type.includes("json") ? response.json() : new Uint8Array(await response.arrayBuffer());
  }

  private async api(url: string, init: RequestInit = {}) {
    return this.fetch((await this.live()).accessToken, url, init);
  }

  async send(input: { to: string; subject: string; text: string; attachments: Attachment[] }) {
    const session = await this.live();
    const raw = mime({ from: session.email, ...input });
    return (await this.api("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ raw: b64url(raw) }),
    })) as { id: string; threadId: string };
  }

  /** You allowed reading mail when you connected. */
  async canRead(): Promise<boolean> {
    return Boolean((await this.session())?.scopes?.includes(READ_MAIL));
  }

  /** Ids of the messages a Gmail search finds, newest first. */
  async searchMail(query: string, most: number): Promise<string[]> {
    const ids: string[] = [];
    let page = "";
    do {
      const params = new URLSearchParams({ q: query, maxResults: String(Math.min(100, most)) });
      if (page) params.set("pageToken", page);
      const data = (await this.api(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
      )) as { messages?: { id: string }[]; nextPageToken?: string };
      ids.push(...(data.messages ?? []).map((message) => message.id));
      page = data.nextPageToken ?? "";
    } while (page && ids.length < most);
    return ids.slice(0, most);
  }

  async mail(id: string, format: "full" | "metadata" = "full"): Promise<GmailMessage> {
    return (await this.api(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=${format}`,
    )) as GmailMessage;
  }

  /** Herald's folder in Drive, made on first use. */
  private async folder(session?: GoogleSession): Promise<string> {
    const current = session ?? (await this.live());
    if (current.folderId) return current.folderId;
    const made = (await this.fetch(
      current.accessToken,
      "https://www.googleapis.com/drive/v3/files",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Herald", mimeType: FOLDER }),
      },
    )) as { id: string };
    await this.vault.set("google", { ...current, folderId: made.id });
    return made.id;
  }

  async folderUrl(): Promise<string | null> {
    const session = await this.session();
    return session?.folderId ? `https://drive.google.com/drive/folders/${session.folderId}` : null;
  }

  async upload(input: {
    name: string;
    type: string;
    bytes: Uint8Array;
    /** Set to a Google Docs type to convert on upload. */
    convertTo?: string;
  }): Promise<{ id: string; webViewLink?: string }> {
    const parent = await this.folder();
    const boundary = `herald-${crypto.randomUUID()}`;
    const metadata = {
      name: input.name,
      parents: [parent],
      ...(input.convertTo ? { mimeType: input.convertTo } : {}),
    };
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${input.type}\r\n\r\n`,
      ),
      Buffer.from(input.bytes),
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    return (await this.api(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
      {
        method: "POST",
        headers: { "content-type": `multipart/related; boundary=${boundary}` },
        body,
      },
    )) as { id: string; webViewLink?: string };
  }

  async exportPdf(fileId: string): Promise<Uint8Array> {
    return (await this.api(
      `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=application/pdf`,
    )) as Uint8Array;
  }
}

import type { Vault } from "./vault.ts";

/**
 * LinkedIn through its official API: "Sign In with LinkedIn using OpenID Connect" for who you are
 * and "Share on LinkedIn" (w_member_social) for posts with images. Both are self-serve products
 * on a developer app. Tokens last 60 days; LinkedIn gives personal apps no refresh token, so the
 * app reminds you to reconnect before they run out.
 */

const AUTH = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const API = "https://api.linkedin.com";
const SCOPES = ["openid", "profile", "email", "w_member_social"];

export interface LinkedInSession {
  accessToken: string;
  expiresAt: number;
  person: string;
  name: string;
  picture: string | null;
}

export class LinkedInError extends Error {
  override name = "LinkedInError";
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** Raised when the API will not take a comment, so the signed-in browser posts it instead. */
export class NeedsBrowser extends Error {
  override name = "NeedsBrowser";
}

/** The newest monthly API version that is surely live: last month's. */
function apiVersion(now = new Date()): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Finds the activity, share or ugcPost URN in any LinkedIn post link. Articles have none. */
export function urnFromUrl(url: string): string | null {
  const direct = url.match(/urn:li:(activity|share|ugcPost):(\d+)/);
  if (direct) return `urn:li:${direct[1]}:${direct[2]}`;
  const decoded = decodeURIComponent(url).match(/urn:li:(activity|share|ugcPost):(\d+)/);
  if (decoded) return `urn:li:${decoded[1]}:${decoded[2]}`;
  const slug = url.match(/-(activity|share|ugcPost)-(\d{15,})/);
  return slug ? `urn:li:${slug[1]}:${slug[2]}` : null;
}

export class LinkedIn {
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
    return this.vault.get<LinkedInSession>("linkedin");
  }

  async live(): Promise<LinkedInSession> {
    const session = await this.session();
    if (!session) throw new LinkedInError("Connect LinkedIn in Settings first");
    if (session.expiresAt < Date.now() + 60_000) {
      throw new LinkedInError("Your LinkedIn connection expired. Reconnect it in Settings.");
    }
    return session;
  }

  authorizeUrl(state: string): string {
    if (!this.clientId) throw new LinkedInError("Set LINKEDIN_CLIENT_ID in .env first");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      state,
      scope: SCOPES.join(" "),
    });
    return `${AUTH}?${params}`;
  }

  async finish(code: string): Promise<LinkedInSession> {
    const response = await fetch(TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: this.redirectUri,
        client_id: this.clientId ?? "",
        client_secret: this.clientSecret ?? "",
      }),
    });
    const token = (await response.json().catch(() => null)) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    } | null;
    if (!response.ok || !token?.access_token) {
      throw new LinkedInError(token?.error_description ?? `LinkedIn answered ${response.status}`);
    }
    const me = (await this.call(token.access_token, "GET", "/v2/userinfo")) as {
      sub: string;
      name?: string;
      picture?: string;
    };
    const session: LinkedInSession = {
      accessToken: token.access_token,
      expiresAt: Date.now() + (token.expires_in ?? 60 * 86_400) * 1000,
      person: `urn:li:person:${me.sub}`,
      name: me.name ?? "LinkedIn member",
      picture: me.picture ?? null,
    };
    await this.vault.set("linkedin", session);
    return session;
  }

  async disconnect() {
    await this.vault.delete("linkedin");
  }

  private async call(
    token: string,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<unknown> {
    const response = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "x-restli-protocol-version": "2.0.0",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = text.slice(0, 300);
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? message;
      } catch {
        // Not JSON; the raw text is the best explanation there is.
      }
      throw new LinkedInError(`LinkedIn ${response.status}: ${message}`, response.status);
    }
    const id = response.headers.get("x-restli-id");
    if (!text) return { id };
    const data = JSON.parse(text) as Record<string, unknown>;
    return id ? { ...data, id } : data;
  }

  private async uploadImage(session: LinkedInSession, bytes: Uint8Array): Promise<string> {
    const registered = (await this.call(
      session.accessToken,
      "POST",
      "/v2/assets?action=registerUpload",
      {
        registerUploadRequest: {
          recipes: ["urn:li:digitalmediaRecipe:feedshare-image"],
          owner: session.person,
          serviceRelationships: [
            { relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" },
          ],
        },
      },
    )) as {
      value: {
        asset: string;
        uploadMechanism: Record<string, { uploadUrl: string }>;
      };
    };
    const mechanism = Object.values(registered.value.uploadMechanism)[0];
    if (!mechanism) throw new LinkedInError("LinkedIn gave no upload address for the image");
    const upload = await fetch(mechanism.uploadUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${session.accessToken}` },
      body: new Blob([new Uint8Array(bytes)]),
    });
    if (!upload.ok)
      throw new LinkedInError(`Image upload failed (${upload.status})`, upload.status);
    return registered.value.asset;
  }

  /** Publishes text with images and returns the post's address. */
  async publish(
    text: string,
    images: { bytes: Uint8Array; alt: string; title: string }[],
  ): Promise<{ urn: string; url: string }> {
    const session = await this.live();
    const media = [];
    for (const image of images) {
      const asset = await this.uploadImage(session, image.bytes);
      media.push({
        status: "READY",
        media: asset,
        description: { text: image.alt.slice(0, 200) },
        title: { text: image.title.slice(0, 200) },
      });
    }
    const created = (await this.call(session.accessToken, "POST", "/v2/ugcPosts", {
      author: session.person,
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": {
          shareCommentary: { text },
          shareMediaCategory: media.length ? "IMAGE" : "NONE",
          ...(media.length ? { media } : {}),
        },
      },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    })) as { id?: string };
    const urn = created.id ?? "";
    return {
      urn,
      url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : "https://www.linkedin.com/feed/",
    };
  }

  /**
   * Comments through the API when LinkedIn allows it for this app. Commenting is part of the
   * Community Management product, which most personal apps don't have, so a refusal hands the
   * comment to the signed-in browser.
   */
  async comment(postUrl: string, text: string): Promise<void> {
    const session = await this.live();
    const urn = urnFromUrl(postUrl);
    if (!urn) throw new NeedsBrowser("This link has no post id the API understands");
    const path = `/rest/socialActions/${encodeURIComponent(urn)}/comments`;
    try {
      await this.call(
        session.accessToken,
        "POST",
        path,
        { actor: session.person, object: urn, message: { text } },
        { "linkedin-version": apiVersion() },
      );
    } catch (error) {
      if (error instanceof LinkedInError && [400, 401, 403, 404, 422, 426].includes(error.status)) {
        throw new NeedsBrowser(error.message);
      }
      throw error;
    }
  }
}

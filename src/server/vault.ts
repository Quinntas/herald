import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./db/client.ts";
import type { Store } from "./store.ts";

/**
 * LinkedIn and Google tokens can post and send mail as you, so they are sealed with AES-GCM before
 * they reach the database. The key lives in HERALD_SECRET or in data/secret.key, never in the
 * database, so a copied database (or one on Turso) holds nothing usable on its own.
 */
export class Vault {
  private key: Promise<CryptoKey>;

  constructor(private readonly store: Store) {
    this.key = crypto.subtle.importKey("raw", loadSecret(), "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  }

  async get<T>(name: string): Promise<T | null> {
    const sealed = await this.store.getMeta<string>(`vault.${name}`);
    if (!sealed) return null;
    try {
      const bytes = Buffer.from(sealed, "base64");
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.subarray(0, 12) },
        await this.key,
        bytes.subarray(12),
      );
      return JSON.parse(new TextDecoder().decode(plain)) as T;
    } catch {
      // A different key (a new machine, a lost secret.key) means signing in again.
      return null;
    }
  }

  async set(name: string, value: unknown) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await this.key,
      new TextEncoder().encode(JSON.stringify(value)),
    );
    await this.store.setMeta(
      `vault.${name}`,
      Buffer.concat([iv, new Uint8Array(sealed)]).toString("base64"),
    );
  }

  async delete(name: string) {
    await this.store.deleteMeta(`vault.${name}`);
  }
}

function loadSecret(): Uint8Array<ArrayBuffer> {
  const fromEnv = process.env.HERALD_SECRET;
  if (fromEnv) {
    const bytes = Buffer.from(fromEnv, "base64");
    if (bytes.length !== 32) throw new Error("HERALD_SECRET must be 32 bytes in base64");
    return new Uint8Array(bytes);
  }
  const file = join(DATA_DIR, "secret.key");
  if (!existsSync(file)) {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(
      file,
      Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      {
        mode: 0o600,
      },
    );
  }
  const bytes = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
  if (bytes.length !== 32) throw new Error(`${file} is not a 32-byte key`);
  return new Uint8Array(bytes);
}

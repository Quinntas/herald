import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Browsers } from "./browser.ts";
import { DATA_DIR } from "./db/client.ts";

/** Your photo, shown at the bottom of every image card and in the post preview. */
export const PHOTO_DIR = join(DATA_DIR, "profile");

export function photoPath(name: string | null): string | null {
  if (!name || name.includes("/") || name.includes("\\")) return null;
  const path = join(PHOTO_DIR, name);
  return existsSync(path) ? path : null;
}

export async function photoDataUri(name: string | null): Promise<string | null> {
  const path = photoPath(name);
  if (!path) return null;
  const bytes = await Bun.file(path).bytes();
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * Crops any photo to a 400 px square JPEG through the browser, so a 5 MB phone picture becomes a
 * few dozen kilobytes. Returns the new file name; the previous photo is removed by the caller.
 */
export async function savePhoto(
  browsers: Browsers,
  bytes: Uint8Array,
  type: string,
): Promise<string> {
  mkdirSync(PHOTO_DIR, { recursive: true });
  const src = `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  const html = `<!doctype html><html><body style="margin:0;background:#111"><img src="${src}" style="display:block;width:400px;height:400px;object-fit:cover;object-position:50% 30%"></body></html>`;
  const jpeg = await browsers.render(html, 400, 400, "jpeg");
  const name = `photo-${crypto.randomUUID().slice(0, 8)}.jpg`;
  await Bun.write(join(PHOTO_DIR, name), jpeg);
  return name;
}

export function removePhoto(name: string | null) {
  const path = photoPath(name);
  if (path) rmSync(path, { force: true });
}

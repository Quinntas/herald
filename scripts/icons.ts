/**
 * Draws the app icons from the logo (assets/icon.svg). Run `bun scripts/icons.ts` after changing it.
 * Full-bleed icons scale the mark into the middle 80%, so round and squircle masks never cut it.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const ASSETS = join(import.meta.dir, "..", "assets");
const OUT = join(ASSETS, "icons");

// The logo is a 64×64 rounded tile (the first <rect>) with the mark drawn on top.
const logo = await Bun.file(join(ASSETS, "icon.svg")).text();
const inner = logo.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
const tile = inner.match(/<rect[^>]*\/>/)?.[0];
const BG = tile?.match(/fill="([^"]+)"/)?.[1];
if (!tile || !BG) throw new Error("assets/icon.svg should start with a filled <rect> tile");
const MARK = inner.replace(tile, "").trim();

const rounded = `<rect width="64" height="64" rx="15" fill="${BG}"/>${MARK}`;
const fullBleed = `<rect width="64" height="64" fill="${BG}"/><g transform="translate(32 32) scale(0.78) translate(-32 -32)">${MARK}</g>`;

const icons = [
  { file: "icon-192.png", size: 192, art: rounded },
  { file: "icon-512.png", size: 512, art: rounded },
  { file: "maskable-512.png", size: 512, art: fullBleed },
  { file: "apple-touch-icon.png", size: 180, art: fullBleed },
];

await mkdir(OUT, { recursive: true });
// Uses Edge on Windows, or CHROMIUM_PATH / BROWSER_CHANNEL elsewhere.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  channel: process.env.CHROMIUM_PATH
    ? undefined
    : (process.env.BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined)),
});
try {
  const page = await browser.newPage();
  for (const { file, size, art } of icons) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block}</style>
       <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">${art}</svg>`,
    );
    await page.screenshot({ path: join(OUT, file), omitBackground: true });
    console.log(`${file} ${size}px`);
  }
} finally {
  await browser.close();
}

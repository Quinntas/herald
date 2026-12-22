import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, CardTemplate } from "../../core/types.ts";
import { ROOT } from "../db/client.ts";

/** 4:5, the shape that takes the most room in the feed. */
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 1500;

export type CardOf<T extends CardTemplate> = Extract<Card, { template: T }>;

export interface Author {
  name: string;
  headline: string;
  /** A data: address. Missing: initials. */
  photo?: string | null;
}

const FACES = {
  Geist: ["@fontsource-variable/geist", "geist-latin-wght-normal"],
  "Geist Mono": ["@fontsource-variable/geist-mono", "geist-mono-latin-wght-normal"],
  "JetBrains Mono": ["@fontsource-variable/jetbrains-mono", "jetbrains-mono-latin-wght-normal"],
  Newsreader: ["@fontsource-variable/newsreader", "newsreader-latin-opsz-normal"],
  "Newsreader Italic": ["@fontsource-variable/newsreader", "newsreader-latin-opsz-italic"],
  Anton: ["@fontsource/anton", "anton-latin-400-normal"],
  "Martian Mono": ["@fontsource-variable/martian-mono", "martian-mono-latin-standard-normal"],
  Caveat: ["@fontsource-variable/caveat", "caveat-latin-wght-normal"],
  "Patrick Hand": ["@fontsource/patrick-hand", "patrick-hand-latin-400-normal"],
  "Big Shoulders": ["@fontsource-variable/big-shoulders", "big-shoulders-latin-wght-normal"],
  Bricolage: ["@fontsource-variable/bricolage-grotesque", "bricolage-grotesque-latin-wght-normal"],
} as const;
export type Face = keyof typeof FACES;

const loaded = new Map<Face, string>();
function fontFace(face: Face): string {
  let css = loaded.get(face);
  if (!css) {
    const [pkg, name] = FACES[face];
    const data = readFileSync(join(ROOT, "node_modules", pkg, "files", `${name}.woff2`));
    css = `@font-face { font-family: "${face}"; font-weight: 100 900; src: url(data:font/woff2;base64,${data.toString("base64")}) format("woff2"); }`;
    loaded.set(face, css);
  }
  return css;
}

export const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** `**words**` in card text stand out, for the one phrase that matters. */
export const rich = (text: string) =>
  escape(text).replace(/\*\*(.+?)\*\*/g, '<b class="hl">$1</b>');

export const shortHeadline = (author: Author) => author.headline.split("|")[0]?.trim() ?? "";

export function avatar(author: Author): string {
  if (author.photo) return `<img class="avatar" src="${author.photo}" alt="">`;
  const initials = author.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return `<div class="avatar">${escape(initials || "•")}</div>`;
}

/** "Part: what it does" as its two halves. */
export function halves(line: string): [string, string] {
  const at = line.indexOf(":");
  return at < 0 ? [line.trim(), ""] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
}

/**
 * Words come in any length, so sizes are written in rem and the page makes them fit: lines marked
 * `data-fill` grow to the full width, then everything shrinks together until nothing spills.
 */
const fit = (largest: number) => `
  window.__fit = (async () => {
    await Promise.all([...document.fonts].map((font) => font.load()));
    const root = document.documentElement;
    const main = document.querySelector("main");
    for (const line of document.querySelectorAll("[data-fill]")) {
      const text = line.firstElementChild;
      const size = parseFloat(getComputedStyle(line).fontSize);
      const wanted = (size * line.clientWidth) / text.getBoundingClientRect().width;
      line.style.fontSize = Math.min(wanted, Number(line.dataset.fill)) / 10 + "rem";
    }
    const spills = () =>
      main.scrollHeight > main.clientHeight + 1 ||
      [main, ...main.querySelectorAll("[data-tight]")].some((el) => el.scrollWidth > el.clientWidth + 1);
    for (let size = ${largest}; size > 4.5; size -= 0.2) {
      root.style.fontSize = size + "px";
      if (!spills()) break;
    }
  })();`;

export function page(input: {
  fonts: Face[];
  css: string;
  body: string;
  /** How far short words may grow, with 10 as drawn. */
  largest?: number;
}): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${input.fonts.map(fontFace).join("\n")}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-size: 10px; }
    html, body { width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; }
    body { position: relative; overflow: hidden; -webkit-font-smoothing: antialiased; }
    img.avatar { object-fit: cover; }
    b, strong { font-weight: inherit; }
    ${input.css}
  </style></head><body>${input.body}<script>${fit(input.largest ?? 10)}</script></body></html>`;
}

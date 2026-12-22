import { existsSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { extractText } from "unpdf";
import type { Contact, Cv, Settings } from "../core/types.ts";
import { DATA_DIR } from "./db/client.ts";
import { htmlToText } from "./jobs.ts";

export const CV_DIR = join(DATA_DIR, "cvs");

/** One file out of a zip, which is all a Word document is. Null when it is not there. */
function unzip(bytes: Uint8Array, name: string): string | null {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) return null;
  let at = data.readUInt32LE(end + 16);
  for (let left = data.readUInt16LE(end + 10); left > 0; left -= 1) {
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const start = data.readUInt32LE(at + 42);
    if (data.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const from = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
      const packed = data.subarray(from, from + size);
      return (method === 0 ? packed : inflateRawSync(packed)).toString("utf8");
    }
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return null;
}

/** The words of a Word document, a line per paragraph, with the addresses behind its links. */
export function docxText(bytes: Uint8Array): string {
  const xml = unzip(bytes, "word/document.xml") ?? "";
  const text = htmlToText(
    xml
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
  const links = [
    ...(unzip(bytes, "word/_rels/document.xml.rels") ?? "").matchAll(
      /Target="((?:https?:|mailto:)[^"]+)"/g,
    ),
  ].map((match) => (match[1] ?? "").replace("mailto:", ""));
  return [text, ...new Set(links.filter((link) => !text.includes(link)))].join("\n").trim();
}

const texts = new Map<string, string>();

/** The text of a CV, read once per file. Empty when the file is missing or is only a picture. */
export async function cvText(cv: Cv): Promise<string> {
  const known = texts.get(cv.file);
  if (known !== undefined) return known;
  // A PDF made from a Word file keeps the original beside it, which reads more cleanly.
  const word = join(CV_DIR, cv.file.replace(/\.pdf$/i, ".docx"));
  const path = existsSync(word) ? word : join(CV_DIR, cv.file);
  let text = "";
  try {
    const bytes = await Bun.file(path).bytes();
    text = path.toLowerCase().endsWith(".docx")
      ? docxText(bytes)
      : (await extractText(bytes, { mergePages: true })).text;
  } catch (error) {
    console.error(`[herald] could not read a CV: ${String(error)}`);
    return "";
  }
  texts.set(cv.file, text);
  return text;
}

/** Every CV that can be read, with its language. */
export async function cvTexts({ cvs }: Pick<Settings, "cvs">) {
  const all = cvs.map(async (cv) => ({ lang: cv.lang, text: await cvText(cv) }));
  return (await Promise.all(all)).filter((cv) => cv.text);
}

/** Your email, phone and links, as the CV gives them. */
export function contactIn(text: string): Contact {
  const email = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0] ?? "";
  const phone =
    text.match(/\+?\d{1,3}[\s.-]?\(?\d{2,3}\)?[\s.-]?\d{3,5}[\s.-]?\d{4}\b/)?.[0].trim() ??
    text.match(/\(\d{2,3}\)\s?\d{4,5}[\s.-]?\d{4}\b/)?.[0] ??
    "";
  const links = [
    ...text
      .replaceAll(email || "\0", " ")
      .matchAll(
        /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in\/[\w%-]+|github\.com\/[\w-]+|(?<=https?:\/\/)[\w-]+(?:\.[\w-]+)+(?:\/[\w./-]*)?)/gi,
      ),
  ].map((match) => match[0].replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/$/, ""));
  return { email, phone, location: "", links: [...new Set(links)].slice(0, 6) };
}

/** Closes an email with the ways to reach you, for people who have not written a signature. */
export const signatureFor = (name: string, contact: Contact): string =>
  [name, [contact.email, contact.phone].filter(Boolean).join(" · "), contact.links.join(" · ")]
    .filter(Boolean)
    .join("\n");

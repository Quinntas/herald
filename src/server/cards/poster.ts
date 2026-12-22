import { avatar, escape, page, rich, type Author, type CardOf } from "./shared.ts";

/** Poster: one statement across the whole sheet, black and vermilion. */
export const poster = (card: CardOf<"poster">, author: Author) => {
  const lines = card.lines.filter((line) => line.trim());
  // The line that carries the point: the marked one, else the last.
  const marked = lines.findIndex((line) => line.includes("**"));
  const loud = marked < 0 ? lines.length - 1 : marked;
  return page({
    fonts: ["Anton", "Geist"],
    css: `
    body { font-family: "Geist", sans-serif; color: #f4efe6; background: #0a0908; display: flex; flex-direction: column; }
    body::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 26px; background: #ff4b1f; }
    main { flex: 1; min-height: 0; overflow: hidden; padding: 60px 60px 20px 86px; display: flex; flex-direction: column; justify-content: center; }
    .line { font-family: "Anton", sans-serif; font-size: 20rem; line-height: 1.17; text-transform: uppercase; white-space: nowrap; margin-bottom: -.02em; }
    .line span { display: inline-block; }
    .loud { color: #ff4b1f; }
    .foot { display: grid; grid-template-columns: 1fr auto; gap: 60px; align-items: end; padding: 0 60px 64px 86px; }
    .note { font-size: 38px; line-height: 1.32; font-weight: 500; color: #cfc7ba; max-width: 720px; }
    .by { display: flex; align-items: center; gap: 20px; text-align: right; font-size: 28px; font-weight: 600; }
    .avatar { width: 96px; height: 96px; display: grid; place-items: center; background: #ff4b1f; color: #0a0908; font-size: 34px; filter: grayscale(1) contrast(1.1); }
    div.avatar { filter: none; }`,
    body: `
    <main>${lines
      .map(
        (line, index) =>
          `<div class="line${index === loud ? " loud" : ""}" data-fill="${lines.length > 4 ? 300 : 380}"><span>${escape(line.replaceAll("**", ""))}</span></div>`,
      )
      .join("")}</main>
    <div class="foot"><p class="note">${rich(card.note || card.title)}</p><div class="by"><span>${escape(author.name)}</span>${avatar(author)}</div></div>`,
  });
};

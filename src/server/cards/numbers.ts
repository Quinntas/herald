import {
  avatar,
  escape,
  halves,
  page,
  rich,
  shortHeadline,
  type Author,
  type CardOf,
} from "./shared.ts";

/** "1,200 ms" is 1200 and "1.5" is 1.5; a comma before three digits groups thousands. */
export function amount(text: string): number | null {
  const found = text.match(/\d[\d.,]*/)?.[0].replace(/[.,]$/, "");
  if (!found) return null;
  const value = Number(found.replace(/,(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

/** Numbers: one figure as large as the sheet allows, over the bars it comes from. */
export const numbers = (card: CardOf<"stat">, author: Author) => {
  const rows = card.lines.map((line) => {
    const [label, value] = halves(line);
    return { label, value, size: amount(value) };
  });
  const most = Math.max(...rows.map((row) => row.size ?? 0), 0);
  return page({
    fonts: ["Big Shoulders", "Geist"],
    css: `
    body { font-family: "Big Shoulders", sans-serif; color: #fff3dc; padding: 66px 76px 60px; display: flex; flex-direction: column;
      background: linear-gradient(180deg, #2a1c08 0%, #150f07 55%, #0f0b06 100%); }
    main { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    .kicker { font-size: 3.6rem; font-weight: 700; color: #ffb52e; }
    .value { font-size: 40rem; line-height: .98; font-weight: 900; letter-spacing: -.02em; color: #ffb52e; white-space: nowrap; }
    .value span { display: inline-block; }
    h1 { font-size: 7.4rem; line-height: 1; font-weight: 800; text-wrap: balance; margin: 1.2rem 0 5rem; }
    .hl { color: #ffb52e; }
    .bars { margin-top: auto; border-left: 4px solid #6e5427; display: flex; flex-direction: column; gap: 2.6rem; padding: 1.2rem 0; }
    .bar { font-size: 4.4rem; line-height: 1; font-weight: 700; }
    .bar .label { padding-left: 2rem; color: #dcc79c; font-weight: 500; margin-bottom: 1rem; }
    .bar .row { display: flex; align-items: center; gap: 2rem; }
    .fill { height: 6.6rem; background: #ffb52e; border-radius: 0 6px 6px 0; min-width: 8px; }
    .note { font-family: "Geist", sans-serif; font-size: 3.1rem; line-height: 1.42; color: #cdb98f; margin-top: 4rem; }
    footer { font-family: "Geist", sans-serif; display: flex; align-items: center; gap: 22px; font-size: 26px; color: #a99468; padding-top: 34px; }
    .avatar { width: 76px; height: 76px; border-radius: 14px; display: grid; place-items: center; background: #4a3612; color: #ffd98a; font-size: 28px; }
    footer b { color: #fff3dc; font-size: 30px; font-weight: 600; display: block; }`,
    body: `
    <main>
      <div class="kicker">${escape(card.kicker.slice(0, 1) + card.kicker.slice(1).toLowerCase())}</div>
      <div class="value" data-fill="560"><span>${escape(card.value)}</span></div>
      <h1>${rich(card.title)}</h1>
      <div class="bars">${rows
        .map(
          (row) =>
            `<div class="bar"><div class="label">${escape(row.label)}</div><div class="row">${row.size !== null && most > 0 ? `<div class="fill" style="width:${((row.size / most) * 78).toFixed(1)}%"></div>` : ""}<span>${escape(row.value)}</span></div></div>`,
        )
        .join("")}</div>
      ${card.note ? `<p class="note">${rich(card.note)}</p>` : ""}
    </main>
    <footer>${avatar(author)}<div><b>${escape(author.name)}</b>${escape(shortHeadline(author))}</div></footer>`,
  });
};

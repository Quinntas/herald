import { avatar, escape, page, rich, type Author, type CardOf } from "./shared.ts";

/** Chalkboard: handwritten notes that lead into each other, and the point circled at the bottom. */

const COLORS = ["#f6f1e2", "#ffe08a", "#9fd8ff", "#ffb3c1"];
const ARROWS = [
  "M20 6 C 60 40, 150 20, 190 74 M190 74 l -26 -8 M190 74 l -2 -27",
  "M190 6 C 150 40, 60 20, 20 74 M20 74 l 26 -8 M20 74 l 2 -27",
];

export const chalk = (card: CardOf<"sketch">, author: Author) =>
  page({
    fonts: ["Caveat", "Patrick Hand"],
    css: `
    body { font-family: "Patrick Hand", cursive; color: #f6f1e2; display: flex; flex-direction: column; padding: 64px 76px 54px; border: 22px solid #3a2a1c;
      background: radial-gradient(700px 260px at 24% 34%, rgba(255,255,255,.055), transparent 70%), radial-gradient(800px 300px at 80% 72%, rgba(255,255,255,.045), transparent 70%), linear-gradient(160deg, #1d2c27, #131f1b); }
    main { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    .kicker { font-size: 3.4rem; color: #9fb8ac; }
    h1 { font-family: "Caveat", cursive; font-size: 13rem; line-height: .9; font-weight: 700; padding: .06em 0 .1em; letter-spacing: -.01em; }
    .hl { color: #ffe08a; }
    .swipe { width: 62%; height: 26px; margin-bottom: 3rem; flex: none; }
    .notes { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; }
    .note { font-size: 5.6rem; line-height: 1.12; max-width: 78%; }
    .note:nth-of-type(odd) { transform: rotate(-1.1deg); }
    .note:nth-of-type(even) { align-self: flex-end; text-align: right; transform: rotate(.9deg); }
    .arrow { width: 21rem; height: 8rem; align-self: center; flex: none; }
    .keep { position: relative; margin: 2.6rem auto 0; padding: 4rem 8rem; text-align: center; font-family: "Caveat", cursive; font-size: 6.3rem; line-height: 1; font-weight: 700; color: #ffe08a; }
    .keep svg { position: absolute; inset: 0; width: 100%; height: 100%; }
    path, ellipse { fill: none; stroke-linecap: round; stroke-linejoin: round; }
    footer { display: flex; align-items: center; gap: 22px; font-size: 38px; color: #c5d3cb; padding-top: 26px; }
    .avatar { width: 84px; height: 84px; border-radius: 47% 53% 51% 49%; border: 4px solid #f6f1e2; display: grid; place-items: center; font-size: 34px; }`,
    body: `
    <main>
      <div class="kicker">${escape(card.kicker.slice(0, 1) + card.kicker.slice(1).toLowerCase())}</div>
      <h1>${rich(card.title)}</h1>
      <svg class="swipe" viewBox="0 0 600 26" preserveAspectRatio="none"><path d="M4 15 C 120 4, 260 22, 380 10 S 560 14, 596 7" stroke="#ffe08a" stroke-width="6"/></svg>
      <div class="notes">${card.lines
        .map(
          (line, index) =>
            `${index ? `<svg class="arrow" viewBox="0 0 210 82"><path d="${ARROWS[(index - 1) % 2]}" stroke="${COLORS[index % 4]}" stroke-width="5"/></svg>` : ""}<p class="note" style="color:${COLORS[index % 4]}">${rich(line)}</p>`,
        )
        .join("")}</div>
      ${card.note ? `<div class="keep"><svg viewBox="0 0 800 200" preserveAspectRatio="none"><path d="M120 28 C 300 -6, 700 4, 780 78 S 640 196, 380 194 S 6 160, 16 92 S 190 14, 420 16" stroke="#ffe08a" stroke-width="4" vector-effect="non-scaling-stroke"/></svg>${rich(card.note)}</div>` : ""}
    </main>
    <footer>${avatar(author)}<span>${escape(author.name)}</span></footer>`,
  });

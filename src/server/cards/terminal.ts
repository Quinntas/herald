import { avatar, escape, page, rich, shortHeadline, type Author, type CardOf } from "./shared.ts";

/** Terminal: green on black, one session from the prompt to the fix, with a status bar. */

const KIND: [string, string][] = [
  ["$ ", "cmd"],
  ["+ ", "good"],
  ["! ", "bad"],
  ["# ", "note"],
];

function line(text: string): string {
  const [mark, kind] = KIND.find(([start]) => text.startsWith(start)) ?? ["", "out"];
  const rest = escape(text.slice(mark.length));
  const sign = { cmd: "❯", good: "✓", bad: "✗", note: "#", out: "" }[kind] ?? "";
  return `<div class="line ${kind}"><i>${sign}</i><span>${rest || "&nbsp;"}</span></div>`;
}

export const terminal = (card: CardOf<"terminal">, author: Author) =>
  page({
    fonts: ["JetBrains Mono"],
    largest: 12.6,
    css: `
    body { font-family: "JetBrains Mono", monospace; color: #9fdcb0; display: flex; flex-direction: column;
      background: radial-gradient(1100px 900px at 30% 20%, #0c2114, transparent 70%), #030604; }
    body::after { content: ""; position: absolute; inset: 0; pointer-events: none;
      background: repeating-linear-gradient(transparent 0 3px, rgba(0,0,0,.28) 3px 4px); }
    .tab { display: flex; align-items: center; justify-content: space-between; padding: 40px 64px 0; font-size: 24px; color: #4f8a62; }
    .tab b { color: #030604; background: #57e389; padding: 6px 18px; text-transform: uppercase; letter-spacing: .06em; font-weight: 700; }
    main { flex: 1; min-height: 0; padding: 56px 64px 40px; display: flex; flex-direction: column; overflow: hidden; }
    h1 { font-size: 7.6rem; line-height: 1.1; font-weight: 800; letter-spacing: -.045em; color: #d9ffe5; margin-bottom: 5.4rem; text-shadow: 0 0 34px rgba(87,227,137,.35); }
    .hl { color: #57e389; }
    h1::after { content: ""; display: inline-block; width: .55em; height: .92em; margin-left: .16em; vertical-align: -.1em; background: #57e389; box-shadow: 0 0 30px rgba(87,227,137,.6); }
    .session { border-top: 2px dashed #1d4a2c; padding-top: 4rem; display: flex; flex-direction: column; gap: 1.5rem; }
    .line { display: grid; grid-template-columns: 4.6rem 1fr; font-size: 3.35rem; line-height: 1.34; letter-spacing: -.02em; overflow-wrap: anywhere; }
    .line i { font-style: normal; font-weight: 700; }
    .cmd { color: #f1fff5; font-weight: 600; margin-top: 1rem; } .cmd i { color: #57e389; }
    .good { color: #57e389; } .bad { color: #ff7a68; }
    .note { color: #5d8f6d; font-style: italic; } .out { color: #8fbf9d; }
    footer { display: flex; align-items: center; gap: 20px; height: 92px; padding: 0 64px; background: #123620; color: #c9f5d6; font-size: 25px; }
    .avatar { width: 60px; height: 60px; display: grid; place-items: center; background: #1c5231; font-weight: 700; }
    footer b { font-weight: 700; color: #fff; }
    footer span { margin-left: auto; color: #8fcaa2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 560px; }`,
    body: `
    <div class="tab"><b>${escape(card.kicker)}</b><span>zsh</span></div>
    <main>
      <h1>${rich(card.title)}</h1>
      <div class="session">${card.lines.map(line).join("")}</div>
    </main>
    <footer>${avatar(author)}<b>${escape(author.name)}</b><span>${escape(shortHeadline(author))}</span></footer>`,
  });

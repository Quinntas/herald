import { avatar, escape, page, rich, shortHeadline, type Author, type CardOf } from "./shared.ts";

/**
 * Signal: the clean blue card. Four layouts cover a lesson: a takeaway list, a code idea, a flow
 * and a before/after.
 */

type SignalCard = CardOf<"insight" | "code" | "flow" | "compare">;

const KEYWORDS = new Set(
  "async await break case catch class const continue def default do else export extends false finally fn for from func function if import in interface let match new nil None null package pub return select self static struct switch this throw true try type use val var where while with yield".split(
    " ",
  ),
);

/** A tiny highlighter: comments, strings, numbers and keywords. Enough for a picture. */
function highlight(code: string): string {
  const token =
    /(\/\/[^\n]*|#[^\n]*|--[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w]*)|([\s\S])/g;
  let out = "";
  for (const match of code.matchAll(token)) {
    const [text, comment, string, number, word] = match;
    if (comment) out += `<span class="c">${escape(comment)}</span>`;
    else if (string) out += `<span class="s">${escape(string)}</span>`;
    else if (number) out += `<span class="n">${escape(number)}</span>`;
    else if (word)
      out += KEYWORDS.has(word)
        ? `<span class="k">${word}</span>`
        : /^[A-Z]/.test(word)
          ? `<span class="t">${word}</span>`
          : /^\s*\(/.test(code.slice((match.index ?? 0) + word.length))
            ? `<span class="f">${word}</span>`
            : word;
    else out += escape(text);
  }
  return out;
}

/** Code never wraps: the font shrinks until the longest line fits the editor (Geist Mono is 0.6em wide). */
function codeSize(code: string): number {
  const lines = code.split("\n").slice(0, 22);
  const longest = Math.max(20, ...lines.map((line) => line.replace(/\t/g, "    ").length));
  const byWidth = 940 / (longest * 0.6);
  const byHeight = lines.length > 16 ? 26 : 31;
  return Math.max(16, Math.floor(Math.min(byWidth, byHeight)));
}

/** Big titles shrink to fit. Measured in characters, which is close enough for Geist. */
function titleSize(title: string, base: number): number {
  const length = title.length;
  if (length <= 38) return base;
  if (length <= 60) return Math.round(base * 0.86);
  if (length <= 90) return Math.round(base * 0.74);
  return Math.round(base * 0.64);
}

function body(card: SignalCard): string {
  switch (card.template) {
    case "insight":
      return `
        <h1 style="font-size:${titleSize(card.title, 106)}px">${rich(card.title)}</h1>
        <ol class="points">${card.points
          .slice(0, 5)
          .map(
            (point, index) =>
              `<li><span class="num">${String(index + 1).padStart(2, "0")}</span><span>${rich(point)}</span></li>`,
          )
          .join("")}</ol>`;
    case "code":
      return `
        <h1 style="font-size:${titleSize(card.title, 88)}px">${rich(card.title)}</h1>
        <div class="editor">
          <div class="bar"><i></i><i></i><i></i><span>${escape(card.language)}</span></div>
          <pre style="font-size:${codeSize(card.code)}px">${highlight(card.code.split("\n").slice(0, 22).join("\n"))}</pre>
        </div>`;
    case "flow":
      return `
        <h1 style="font-size:${titleSize(card.title, 96)}px">${rich(card.title)}</h1>
        <div class="flow">${card.steps
          .slice(0, 6)
          .map(
            (step, index) =>
              `<div class="step"><span class="dot">${index + 1}</span><span>${rich(step)}</span></div>`,
          )
          .join('<div class="link"></div>')}</div>`;
    case "compare": {
      // Both values share one size, the largest that keeps the longer one on a single line.
      const longest = Math.max(card.before.value.length, card.after.value.length, 1);
      const size = Math.max(56, Math.min(92, Math.floor(640 / (longest * 0.56))));
      return `
        <h1 style="font-size:${titleSize(card.title, 100)}px">${rich(card.title)}</h1>
        <div class="compare">
          <div class="side before"><div class="label">${escape(card.before.label)}</div><div class="value" style="font-size:${size}px">${escape(card.before.value)}</div></div>
          <div class="arrow">↓</div>
          <div class="side after"><div class="label">${escape(card.after.label)}</div><div class="value" style="font-size:${size}px">${escape(card.after.value)}</div></div>
        </div>
        ${card.note ? `<p class="note">${rich(card.note)}</p>` : ""}`;
    }
  }
}

export const signal = (card: SignalCard, author: Author) =>
  page({
    fonts: ["Geist", "Geist Mono"],
    css: `
    body {
      font-family: "Geist", system-ui, sans-serif; color: #eef2f7; -webkit-font-smoothing: antialiased;
      background:
        radial-gradient(900px 700px at 100% 0%, rgba(80,120,255,.26), transparent 60%),
        radial-gradient(800px 700px at 0% 100%, rgba(40,200,190,.16), transparent 60%),
        #0b0e14;
      display: flex; flex-direction: column; padding: 96px 92px 80px; position: relative; overflow: hidden;
    }
    body::before {
      content: ""; position: absolute; inset: 0; opacity: .5;
      background-image: linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px);
      background-size: 60px 60px; mask-image: linear-gradient(to bottom, #000 0%, transparent 70%);
    }
    main { position: relative; flex: 1; display: flex; flex-direction: column; justify-content: center; min-height: 0; padding-bottom: 48px; }
    .kicker { font-family: "Geist Mono", monospace; font-size: 28px; letter-spacing: .08em; text-transform: uppercase; color: #8fb2ff; margin-bottom: 36px; display: flex; align-items: center; gap: 16px; }
    .kicker::before { content: ""; width: 44px; height: 3px; background: linear-gradient(90deg, #6f8fff, #3fd7c6); border-radius: 2px; }
    h1 { font-weight: 650; letter-spacing: -.028em; line-height: 1.06; text-wrap: balance; margin-bottom: 56px; }
    .hl { font-weight: inherit; background: linear-gradient(90deg, #9fb6ff, #5fe3d3); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .points { list-style: none; display: flex; flex-direction: column; gap: 40px; }
    .points li { display: flex; gap: 30px; font-size: 45px; line-height: 1.28; color: #d5dce8; letter-spacing: -.01em; }
    .points .num { font-family: "Geist Mono", monospace; font-size: 28px; color: #6f86c9; padding-top: 12px; min-width: 48px; }
    .editor { border-radius: 24px; background: #0f1420; border: 1px solid rgba(255,255,255,.09); box-shadow: 0 40px 80px -30px rgba(0,0,0,.7); overflow: hidden; }
    .bar { height: 56px; display: flex; align-items: center; gap: 12px; padding: 0 24px; background: rgba(255,255,255,.03); border-bottom: 1px solid rgba(255,255,255,.06); }
    .bar i { width: 15px; height: 15px; border-radius: 50%; background: #2b3242; }
    .bar span { margin-left: auto; font-family: "Geist Mono", monospace; font-size: 20px; color: #7d889d; }
    pre { font-family: "Geist Mono", monospace; line-height: 1.55; padding: 32px 36px 40px; white-space: pre; color: #c9d3e3; }
    .c { color: #64708a; font-style: italic; } .s { color: #8fe0b9; } .n { color: #f2b27a; } .k { color: #a5a2ff; } .t { color: #7fd0ff; } .f { color: #f3d27b; }
    .flow { display: flex; flex-direction: column; }
    .step { display: flex; align-items: center; gap: 30px; padding: 34px 36px; border-radius: 24px; background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.08); font-size: 41px; line-height: 1.25; color: #dde3ee; }
    .dot { flex: none; width: 60px; height: 60px; border-radius: 16px; display: grid; place-items: center; font-family: "Geist Mono", monospace; font-size: 24px; color: #0b0e14; background: linear-gradient(135deg, #8aa2ff, #4fd9c9); font-weight: 600; }
    .link { width: 3px; height: 34px; margin-left: 66px; background: linear-gradient(#6f8fff, #3fd7c6); opacity: .6; }
    .compare { display: flex; flex-direction: column; align-items: stretch; gap: 20px; }
    .side { border-radius: 28px; padding: 40px 48px; display: flex; align-items: baseline; justify-content: space-between; gap: 32px; border: 1px solid rgba(255,255,255,.09); }
    .before { background: rgba(255,255,255,.035); }
    .after { background: linear-gradient(160deg, rgba(111,143,255,.2), rgba(63,215,198,.12)); border-color: rgba(143,178,255,.35); }
    .label { font-family: "Geist Mono", monospace; font-size: 28px; letter-spacing: .06em; text-transform: uppercase; color: #8d98ad; }
    .value { font-size: 92px; font-weight: 650; letter-spacing: -.03em; line-height: 1.05; }
    .after .value { color: #fff; }
    .arrow { align-self: center; font-size: 56px; line-height: 1; color: #6f86c9; }
    .note { margin-top: 52px; font-size: 40px; line-height: 1.35; color: #bfc8d8; }
    footer { position: relative; display: flex; align-items: center; gap: 22px; padding-top: 36px; border-top: 1px solid rgba(255,255,255,.08); }
    .avatar { width: 68px; height: 68px; border-radius: 50%; display: grid; place-items: center; font-weight: 600; font-size: 26px; background: linear-gradient(135deg, #2c3a63, #1d4a4a); border: 1px solid rgba(255,255,255,.14); }
    img.avatar { object-fit: cover; padding: 0; }
    .who { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .who b { font-size: 28px; font-weight: 600; }
    .who span { font-size: 22px; color: #8590a6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 900px; }
`,
    body: `
    <main>
      <div class="kicker">${escape(card.kicker)}</div>
      ${body(card)}
    </main>
    <footer>
      ${avatar(author)}
      <div class="who"><b>${escape(author.name)}</b><span>${escape(shortHeadline(author))}</span></div>
    </footer>`,
  });

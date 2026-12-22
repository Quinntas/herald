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

/** Blueprint: a technical drawing on navy paper. Each part is a numbered box on one line of flow. */
export const blueprint = (card: CardOf<"diagram">, author: Author) =>
  page({
    fonts: ["Martian Mono"],
    css: `
    body { font-family: "Martian Mono", monospace; color: #cfe2ff; padding: 44px; display: flex; flex-direction: column;
      background-color: #081a36;
      background-image: linear-gradient(rgba(120,170,255,.13) 1px, transparent 1px), linear-gradient(90deg, rgba(120,170,255,.13) 1px, transparent 1px), linear-gradient(rgba(120,170,255,.055) 1px, transparent 1px), linear-gradient(90deg, rgba(120,170,255,.055) 1px, transparent 1px);
      background-size: 120px 120px, 120px 120px, 24px 24px, 24px 24px; }
    .sheet { flex: 1; min-height: 0; border: 3px solid #7fb0ff; outline: 1px solid rgba(127,176,255,.5); outline-offset: 8px; display: flex; flex-direction: column; }
    main { flex: 1; min-height: 0; overflow: hidden; padding: 5rem 5.2rem 3rem; display: flex; flex-direction: column; }
    h1 { font-size: 5.7rem; line-height: 1.16; font-weight: 700; letter-spacing: -.05em; color: #fff; margin-bottom: 4.6rem; font-stretch: 87%; }
    .hl { color: #ffd166; }
    .parts { position: relative; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
    .parts::before { content: ""; position: absolute; left: 20rem; top: 0; bottom: 0; width: 3px; background: #7fb0ff; }
    .part { position: relative; display: grid; grid-template-columns: 40rem 9rem 1fr; align-items: center; }
    .box { position: relative; border: 3px solid #cfe2ff; background: #081a36; padding: 2.6rem 2.2rem; align-self: stretch; display: grid; place-content: center; font-size: 2.75rem; line-height: 1.25; font-weight: 700; color: #fff; text-align: center; overflow-wrap: anywhere; letter-spacing: -.03em; }
    .part:nth-child(odd) .box { background: #0f2c58; }
    .lead { height: 0; border-top: 2px dashed #7fb0ff; position: relative; }
    .lead::before { content: ""; position: absolute; left: -7px; top: -8px; width: 14px; height: 14px; border-radius: 50%; background: #ffd166; }
    .text { display: grid; grid-template-columns: auto 1fr; gap: 1.8rem; font-size: 2.45rem; line-height: 1.5; letter-spacing: -.04em; padding-left: 1.6rem; }
    .text i { font-style: normal; color: #ffd166; font-weight: 700; }
    .remark { margin-top: 3.6rem; font-size: 2.35rem; line-height: 1.5; letter-spacing: -.03em; color: #ffe2a0; }
    .remark::before { content: "Note  "; color: #ffd166; font-weight: 700; }
    .block { display: grid; grid-template-columns: 110px 1.5fr 1fr; border-top: 3px solid #7fb0ff; }
    .block > * { padding: 18px 22px; border-right: 2px solid #7fb0ff; font-size: 22px; line-height: 1.35; letter-spacing: -.03em; overflow: hidden; }
    .block > :last-child { border-right: 0; }
    .block small { display: block; font-size: 15px; color: #8fb7f5; margin-bottom: 6px; letter-spacing: 0; }
    .block .face { padding: 0; } .avatar { width: 108px; height: 100%; min-height: 108px; display: grid; place-items: center; background: #0f2c58; font-weight: 700; font-size: 28px; }`,
    body: `
    <div class="sheet">
      <main>
        <h1>${rich(card.title)}</h1>
        <div class="parts">${card.lines
          .map((line, index) => {
            const [name, what] = halves(line);
            return `<div class="part"><div class="box">${rich(name)}</div><div class="lead"></div><div class="text"><i>${index + 1}</i><span>${rich(what)}</span></div></div>`;
          })
          .join("")}</div>
        ${card.note ? `<p class="remark">${rich(card.note)}</p>` : ""}
      </main>
      <div class="block"><div class="face">${avatar(author)}</div><div><small>Drawn by</small>${escape(author.name)}<br>${escape(shortHeadline(author))}</div><div><small>Subject</small>${escape(card.kicker)}</div></div>
    </div>`,
  });

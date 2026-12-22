import { avatar, escape, page, rich, shortHeadline, type Author, type CardOf } from "./shared.ts";

/** Essay: a magazine cover in a dark oxblood, with a serif headline and one line worth underlining. */
export const essay = (card: CardOf<"essay">, author: Author) =>
  page({
    fonts: ["Newsreader", "Newsreader Italic"],
    css: `
    body { font-family: "Newsreader", serif; color: #f3e6dc; padding: 72px 84px 76px; display: flex; flex-direction: column;
      background: radial-gradient(1000px 900px at 85% 0%, #4a141c, transparent 65%), linear-gradient(#2a0c12, #16070a); }
    .mast { display: flex; justify-content: space-between; align-items: baseline; font-size: 30px; color: #d6a99b; padding-bottom: 24px; border-bottom: 2px solid rgba(243,230,220,.28); }
    .mast i { font-family: "Newsreader Italic", serif; font-style: normal; }
    main { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding-top: 7rem; }
    h1 { font-size: 13.4rem; line-height: .96; font-weight: 400; letter-spacing: -.035em; text-wrap: balance; padding-bottom: .08em; }
    .hl { font-family: "Newsreader Italic", serif; color: #ff9d86; }
    .deck { font-size: 4.5rem; line-height: 1.3; color: #d9bfb3; margin-top: 4.4rem; max-width: 88rem; }
    .quote { margin-top: auto; padding: 5rem 0 5.6rem; display: grid; grid-template-columns: 12rem 1fr; align-items: start; }
    .quote::before { content: "“"; font-size: 26rem; line-height: .82; color: #ff9d86; height: 11rem; overflow: hidden; margin-left: -.05em; }
    .quote p { font-family: "Newsreader Italic", serif; font-size: 5.2rem; line-height: 1.2; letter-spacing: -.01em; }
    footer { display: flex; align-items: center; gap: 26px; font-size: 30px; color: #d6a99b; padding-top: 32px; border-top: 2px solid rgba(243,230,220,.28); }
    .avatar { width: 92px; height: 92px; border-radius: 50%; display: grid; place-items: center; background: #5a1c26; color: #f3e6dc; font-size: 34px; }
    footer b { display: block; color: #f3e6dc; font-size: 36px; font-weight: 500; }`,
    body: `
    <div class="mast"><span>${escape(card.kicker.slice(0, 1) + card.kicker.slice(1).toLowerCase())}</span><i>An essay</i></div>
    <main>
      <h1>${rich(card.title)}</h1>
      ${card.deck ? `<p class="deck">${rich(card.deck)}</p>` : ""}
      ${card.quote ? `<div class="quote"><p>${rich(card.quote.replace(/^["“]|["”]$/g, ""))}</p></div>` : ""}
    </main>
    <footer>${avatar(author)}<div><b>${escape(author.name)}</b>${escape(shortHeadline(author))}</div></footer>`,
  });

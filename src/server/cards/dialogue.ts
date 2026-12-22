import { avatar, escape, page, rich, type Author, type CardOf } from "./shared.ts";

/** Dialogue: a conversation in large speech blocks, answered by you. */
export const dialogue = (card: CardOf<"dialogue">, author: Author) =>
  page({
    fonts: ["Bricolage"],
    largest: 12,
    css: `
    body { font-family: "Bricolage", sans-serif; color: #e6fbf6; padding: 72px 68px 64px; display: flex; flex-direction: column;
      background: radial-gradient(900px 800px at 100% 100%, #0f4a47, transparent 65%), #04201f; }
    main { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    h1 { font-size: 7.4rem; line-height: 1.02; font-weight: 700; letter-spacing: -.035em; text-wrap: balance; }
    .hl { color: #6df0d2; }
    .talk { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; gap: 2.6rem; padding-top: 4rem; }
    .turn { display: flex; align-items: flex-end; gap: 2rem; font-size: 4.3rem; line-height: 1.22; letter-spacing: -.015em; }
    .turn p { border-radius: 4.4rem; padding: 3rem 3.8rem 3.2rem; max-width: 83rem; }
    .ask p { border: 3px solid #2f7d75; border-bottom-left-radius: .8rem; color: #c4efe6; }
    .reply { justify-content: flex-end; }
    .reply p { background: #6df0d2; color: #04201f; border-bottom-right-radius: .8rem; font-weight: 600; }
    .reply .hl { color: inherit; text-decoration: underline; text-decoration-thickness: 4px; text-underline-offset: 6px; }
    .avatar { width: 11rem; height: 11rem; flex: none; border-radius: 50%; display: grid; place-items: center; background: #12514c; font-size: 3.8rem; font-weight: 700; }
    footer { font-size: 30px; font-weight: 600; color: #8fcfc3; display: flex; justify-content: space-between; padding-top: 30px; }`,
    body: `
    <main>
      <h1>${rich(card.title)}</h1>
      <div class="talk">${card.lines
        .map((line, index) => {
          const text = rich(line.replace(/^[QA]:\s*/i, ""));
          return index % 2
            ? `<div class="turn reply"><p>${text}</p>${avatar(author)}</div>`
            : `<div class="turn ask"><p>${text}</p></div>`;
        })
        .join("")}</div>
    </main>
    <footer><span>${escape(card.kicker.slice(0, 1) + card.kicker.slice(1).toLowerCase())}</span><span>${escape(author.name)}</span></footer>`,
  });

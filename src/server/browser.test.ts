import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { firefox, type Browser } from "playwright";
import { typeComment } from "./browser.ts";

/**
 * A post page laid out like LinkedIn's: the post's own Comment button, the comment box, then the
 * comments, each with a Reply button that opens a second box with its own Reply. The send button
 * only shows once there is text, `late` milliseconds after it. `below` goes under the comments.
 */
const postPage = (late = 0, below = "") => `<!doctype html><body>
<main>
  <div><button aria-label="Comment" id="open">14</button><button aria-label="Repost">↻</button></div>
  <div id="composer">
    <div><div contenteditable="true" role="textbox" style="min-height:20px"></div></div>
    <div id="tools"><button aria-label="Open emoji keyboard">☺</button></div>
  </div>
  <div id="thread">
    <div><p>Yes, clear checks beat one vague score.</p>
      <button aria-label="Like">👍</button><button aria-label="Reply" class="reply">1</button></div>
    <div><p>Well said. Thanks</p>
      <button aria-label="Like">👍</button><button aria-label="Reply" class="reply">💬</button></div>
  </div>
  ${below}
</main>
<script>
  window.sent = []; window.clicked = [];
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) clicked.push(button.getAttribute("aria-label") ?? button.textContent);
  });
  const box = document.querySelector("#composer [role=textbox]");
  box.addEventListener("input", () => {
    if (document.querySelector("#send")) return;
    setTimeout(() => {
      if (document.querySelector("#send")) return;
      const send = Object.assign(document.createElement("button"), { id: "send", textContent: "Comment" });
      send.onclick = () => {
        sent.push(box.textContent);
        document.querySelector("#thread").prepend(Object.assign(document.createElement("p"), { textContent: box.textContent }));
        box.textContent = "";
        send.remove();
      };
      document.querySelector("#tools").append(send);
    }, ${late});
  });
  for (const reply of document.querySelectorAll(".reply"))
    reply.onclick = () => reply.parentElement.insertAdjacentHTML("beforeend",
      '<div><div contenteditable="true" role="textbox">Habib Ur Rehman </div><button>Reply</button></div>');
</script></body>`;

const NEXT_POST = '<div><p>Another post</p><button aria-label="Comment">3</button></div>';
const TEXT = "Building on Yash's weights question: even fitted weights leave a catch.";

describe("posting a comment", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await firefox.launch({ executablePath: process.env.FIREFOX_PATH });
  }, 60_000);
  afterAll(() => browser?.close());

  const post = async (html: string) => {
    const page = await browser.newPage();
    try {
      await page.setContent(html);
      const error = await typeComment(page, TEXT).then(
        () => null,
        (failure: Error) => failure.message,
      );
      const state = await page.evaluate(() => {
        const { sent, clicked } = globalThis as unknown as { sent: string[]; clicked: string[] };
        return { sent, clicked };
      });
      return { error, ...state };
    } finally {
      await page.close();
    }
  };

  test.concurrent("sends from the comment box, not from a reply under it", async () => {
    expect(await post(postPage())).toEqual({ error: null, sent: [TEXT], clicked: ["Comment"] });
  }, 60_000);

  test.concurrent("waits for a send button that shows late", async () => {
    expect(await post(postPage(4000, NEXT_POST))).toEqual({
      error: null,
      sent: [TEXT],
      clicked: ["Comment"],
    });
  }, 60_000);

  test.concurrent("presses nothing when there is no send button", async () => {
    expect(await post(postPage(600_000, NEXT_POST))).toEqual({
      error: "Could not find the button that sends the comment",
      sent: [],
      clicked: [],
    });
  }, 60_000);
});

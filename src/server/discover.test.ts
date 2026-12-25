import { describe, expect, test } from "bun:test";
import { followPage, pageName } from "../core/follow.ts";
import type { Settings } from "../core/types.ts";
import { amount } from "./cards/numbers.ts";
import { contactIn, signatureFor } from "./cv.ts";
import { closeness } from "./discover.ts";
import { cleanUrl } from "../core/posts.ts";
import { parseNewsletter, parsePosts, postedFromUrl } from "./pages.ts";
import { DEFAULT_SETTINGS, engageSettings } from "./store.ts";

const id = (time: number) => (BigInt(time) << 22n).toString();
const now = Date.UTC(2026, 11, 20);

describe("reading LinkedIn pages", () => {
  test("a listing gives each post's author, text, counts and age", async () => {
    const card = (activity: string, href: string, name: string, comments: number) => `
      <article data-activity-urn="urn:li:activity:${activity}">
        <a data-tracking-control-name="organization_guest_main-feed-card_feed-actor-name" href="${href}"> ${name} </a>
        <p data-test-id="main-feed-activity-card__commentary">We measured &amp; it was slow</p>
        <span data-num-reactions="40"></span><a data-num-comments="${comments}"></a>
      </article>`;
    const posts = await parsePosts(
      card(id(now), "https://www.linkedin.com/in/ana", "Ana Lima", 12) +
        card(id(now - 1000), "https://www.linkedin.com/company/acme", "Acme", 0) +
        card(id(now), "https://www.linkedin.com/in/ana", "Ana Lima", 12),
    );
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({
      author: "Ana Lima",
      person: true,
      text: "We measured & it was slow",
      comments: 12,
      likes: 40,
      postedAt: now,
    });
    expect(posts[1]).toMatchObject({ person: false, comments: 0 });
  });
  test("a newsletter gives its editions with comment counts", async () => {
    const editions = await parseNewsletter(`
      <a class="share-article__title-link" href="https://uk.linkedin.com/pulse/agents-fail-ana-x1?trk=a">Why agents fail</a>
      <h4 class="share-article__subtitle">Ana Lima on LinkedIn</h4>
      <a data-tracking-control-name="newsletter_social-action-comments-count">1,204 Comments</a>`);
    expect(editions).toEqual([
      expect.objectContaining({
        url: "https://www.linkedin.com/pulse/agents-fail-ana-x1",
        author: "Ana Lima",
        text: "Why agents fail",
        comments: 1204,
      }),
    ]);
  });
  test("addresses lose their country and tracking, and carry their age", () => {
    const post = `https://br.linkedin.com/posts/ana_llm-activity-${id(now)}-AbCd?utm=x`;
    expect(cleanUrl(post)).toBe(`https://www.linkedin.com/posts/ana_llm-activity-${id(now)}-AbCd`);
    expect(postedFromUrl(post)).toBe(now);
    expect(cleanUrl("https://www.linkedin.com/pulse/topics/home")).toBeNull();
    expect(cleanUrl("https://www.linkedin.com/in/ana")).toBeNull();
  });
  test("closeness follows the best topic, not the number of topics", () => {
    const topics = ["LLM evaluation", "AI agents in production"];
    expect(closeness("Our agents reached production with AI", topics)).toBe(1);
    expect(closeness("Evaluations for one LLM", topics)).toBeGreaterThan(0.4);
    expect(closeness("A trip to the beach", topics)).toBe(0);
  });
});

describe("pages to follow", () => {
  test("accepts what LinkedIn shows to visitors", () => {
    expect(followPage("https://www.linkedin.com/company/nvidia-ai/posts/?x=1", "post").path).toBe(
      "company/nvidia-ai",
    );
    expect(
      followPage("linkedin.com/newsletters/context-6861008883754774528/", "article").path,
    ).toBe("newsletters/context-6861008883754774528");
    expect(followPage("https://linkedin.com/in/ana", "post").problem).toContain("profiles");
    expect(followPage("https://example.com/a", "post").path).toBeNull();
    expect(pageName("newsletters/the-agentic-edge-7425930220735483904")).toBe("the agentic edge");
  });
});

describe("settings from before posts and articles were split", () => {
  test("both kinds start from what was saved", () => {
    const old = {
      cadence: { postDays: 3, engageDays: 9, jobsHours: 24, draftHour: 8 },
      engage: { topics: ["Rust"], avoid: ["crypto"], minComments: 8 },
    } as unknown as Partial<Settings>;
    const { post, article } = engageSettings(old);
    for (const kind of [post, article])
      expect(kind).toMatchObject({ everyDays: 9, topics: ["Rust"], minComments: 8 });
    expect(post.follow).toEqual(DEFAULT_SETTINGS.engage.post.follow);
  });
  test("a kind saved since then wins", () => {
    const post = { ...DEFAULT_SETTINGS.engage.post, minComments: 20 };
    const saved = engageSettings({ engage: { ...DEFAULT_SETTINGS.engage, post } });
    expect(saved.post.minComments).toBe(20);
    expect(saved.article.minComments).toBe(5);
  });
});

describe("your details from the CV", () => {
  test("finds the email, phone and links", () => {
    const contact = contactIn(
      "Ana Lima\nana.lima@example.com | +55 11 98765-4321 | linkedin.com/in/ana-lima | https://github.com/ana\n2019 - 2024 Engineer",
    );
    expect(contact.email).toBe("ana.lima@example.com");
    expect(contact.phone).toBe("+55 11 98765-4321");
    expect(contact.links).toEqual(["linkedin.com/in/ana-lima", "github.com/ana"]);
    expect(signatureFor("Ana Lima", contact).split("\n")).toHaveLength(3);
  });
  test("a CV without them leaves them empty", () => {
    expect(contactIn("Engineer, 2019 - 2024")).toEqual({
      email: "",
      phone: "",
      location: "",
      links: [],
    });
  });
});

test("bar sizes read thousands and decimals", () => {
  expect(amount("1,200 ms")).toBe(1200);
  expect(amount("8.4 s")).toBe(8.4);
  expect(amount("1,5 s")).toBe(1.5);
  expect(amount("many")).toBeNull();
});

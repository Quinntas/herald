import { expect, test } from "bun:test";
import { applyAddress, applyOnLinkedIn, behindShortLink, openingPage } from "./apply.ts";
import { formAddress, linkedinJobId } from "./fill.ts";
import { postAddress } from "./posts.ts";
import type { Job } from "./types.ts";

const post = (patch: Partial<Job>) =>
  ({ source: "linkedin-posts", url: "https://www.linkedin.com/feed/update/urn:li:activity:1", ...patch }) as Job; // prettier-ignore

test("a hiring post is applied to at the link it gives", () => {
  expect(applyAddress(post({ how: "Apply at https://lnkd.in/eAbCdEf" }), "")).toBe(
    "https://lnkd.in/eAbCdEf",
  );
  expect(applyAddress(post({ how: "Apply: lnkd.in/eAbCdEf." }), "")).toBe(
    "https://lnkd.in/eAbCdEf",
  );
  expect(applyAddress(post({}), "We build maps, https://acme.com\n\nApply here: https://acme.com/jobs/1")).toBe("https://acme.com/jobs/1"); // prettier-ignore
  // A form Herald knows wins over the company's front page.
  expect(applyAddress(post({ how: "Apply on https://acme.com" }), "Form: https://jobs.lever.co/acme/1")).toBe("https://jobs.lever.co/acme/1"); // prettier-ignore
});

test("a post that wants a comment, a message or a follow has no address", () => {
  for (const [how, text] of [
    ["Comment FULL STACK or message Ana", ""],
    ["", "My talk is at https://acme.com/talk"],
    ["Message https://www.linkedin.com/in/ana-example", ""],
    ["Apply through https://wa.me/5511900000000", ""],
  ])
    expect([how, applyAddress(post({ how }), text ?? "")]).toEqual([how, null]);
});

test("a post about an opening opens the opening, and has no form when it takes emails", () => {
  const how = "Apply at https://lnkd.in/eAbCdEf";
  expect(openingPage(post({ how }), "")).toBe("https://lnkd.in/eAbCdEf");
  const read = post({ how: "Send your CV", form: { name: "acme.com", url: "https://acme.com/1" }, applyPage: "email" }); // prettier-ignore
  expect(openingPage(read, "")).toBe("https://acme.com/1");
  expect(applyAddress(read, "")).toBeNull();
  expect(openingPage(post({ how: "Message Ana" }), "")).toBeNull();
  expect(openingPage({ source: "linkedin", url: "https://acme.com" } as Job, "")).toBeNull();
});

test("a listing leads to its own page, unless it only takes Easy Apply", () => {
  const listing = { source: "linkedin", url: "https://www.linkedin.com/jobs/view/4400000001/" } as Job; // prettier-ignore
  expect(applyAddress(listing, "")).toBe(listing.url);
  expect(applyAddress({ ...listing, easyApply: true }, "")).toBeNull();
  expect(applyAddress({ ...listing, form: { name: "acme.com", url: "https://acme.com/1" } }, "")).toBe("https://acme.com/1"); // prettier-ignore
  expect(applyAddress({ ...listing, strider: {} } as Job, "")).toBeNull();
});

test("knows a LinkedIn posting by any of its addresses", () => {
  const id = "4400000001";
  for (const url of [
    `https://www.linkedin.com/jobs/view/${id}/?refId=x`,
    `https://br.linkedin.com/jobs/view/senior-engineer-at-acme-${id}`,
    `https://www.linkedin.com/jobs/search/?currentJobId=${id}&keywords=go`,
  ])
    expect([url, linkedinJobId(url), formAddress(url)]).toEqual([
      url,
      id,
      { url: `https://www.linkedin.com/jobs/view/${id}/` },
    ]);
  expect(linkedinJobId("https://evil.example/linkedin.com/jobs/view/4400000001")).toBeNull();
});

// The way LinkedIn writes it: data as text inside text, with other postings around it.
const data = (id: string, url: string) =>
  `push('{\\"payload\\":{\\"jobId\\":\\"${id}\\",\\"offsiteApplyUrl\\":\\"${url}\\",\\"x\\":true}}')`;

test("reads the company's address off LinkedIn's page of the posting", () => {
  const page =
    data("4400000009", "https://other.example/9") +
    data("4400000001", "https://careers.acme.com/jobs/1?a=1\\\\u0026b=2");
  expect(applyOnLinkedIn(page, "4400000001")).toEqual({
    url: "https://careers.acme.com/jobs/1?a=1&b=2",
  });
  const button =
    '<a href="https://www.linkedin.com/safety/go/?url=https%3A%2F%2Facme%2Ecom%2Fjobs%2F1&amp;urlhash=x" target="_blank" aria-label="Apply on company website">';
  expect(applyOnLinkedIn(button, "4400000001")).toEqual({ url: "https://acme.com/jobs/1" });
});

test("tells Easy Apply, and a posting with no way to apply", () => {
  expect(applyOnLinkedIn('{\\"url\\":\\"/jobs/view/4400000001/apply/?x\\"}', "4400000001")).toBe(
    "easy",
  );
  // A link in the description is not the way to apply, and neither is another posting's address.
  const page =
    data("4400000009", "https://other.example/9") +
    '<a href="https://www.linkedin.com/safety/go/?url=http%3A%2F%2Facme%2Ecom" aria-label="Open http://acme.com">';
  expect(applyOnLinkedIn(page, "4400000001")).toBeNull();
});

test("finds where a short link leads", () => {
  expect(behindShortLink('<a class="a" data-tracking-control-name="external_url_click" data-x href="https://acme.com/jobs/1?a=1&amp;b=2">')).toBe("https://acme.com/jobs/1?a=1&b=2"); // prettier-ignore
  expect(behindShortLink("<p>Gone</p>")).toBeNull();
});

test("an address opens a LinkedIn post only when it is one, and loses who shared it", () => {
  const post = "linkedin.com/posts/ana_vaga-share-7538288394557128707-RFq5";
  for (const text of [
    `https://www.${post}/?utm_source=share&rcm=ABC`,
    ` ${post} `,
    `http://br.${post}#x`,
  ])
    // prettier-ignore
    expect(postAddress(text)).toBe(`https://www.${post}`);
  const feed = "https://www.linkedin.com/feed/update/urn:li:activity:7538288395073028096";
  expect(postAddress(`${feed}/?origin=x`)).toBe(feed);
  for (const text of [
    "",
    "hello",
    "https://www.linkedin.com/jobs/view/4400000001/",
    `https://acme.com/?from=${post}`,
  ])
    // prettier-ignore
    expect(postAddress(text)).toBeNull();
});

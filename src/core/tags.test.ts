import { describe, expect, test } from "bun:test";
import { formIn, NO_TAGS, siteOf, tagsFrom, tagsOf, tagText } from "./tags.ts";

const tags = (description: string, title = "Senior Engineer") => tagsFrom({ title, description });

describe("tags from the words of a posting", () => {
  test("equity, with the share when it is given", () => {
    expect(tags("Salary plus 0.5% - 1.5% equity.")).toMatchObject({
      equity: true,
      equityText: "0.5% - 1.5%",
    });
    expect(tags("$150k + stock options").equity).toBe(true);
  });
  test("the other meanings of equity do not count", () => {
    expect(tags("Clients in private equity. Diversity, equity and inclusion matter.").equity).toBe(
      false,
    );
    expect(tags("We offer no equity.").equity).toBe(false);
  });
  test("a founding role, but not past experience as one", () => {
    expect(tags("", "Founding Engineer")).toMatchObject({ founding: true, startup: true });
    expect(tags("We are hiring a founding AI engineer.").founding).toBe(true);
    expect(tags("Nice to have: experience as a founding engineer at a startup.")).toMatchObject({
      founding: false,
      startup: false,
    });
  });
  test("a startup by its stage or batch", () => {
    expect(tags("We're a fast-growing, venture-backed startup.").startup).toBe(true);
    expect(tags("Acme (YC S24) is hiring")).toMatchObject({ startup: true, batch: "S24" });
    expect(tags("We raised our Series D.").startup).toBe(false);
  });
  test("how many people work there", () => {
    expect(tags("We're a ~30 person post Series A team.").people).toBe(30);
    expect(tags("Fast-growing company (11–50 employees)").people).toBe(50);
    expect(tags("Powered by 26,000 employees.").people).toBeNull();
  });
});

test("the list shows each tag with what is known behind it", () => {
  const all = {
    ...NO_TAGS,
    founding: true,
    equity: true,
    equityText: "1%",
    startup: true,
    people: 8,
  };
  expect(tagsOf({ tags: all })).toEqual(["founding", "equity", "startup", "small"]);
  expect(tagText("equity", all)).toBe("Equity 1%");
  expect(tagText("small", all)).toBe("8 people");
  expect(tagsOf({ tags: { ...NO_TAGS, people: 400 } })).toEqual([]);
  expect(tagsOf({})).toEqual([]);
});

test("the site comes from the address, whatever found the job", () => {
  const site = (url: string) => siteOf({ url, source: "hn" });
  expect(site("https://www.linkedin.com/jobs/view/1/")).toBe("linkedin");
  expect(site("https://www.linkedin.com/posts/ana_hiring-activity-1")).toBe("linkedin-posts");
  expect(site("https://news.ycombinator.com/item?id=1")).toBe("hn");
  expect(site("https://www.ycombinator.com/companies/acme/jobs/1")).toBe("yc");
  expect(site("https://acme.com/careers")).toBe("hn");
  expect(site("not an address")).toBe("hn");
});

test("a known application form is found among other links", () => {
  expect(formIn("See https://acme.com and apply: https://jobs.ashbyhq.com/acme/1.")).toEqual({
    name: "Ashby",
    url: "https://jobs.ashbyhq.com/acme/1",
  });
  expect(formIn("https://acme.com/?from=greenhouse.io")).toBeNull();
});

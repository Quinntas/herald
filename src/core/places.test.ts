import { describe, expect, test } from "bun:test";
import { homeOf, placeOf, reachOf } from "./places.ts";

const home = homeOf("Belo Horizonte, Brazil")!;
const reach = (location: string, description = "", title = "Senior Engineer") =>
  reachOf({ title, location, description }, home, true);

describe("where you live", () => {
  test("is the last country named, in either language", () => {
    expect(home.code).toBe("BR");
    expect(homeOf("São Paulo, Brasil")?.code).toBe("BR");
    expect(homeOf("Austin, US")?.code).toBe("US");
    expect(homeOf("somewhere nice")).toBeNull();
  });
  test("a region it belongs to is home, and 'us' the pronoun is not a country", () => {
    expect(placeOf("Remote, LATAM", home)).toBe("home");
    expect(placeOf("EMEA", home)).toBe("away");
    expect(placeOf("come work with us", home)).toBeNull();
    expect(placeOf("Boston, MA", home)).toBe("away");
    expect(placeOf("Worldwide", home)).toBe("open");
  });
});

describe("reachOf", () => {
  test("a job at home, in its region or anywhere can be done", () => {
    expect(reach("São Paulo, São Paulo, Brazil")).toBe("yes");
    expect(reach("Bolivia, Brazil, Chile")).toBe("yes");
    expect(reach("Latin America")).toBe("yes");
    expect(reach("Anywhere")).toBe("yes");
  });
  test("remote inside another country cannot", () => {
    expect(reach("Poland")).toBe("no");
    expect(reach("Remote (US)")).toBe("no");
    expect(reach("Time zone: CET (+/- 3 hours)")).toBe("no");
    expect(reach("REMOTE (2h CET overlap)")).toBe("maybe");
    expect(reach("USA Only", "Our team can work from anywhere in the world.")).toBe("no");
    expect(reach("Anywhere in the World", "Headquarters: Remote - United States")).toBe("no");
    expect(reach("Remote", "You must be located in the United States.")).toBe("no");
  });
  test("what the posting says beats a local-looking place", () => {
    expect(reach("Berlin, Germany", "We hire remotely across Latin America.")).toBe("yes");
    expect(reach("Berlin, Germany", "Our team can work from anywhere in the world.")).toBe("maybe");
  });
  test("a place nobody named is left to Claude", () => {
    expect(reach("", "Great team, modern stack.")).toBe("maybe");
  });
  test("a hybrid job is not remote, unless remote is all you do not ask for", () => {
    expect(reach("Campinas, Brazil", "Hybrid, three days a week in the office.")).toBe("no");
    expect(reach("Brazil", "", "AI Engineer | Híbrido")).toBe("no");
    expect(reach("Brazil", "Remote or hybrid, you choose.")).toBe("yes");
    const job = { title: "Engineer", location: "Campinas, Brazil", description: "Hybrid." };
    expect(reachOf(job, home, false)).toBe("yes");
  });
  test("a post with one role closed and another open is still read", () => {
    const post = "1. Backend, US only.\n2. AI Engineer, fully remote for LATAM candidates.";
    expect(reach("", post, "")).toBe("yes");
  });
  test("without knowing where you live, nothing is ruled out by place", () => {
    const job = { title: "Engineer", location: "Poland", description: "" };
    expect(reachOf(job, null, true)).toBe("maybe");
  });
});

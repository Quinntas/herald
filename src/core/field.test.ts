import { expect, test } from "bun:test";
import { offField } from "./field.ts";

const wanted = "Senior AI Engineer Senior Backend Engineer";
const cv = "Python, TypeScript, Node, PostgreSQL. Some Kotlin years ago.";
const off = (title: string) => offField(title, wanted, cv);

test("other lines of work are passed over", () => {
  for (const title of [
    "Senior Product Manager",
    "Senior Engineering Manager, Infrastructure",
    "Senior QA Automation Engineer",
    "Senior Account Executive – B2B SaaS",
    "Senior Product Designer",
    "Senior Solutions Engineer",
  ])
    expect(off(title)).not.toBeNull();
});
test("a language the CV lacks rules a title out, one it has does not", () => {
  expect(off("Senior Software Engineer (Ruby on Rails)")).toContain("Ruby");
  expect(off("Senior Backend Engineer (.NET / SQL Server)")).toContain(".NET");
  expect(off("Senior Backend Engineer, Kotlin or Java")).toBeNull();
  expect(off("Senior Software Engineer - Python/Golang")).toBeNull();
  expect(off("Senior JavaScript Engineer")).toBeNull();
  const python = `${"Built it in Python. ".repeat(6)} One script in Java.`;
  expect(offField("Senior Java Engineer", wanted, python)).toContain("Java");
});
test("one role that fits is enough", () => {
  expect(off("Engineering Manager, Senior Backend Engineer, Product Designer")).toBeNull();
});
test("what you search for is never off, and without a CV languages do not count", () => {
  expect(offField("Senior QA Engineer", "QA Engineer", cv)).toBeNull();
  expect(offField("Senior Rust Engineer", wanted, "")).toBeNull();
});

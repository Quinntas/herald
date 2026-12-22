import { expect, test } from "bun:test";
import { companyPage, EasyApplyOnly } from "./apply-link.ts";
import type { Browsers } from "./browser.ts";

const asked: string[] = [];
const linkedin = (text: string, status = 200) =>
  ((work: (reader: unknown) => unknown) =>
    work({
      get: async (url: string) => {
        asked.push(url);
        return { status, text };
      },
    })) as unknown as Browsers["read"];
const none = linkedin("", 500);

test("follows a short link to a LinkedIn posting and on to the company", async () => {
  const page = '{"jobId":"4400000001","offsiteApplyUrl":"https://acme.com/jobs/1"}';
  const short = async () => "https://www.linkedin.com/jobs/view/4400000001?trk=x";
  expect(await companyPage("https://lnkd.in/eAbCdEf", linkedin(page), short)).toBe(
    "https://acme.com/jobs/1",
  );
  expect(asked).toEqual(["https://www.linkedin.com/jobs/view/4400000001/"]);
});

test("a company's own page is taken as it is", async () => {
  expect(await companyPage("acme.com/jobs/1", none)).toBe("https://acme.com/jobs/1");
});

test("says why there is no form to open", async () => {
  const at = "https://www.linkedin.com/jobs/view/4400000001/";
  await expect(companyPage(at, linkedin("/jobs/view/4400000001/apply/"))).rejects.toThrow(
    EasyApplyOnly,
  );
  await expect(companyPage(at, linkedin("nothing"))).rejects.toThrow("may be closed");
  await expect(companyPage(at, linkedin("", 401))).rejects.toThrow("sign in again");
  await expect(companyPage(at, linkedin("", 429))).rejects.toThrow("few minutes");
  await expect(
    companyPage("https://lnkd.in/a", none, async () => "http://127.0.0.1/"),
  ).rejects.toThrow("public websites");
  await expect(
    companyPage("https://lnkd.in/a", none, async () => "https://lnkd.in/a"),
  ).rejects.toThrow("in circles");
});

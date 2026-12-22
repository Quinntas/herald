import { expect, test } from "bun:test";
import type { Job } from "../core/types.ts";
import { emailsToApply, parseApplyPage, readApplyPage, withPage } from "./apply-page.ts";

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

test("takes the address a page asks applications to be sent to, and no other", () => {
  const to = (text: string) => emailsToApply(text).emails;
  expect(emailsToApply("Go e SQL.\n🔗 Candidate-se: Enviar currículo e pretensão salarial para ana@acme.com.br\n#Vagas")).toEqual({
    emails: ["ana@acme.com.br"],
    how: "Candidate-se: Enviar currículo e pretensão salarial para ana@acme.com.br",
  }); // prettier-ignore
  expect(to("How to apply\njobs@acme.com")).toEqual(["jobs@acme.com"]);
  expect(to("Send your resume to jobs [at] acme [dot] com")).toEqual(["jobs@acme.com"]);
  expect(to("© Acme. Talk to us: hello@acme.com")).toEqual([]);
  expect(to("Trouble applying? Write to help@acme.com with your application number")).toEqual([]);
  expect(to("Interested? If you need an accommodation, write to people@acme.com")).toEqual([]);
});

test("a mailto button counts when it is there to apply", () => {
  const link = (label: string, href = "mailto:ana@acme.com?subject=Vaga") =>
    emailsToApply("", [{ href, label }]).emails;
  expect(link("Aplicar agora")).toEqual(["ana@acme.com"]);
  expect(link("Contact")).toEqual([]);
  expect(link("Aqui", "mailto:Enviar%20CV%20para%20ana@acme.com")).toEqual(["ana@acme.com"]);
});

test("reads the job off its page, and tells a form from an address", () => {
  const data = JSON.stringify({
    "@graph": [{ "@type": "JobPosting", title: "Backend &amp; AI", hiringOrganization: { name: "Acme" } }],
  }); // prettier-ignore
  const page = (body: string) =>
    parseApplyPage(
      "https://jobs.example.com/1",
      `<head><script type="application/ld+json">${data}</script></head><nav><a href="/x">Apply here</a></nav><p>${body}</p>`,
    );
  const byEmail = page("Send your CV to ana@acme.com");
  expect(byEmail).toMatchObject({ title: "Backend & AI", company: "Acme", emails: ["ana@acme.com"], form: false }); // prettier-ignore
  expect(page('Send your CV to ana@acme.com or <a href="/form">Apply now</a>').form).toBe(true);
  expect(page('<input type="file" name="cv">').form).toBe(true);
  // The way Cloudflare hides one: each letter mixed with the first byte.
  const hidden = `42${[..."ana@acme.com"].map((it) => (it.charCodeAt(0) ^ 0x42).toString(16).padStart(2, "0")).join("")}`; // prettier-ignore
  expect(page(`Send your CV to <a href="/cdn-cgi/l/email-protection" class="x" data-cfemail="${hidden}">[email&#160;protected]</a>`).emails).toEqual(["ana@acme.com"]); // prettier-ignore
});

test("an address of Mentora Dados leads to the one job it names", async () => {
  const vagas = [
    { hash: "other", titulo: "Other", conteudo: "", link_aplicacao: "mailto:no@acme.com" },
    {
      hash: "4316bfced5",
      titulo: "Engenheiro de IA",
      empresa: "Acme",
      permalink: "https://mentoradados.com/vagas/engenheiro-de-ia/",
      conteudo: "<p>RAG e Python</p>",
      link_aplicacao: "mailto:Enviar%20CV%20para%20ana@acme.com",
    },
    { hash: "form", titulo: "Dados", permalink: "https://mentoradados.com/vagas/dados/", conteudo: "", link_aplicacao: "https://acme.gupy.io/jobs/1" }, // prettier-ignore
  ];
  const sent: string[] = [];
  const ask = async (_: string, init?: RequestInit) => {
    sent.push(String(init?.body));
    return Response.json({ success: true, data: { vagas } });
  };
  const at = "https://mentoradados.com/portal-de-vagas-v2/?vaga=";
  expect(await readApplyPage(`${at}4316bfced5`, ask)).toMatchObject({
    url: "https://mentoradados.com/vagas/engenheiro-de-ia/",
    title: "Engenheiro de IA",
    company: "Acme",
    emails: ["ana@acme.com"],
  });
  expect(sent[0]).toContain("vaga_hash=4316bfced5");
  expect(await readApplyPage(`${at}form`, ask)).toMatchObject({
    emails: [],
    onward: "https://acme.gupy.io/jobs/1",
  });
});

test("follows a page elsewhere, but never into a private network", async () => {
  const to = (location: string) => async (url: string) =>
    url.endsWith("/a") ? new Response(null, { status: 302, headers: { location } }) : html("<p>CV: ana@acme.com</p>"); // prettier-ignore
  expect((await readApplyPage("https://acme.com/a", to("/b")))?.url).toBe("https://acme.com/b");
  expect(await readApplyPage("https://acme.com/a", to("http://127.0.0.1/b"))).toBeNull();
  expect(await readApplyPage("https://acme.com/x", async () => html("", 404))).toBeNull();
  await expect(readApplyPage("https://acme.com/x", async () => html("", 503))).rejects.toThrow("503"); // prettier-ignore
});

test("a job takes over the address, the words and the link of its page", () => {
  const page = parseApplyPage("https://acme.com/1", "<p>Send your CV to ana@acme.com</p>");
  const job = { url: "https://www.linkedin.com/feed/update/1", emails: [], how: "Apply at https://lnkd.in/x" } as unknown as Job; // prettier-ignore
  const next = withPage(job, "We are hiring", page);
  expect(next.job).toMatchObject({
    emails: ["ana@acme.com"],
    how: "Send your CV to ana@acme.com",
    form: { name: "acme.com", url: "https://acme.com/1" },
    applyPage: "email",
  });
  expect(next.description).toBe("We are hiring\n\nSend your CV to ana@acme.com");
  expect(withPage(next.job, next.description, page).description).toBe(next.description);
});

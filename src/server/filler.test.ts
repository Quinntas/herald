import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox, type Browser } from "playwright";
import type { ActivityItem, Connections, FillSession, FillValue, Job } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import { Filler } from "./filler.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";
import { Tasks } from "./tasks.ts";

/** Pages of a pretend company, in a real Firefox. What is sent to it ends up in `received`. */
const PAGES: Record<string, string> = {
  "/": `<h1>Backend Engineer</h1><p>Build our payments platform in Go.</p>
    <button type="button" onclick="document.querySelector('#over').hidden=false">Apply now</button>
    <input placeholder="Search jobs" type="search">
    <div id="over" role="dialog" hidden style="position:fixed;inset:20px;overflow:auto;background:#fff">
    <form method="post" action="/sent" enctype="multipart/form-data">
      <label for="n">Full name <i>*</i></label><input id="n" name="name">
      <label>Email *<input name="email" type="email"></label>
      <div><span>Resume *</span><label>Upload a file<input type="file" name="cv" style="opacity:0"></label></div>
      <div style="position:absolute;left:-9999px"><label>Leave this empty<input name="trap1"></label></div>
      <div style="height:0;overflow:hidden"><label>Website<input name="trap2"></label></div>
      <div aria-hidden="true"><label>Fax<input name="trap3"></label></div>
      <label>Years with Go *<input name="years" type="number"></label>
      <div style="height:1500px"></div>
      <label>Why did you leave your last job?<textarea name="left" maxlength="200"></textarea></label>
      <fieldset><legend>Do you need a visa? *</legend>
        <label><input type="radio" name="visa" value="1">Yes</label>
        <label><input type="radio" name="visa" value="0">No</label></fieldset>
      <label for="g">Gender</label><select id="g" name="gender"><option value="">Select</option><option value="f">Woman</option><option value="m">Man</option></select>
      <fieldset><legend>Which of these have you used?</legend>
        <label><input type="checkbox" name="used" value="go">Go</label>
        <label><input type="checkbox" name="used" value="rs">Rust</label>
        <label><input type="checkbox" name="used" value="pg">Postgres</label></fieldset>
      <label id="cl">Country *</label>
      <div><input id="country" name="country" role="combobox" aria-labelledby="cl" autocomplete="off"><ul id="list" role="listbox" hidden></ul></div>
      <label><input type="checkbox" name="agree" value="yes">I agree to the privacy policy *</label>
      <button>Submit application</button><button type="button">Exit</button>
    </form></div>
    <script>
      const list = document.querySelector('#list'), box = document.querySelector('#country');
      const draw = () => { list.hidden = false; list.innerHTML = '';
        for (const name of ['Argentina','Brazil','Chile'].filter((it) => it.toLowerCase().includes(box.value.toLowerCase()))) {
          const item = Object.assign(document.createElement('li'), { textContent: name });
          item.setAttribute('role', 'option');
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = () => { box.value = name; list.hidden = true; };
          list.append(item);
        } };
      box.onfocus = box.oninput = draw; box.onclick = draw; box.onblur = () => (list.hidden = true);
    </script>`,
  "/steps": `<form id="f"><div id="one"><label>First name *<input name="first"></label>
      <label>Can you travel? *<select name="travel"><option></option><option>Yes</option><option>No</option></select></label>
      <div id="more"></div><button type="submit">Next</button></div></form>
    <script>
      const f = document.querySelector('#f');
      f.travel.onchange = () => (document.querySelector('#more').innerHTML = f.travel.value === 'Yes' ? '<label>How often?<input name="often"></label>' : '');
      f.onsubmit = (event) => { event.preventDefault();
        if (f.first.value === 'Ana') f.innerHTML = '<label>Last name *<input name="last"></label><button type="button" onclick="fetch(\\'/sent\\',{method:\\'POST\\',body:\\'steps\\'}).then(()=>document.body.innerHTML=\\'<h1>Thank you for applying</h1>\\')">Finish</button>'; };
    </script>`,
  "/framed": `<h1>Careers</h1><iframe src="/inner" width="600" height="400"></iframe>`,
  "/inner": `<form><label>Email<input name="email"></label><label>Password<input type="password"></label><button>Sign up</button></form>`,
  "/stubborn": `<form><label>Name<input id="n"></label><label>Sex<input role="combobox" id="s" readonly></label>
      <ul id="l" hidden><li role="option">Female</li><li role="option">Male</li></ul><button>Submit</button></form>
    <script>const s = document.querySelector('#s'), l = document.querySelector('#l'), n = document.querySelector('#n');
      s.onclick = () => (l.hidden = false); s.onblur = () => setTimeout(() => (l.hidden = true), 50);
      l.onclick = () => { s.value = 'Female'; l.hidden = true; };
      n.onblur = () => (n.value = n.value || 'Someone');</script>`,
  "/hangs": `<a href="/slow-tab" target="_blank">Apply now</a>`,
  "/slow-tab": `<label>Email *<input name="email"></label><button>Submit</button><iframe src="/never" width="300" height="200"></iframe>`,
  "/by-email": `<title>Data Engineer</title><div role="dialog" style="position:fixed;bottom:0"><p>Cookies</p><label><input type="checkbox">Ads</label><button>Accept</button></div>
    <div id="job"></div><script>setTimeout(() => (document.querySelector('#job').innerHTML = '<h1>Data Engineer</h1><p>Send your CV to jobs@example-pay.com</p>'), 300)</script>`,
  "/either": `<title>Data Engineer</title><p>Send your CV to jobs@example-pay.com or use the form.</p><form><label>Name *<input></label><label>Resume<input type="file"></label><button>Submit</button></form>`,
  "/many": `<h1>Openings</h1>${["a", "b", "c"].map((it) => `<p>Engineer ${it}</p><a href="mailto:${it}@example-pay.com">Apply</a>`).join("")}<button>More</button>`,
  "/closed": `<h1>Backend Engineer</h1><p>This job posting is closed.</p><button>Share</button>`,
  "/upload": `<form><div id="up"><span>Resume *</span><input type="file"></div><label>Name *<input></label><button>Submit</button></form>
    <script>const up = document.querySelector('#up'), file = up.querySelector('input');
      file.onchange = () => { const { name } = file.files[0]; up.innerHTML = 'Resume *';
        setTimeout(() => (up.innerHTML = 'Resume * <p>' + name + '</p><button type="button">Remove</button>'), 3000); };</script>`,
  "/picky": `<form onsubmit="event.preventDefault();const e=this.email;e.setAttribute('aria-invalid','true');document.querySelector('#say').innerHTML='<p role=alert>Use your work email</p>'">
      <label>Email *<input name="email"></label><div id="say"></div><button>Submit</button></form>`,
  // Boxes that keep only what is picked from the list they offer while you type.
  "/lists": `<form method="post" action="/sent" enctype="multipart/form-data">
      <label for="town">Location *</label><div><input id="town" name="town" autocomplete="off"><div class="dropdown-container"><div class="dropdown-results"></div><div style="display:none">Nothing found</div></div></div>
      <label for="school">School *</label><div><input id="school" name="school" role="combobox" aria-autocomplete="list" autocomplete="off"><div class="dropdown"></div></div>
      <label id="tz">Time zone *</label><div role="combobox" aria-haspopup="listbox"><input id="zone" name="zone" aria-labelledby="tz" aria-autocomplete="list"><div class="menu"></div></div>
      <label id="lv">Level *</label><button type="button" id="level" aria-haspopup="listbox" aria-labelledby="lv level">Select</button><input type="hidden" name="level"><ul id="levels" role="listbox" hidden><li role="option">Junior</li><li role="option">Senior</li></ul>
      <label>Main language *<input name="lang" list="langs"></label><datalist id="langs"><option>Go</option><option>Rust</option></datalist>
      <button>Submit</button></form>
    <script>
      const lookUp = (id, all) => { const box = document.getElementById(id), next = box.nextElementSibling, list = next.firstElementChild || next; let picked = '';
        box.oninput = () => { picked = ''; list.innerHTML = '<div class="item">Loading…</div>'; const text = box.value.toLowerCase();
          setTimeout(() => { list.innerHTML = ''; if (!text || text !== box.value.toLowerCase()) return;
            for (const name of all.filter((it) => it.toLowerCase().startsWith(text))) {
              const row = Object.assign(document.createElement('div'), { className: id === 'town' ? 'place' : 'item', textContent: name });
              row.onmousedown = (event) => { event.preventDefault(); picked = box.value = name; list.innerHTML = ''; };
              list.append(row); } }, 250); };
        box.onblur = () => { box.value = picked; list.innerHTML = ''; }; };
      lookUp('town', ['Recife, State of Pernambuco, Brazil', 'Recife Antigo, Recife, State of Pernambuco, Brazil', 'Lisbon, Portugal']);
      lookUp('school', ['Federal University of Bahia', 'Federal University of Pernambuco', 'Other']);
      lookUp('zone', ['UTC-03:00 Recife', 'UTC+00:00 Lisbon']);
      // While its list is open, this one hides every other question from readers.
      const school = document.querySelector('#school'), others = [...document.querySelectorAll('label,input,button')].filter((it) => it !== school);
      const hide = (on) => { school.setAttribute('aria-expanded', on); for (const it of others) on ? it.setAttribute('aria-hidden', 'true') : it.removeAttribute('aria-hidden'); };
      school.addEventListener('input', () => hide(true));
      school.onkeydown = (event) => { if (event.key === 'Escape') hide(false); };
      school.nextElementSibling.addEventListener('mousedown', () => hide(false));
      const level = document.querySelector('#level'), levels = document.querySelector('#levels');
      level.onclick = () => (levels.hidden = !levels.hidden);
      levels.onclick = (event) => { level.textContent = level.nextElementSibling.value = event.target.textContent; levels.hidden = true; };
    </script>`,
  "/auto": `<h1>Backend Engineer</h1><p>Build payments in Go.</p><a href="/auto-1" role="button">Apply now</a>`,
  "/auto-1": `<form action="/auto-2"><label>Full name *<input name="name"></label><button>Continue</button><button type="button">Continue with Google</button></form>`,
  "/auto-2": `<form method="post" action="/sent" enctype="multipart/form-data"><label>Email *<input name="email"></label>
      <label>Tell us about a hard bug *<textarea name="bug"></textarea></label><button>Submit application</button></form>`,
  "/consent": `<form method="post" action="/sent"><label>Email *<input name="email"></label><label><input type="checkbox" required>I agree to the terms of use *</label><button>Submit</button></form>`,
  "/silent": `<form onsubmit="event.preventDefault();window.times=(window.times||0)+1;document.title=window.times"><label>Email *<input name="email"></label><button>Submit</button></form>`,
  "/openings": `<h1>Openings</h1>${["a", "b", "c"].map((it) => `<p>Engineer ${it}</p><a href="/auto-1?${it}">Apply</a>`).join("")}`,
  "/code": `<form><p>We sent a code to your email.</p><label>Verification code<input name="code"></label><button>Continue</button></form>`,
};

/**
 * A page of jobs, schools and skills the way Workday draws it: filled in badly from a CV, dates in a
 * box for each part, everything drawn again when an entry comes or goes, and a box drawn again once
 * it is left. What it holds in the end is in `window.state`.
 */
PAGES["/experience"] =
  `<div id="app"></div><div id="popup"></div><style>.see{opacity:0}</style><script>
  let uid = 220;
  const job = (title = '', company = '', from = '', to = '', here = false, about = '') => ({ id: 'work-' + uid++, title, company, place: '', here, from, to, about });
  const state = window.state = {
    jobs: [job('Senior Engineer', 'Ana Souza', '', '', false, 'Backend'), job('Lead', 'Ledger Project', '2024-09', '', true), job('Tech Lead, Acme', 'Acme', '2025-03', '', true)],
    langs: [{ id: 'lang-1', name: 'English', level: '' }, { id: 'lang-2', name: 'Portuguese', level: '' }],
    skills: ['Business (Suggested)', 'Docker (Software) (Suggested)'], sites: [], files: [], sent: 0 };
  const ALL = ['Python (Programming Language)', 'Python Tools', 'Go (Programming Language)', 'Go (Game)', 'Docker (Software)', 'PostgreSQL'];
  const esc = (text) => text.replace(/"/g, '&quot;');
  const text = (key, it, name, label, star) => '<div><label for="' + it.id + '--' + name + '"><span>' + label + (star ? '<abbr aria-hidden="true">*</abbr>' : '') + '</span></label><div><input id="' + it.id + '--' + name + '" name="' + name + '" data-set="' + key + '.' + name + '" aria-required="' + !!star + '" value="' + esc(it[name]) + '"></div></div>';
  const date = (key, it, name, label) => { const [y = '', m = ''] = it[name].split('-'), at = it.id + '--' + name;
    const box = (part, max, now) => '<div><div aria-hidden="true">' + (now || part) + '</div><input class="see" role="spinbutton" aria-label="' + part + '" aria-valuemax="' + max + '" aria-required="true" id="' + at + '-' + part + '" data-date="' + key + '.' + name + '" value="' + (now ? Number(now) : '') + '"></div>';
    return '<div><fieldset><legend><label><span>' + label + '<abbr aria-hidden="true">*</abbr></span></label></legend><div aria-hidden="true" id="now-' + at + '">current value is ' + (it[name] || 'MM/YYYY') + '</div><div role="group" aria-labelledby="now-' + at + '"><div>' + box('Month', 12, m) + '<div>/</div>' + box('Year', 9999, y) + '</div><div role="button" aria-label="Calendar">c</div></div></fieldset></div>'; };
  const group = (name, inside, note = '') => '<div role="group" aria-labelledby="' + name.replace(/ /g, '-') + '"><h4 id="' + name.replace(/ /g, '-') + '">' + name + '</h4>' + note + inside + '</div>';
  const cut = (list, index) => '<button data-cut="' + list + '.' + index + '"><span>Delete</span></button>';
  const list = (it, name, label, now) => '<div><label for="' + it.id + '--' + name + '"><span>' + label + '<abbr aria-hidden="true">*</abbr></span></label><button type="button" aria-haspopup="listbox" id="' + it.id + '--' + name + '" aria-label="' + label + ' ' + (now || 'Select One') + ' Required">' + (now || 'Select One') + '</button></div>';
  const add = (list, some) => '<div><button data-add="' + list + '">' + (some.length ? 'Add Another' : 'Add') + '</button></div>';
  const app = document.querySelector('#app'), popup = document.querySelector('#popup');
  const draw = () => { app.innerHTML = '<h3>My Experience</h3>' +
    group('Work Experience', state.jobs.map((it, n) => group('Work Experience ' + (n + 1), text('jobs.' + n, it, 'title', 'Job Title', 1) + text('jobs.' + n, it, 'company', 'Company', 1) + text('jobs.' + n, it, 'place', 'Location') +
      '<div><label for="' + it.id + '--here">I currently work here</label><input type="checkbox" name="here" data-here="' + n + '" id="' + it.id + '--here"' + (it.here ? ' checked' : '') + '></div>' + date('jobs.' + n, it, 'from', 'From') + (it.here ? '' : date('jobs.' + n, it, 'to', 'To')) +
      '<div><label for="' + it.id + '--about">Role Description</label><textarea id="' + it.id + '--about" data-set="jobs.' + n + '.about">' + it.about + '</textarea></div>', n ? cut('jobs', n) : '')).join('') + add('jobs', state.jobs)) +
    group('Languages', state.langs.map((it, n) => group('Language ' + (n + 1), list(it, 'name', 'Language', it.name) + list(it, 'level', 'Overall', it.level), cut('langs', n))).join('') + add('langs', state.langs)) +
    group('Skills', '<div><label for="skills"><span>Type to Add Skills<abbr aria-hidden="true">*</abbr></span></label><div data-automation-id="multiSelectContainer"><input id="skills" enterkeyhint="search" placeholder="Search" aria-required="true" autocomplete="off"><div aria-hidden="true">' + state.skills.length + ' items selected</div><ul role="listbox" aria-label="items selected">' + state.skills.map((it, n) => '<li role="presentation"><div role="option" aria-label="' + it + ', press delete to clear value."><div data-automation-id="DELETE_charm" data-drop="' + n + '" style="width:12px;height:12px"></div><p>' + it + '</p></div></li>').join('') + '</ul></div></div>') +
    group('Resume/CV', '<div><label id="up"><span>Upload a file (5MB max)<abbr>*</abbr></span></label><div aria-labelledby="up"><div>Drop files here</div><button type="button">Select files</button><input type="file" multiple style="display:none"></div>' + state.files.map((it) => '<div><div>' + it + '</div><div>102 KB</div></div>').join('') + '</div>') +
    group('Websites', '<p>Add any relevant websites.</p>' + state.sites.map((it, n) => group('Websites ' + (n + 1), text('sites.' + n, it, 'url', 'URL', 1), cut('sites', n))).join('') + add('sites', state.sites)) +
    '<button data-back>Back</button><button data-next>Save and Continue</button>'; };
  draw();
  const target = (path) => { const [name, at, key] = path.split('.'); return [state[name][at], key]; };
  const close = () => (popup.innerHTML = '');
  const offer = (rows, pick) => { popup.innerHTML = '<div role="listbox">' + rows.map((it) => '<div role="option">' + it + '</div>').join('') + '</div>'; popup.onmousedown = (event) => { event.preventDefault(); const row = event.target.closest('[role=option]'); if (row) pick(row.textContent); }; };
  app.addEventListener('focusout', (event) => { const { set } = event.target.dataset; close(); if (!set) return; const [it, key] = target(set); if (it[key] === event.target.value) return; it[key] = event.target.value;
    // Drawn again, as a page does when a box goes from wrong to right.
    const again = event.target.cloneNode(true); again.removeAttribute('data-herald'); again.value = it[key]; event.target.replaceWith(again); });
  app.addEventListener('change', (event) => { const { here } = event.target.dataset; if (here) { const it = state.jobs[here]; it.here = event.target.checked; if (it.here) it.to = ''; draw(); } if (event.target.type === 'file') { const names = [...event.target.files].map((it) => it.name); setTimeout(() => { state.files.push(...names); draw(); }, 300); } });
  app.addEventListener('click', (event) => { const hit = event.target.closest('button,[data-drop]'); if (!hit) return; const { cut, add, drop } = hit.dataset;
    if (cut) { const [name, at] = cut.split('.'); setTimeout(() => { state[name].splice(at, 1); draw(); }, 200); }
    if (add) { setTimeout(() => { state[add].push(add === 'jobs' ? job() : { id: add + '-' + uid++, url: '', name: '', level: '' }); draw(); }, 200); }
    if (drop) { state.skills.splice(drop, 1); draw(); }
    if (hit.getAttribute('aria-haspopup')) { const [id, key] = hit.id.split('--'); offer(key === 'level' ? ['Beginner', 'Intermediate', 'Fluent'] : ['English', 'Portuguese', 'Spanish'], (row) => { state.langs.find((it) => it.id === id)[key] = row; close(); draw(); }); }
    if ('next' in hit.dataset) { state.sent += 1; document.body.innerHTML = '<h1>Thank you for applying!</h1>'; } });
  app.addEventListener('keydown', (event) => { const box = event.target;
    if (event.key === 'Escape') close();
    if (box.id === 'skills' && event.key === 'Enter') { const asked = box.value.toLowerCase(); setTimeout(() => { const rows = ALL.filter((it) => it.toLowerCase().startsWith(asked)); const pick = (row) => { if (!state.skills.includes(row)) state.skills.push(row); close(); draw(); };
      if (rows.length === 1) pick(rows[0]); else offer(rows, pick); }, 250); }
    const { date } = box.dataset; if (!date) return; event.preventDefault(); const month = box.getAttribute('aria-label') === 'Month'; let now = box.value;
    if (event.key === 'Backspace') now = ''; else if (/^\\d$/.test(event.key)) now = String(Number((now + event.key).slice(month ? -2 : -4))); else return;
    box.value = now; const [it, key] = target(date); let [y = '', m = ''] = it[key].split('-'); if (month) m = now && now.padStart(2, '0'); else y = now && now.padStart(4, '0'); it[key] = y + '-' + m; });
</script>`;

let browser: Browser;
let folder: string;
let db: Awaited<ReturnType<typeof openDb>>;
let server: ReturnType<typeof Bun.serve>;
let store: Store;
let filler: Filler;
let received: Record<string, unknown>[] = [];
let asked: { system: string; prompt: string }[] = [];
let statuses: string[][] = [];
let drafts: string[][] = [];
let answers: object[] | ((prompt: string) => object[]) = [];
let work: ActivityItem[] = [];
let found: ActivityItem[] = [];
let searched: unknown[][] = [];

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-filler-"));
  writeFileSync(join(folder, "ana.pdf"), "%PDF-1.4 made up");
  db = await openDb({ url: join(folder, "test.db") });
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/never") await Bun.sleep(60_000);
      if (request.method === "POST") {
        const form = await request.formData().catch(() => null);
        received.push(
          form
            ? Object.fromEntries(
                [...new Set(form.keys())].map((key) => {
                  const all = form.getAll(key).map((it) => (it instanceof File ? it.name : it));
                  return [key, all.length > 1 ? all : all[0]];
                }),
              )
            : { sent: pathname },
        );
        return new Response("<h1>Thank you for applying!</h1>", {
          headers: { "content-type": "text/html" },
        });
      }
      return new Response(`<!doctype html><html lang="en"><body>${PAGES[pathname] ?? ""}`, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  });
  browser = await firefox.launch({ executablePath: process.env.FIREFOX_PATH });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  void server?.stop(true);
  db?.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});

beforeEach(async () => {
  [received, asked, statuses, drafts, answers, work] = [[], [], [], [], [], []];
  [found, searched] = [[], []];
  store = new Store(db);
  const real = new Tasks({ store } as ConstructorParameters<typeof Tasks>[0]);
  store.connections = async () => ({}) as Connections;
  await store.db.run("delete from jobs");
  await store.db.run("delete from meta");
  await store.saveSettings({
    ...DEFAULT_SETTINGS,
    profile: {
      ...DEFAULT_SETTINGS.profile,
      name: "Ana Souza",
      contact: { email: "ana@example.com", phone: "", location: "Recife", links: [] },
    },
    cvs: [{ id: "cv-1", name: "Ana CV", lang: "en", file: "ana.pdf", driveId: null }],
    strider: {
      ...DEFAULT_SETTINGS.strider,
      answers: [
        { question: "Do you need a visa?", value: "No" },
        { question: "Veteran status", value: "PRIVATE-ANSWER" },
      ],
    },
  });
  filler = new Filler({
    store,
    cvFolder: folder,
    open: () => browser.newContext(),
    tasks: {
      setJobStatus: async (...args: string[]) => void statuses.push(args),
      jobByEmail: real.jobByEmail.bind(real),
      draftApplication: async (...args: string[]) => void drafts.push(args),
      recentWork: async () => work,
      findWork: async (...args: unknown[]) => {
        searched.push(args);
        return found;
      },
    },
    llm: {
      mode: "cli",
      ask: async (ask: { system: string; prompt: string }) => {
        asked.push(ask);
        return {
          role: "Backend Engineer",
          company: "Example Pay",
          answers: typeof answers === "function" ? answers(ask.prompt) : answers,
        };
      },
    },
  } as unknown as ConstructorParameters<typeof Filler>[0]);
});
afterEach(() => filler.close());

const ready = async (): Promise<FillSession> => {
  const until = Date.now() + 25_000;
  while (filler.state?.phase === "working") {
    if (Date.now() > until) throw new Error(`Still ${filler.state.doing}`);
    await Bun.sleep(50);
  }
  if (!filler.state) throw new Error("No form is open");
  return filler.state;
};
const open = async (path: string, jobId: string | null = null) => {
  await filler.start({ url: `${server.url.origin}${path}`, jobId });
  return ready();
};
const press = async (label: string) => {
  const { step, buttons } = await ready();
  const button = buttons.find((item) => item.label === label);
  if (!button) throw new Error(`No ${label} among ${buttons.map((it) => it.label).join(", ")}`);
  filler.press(step, button.key, label);
  return ready();
};
/** Approves the answers shown, with these changed. */
const approve = async (changes: Record<string, FillValue> = {}) => {
  const { step, fields } = await ready();
  const values = Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.label in changes ? (changes[field.label] ?? null) : field.value,
    ]),
  );
  await filler.fill(step, values);
  return ready();
};
const shown = (state: FillSession) =>
  Object.fromEntries(state.fields.map((field) => [field.label, field.value]));

test("fills in a whole form, one approved step at a time", async () => {
  let state = await open("/");
  expect(state.phase).toBe("next");
  expect(state.fields).toEqual([]);
  expect(state.buttons[0]).toMatchObject({ label: "Apply now", kind: "open" });

  answers = [
    { number: 1, known: true, source: "2020-2025 Go", values: ["5"], why: "2020 to 2025" },
    { number: 2, known: false, source: "", values: [], why: "Only you know why" },
    { number: 3, known: true, source: "Go, Postgres", values: ["Go", "Postgres"], why: "Listed" },
    { number: 4, known: true, source: "Recife, Brazil", values: ["Brazil"], why: "Lives there" },
  ];
  state = await press("Apply now");
  expect(state.phase).toBe("answers");
  // Traps for robots are not even shown.
  expect(shown(state)).toEqual({
    "Full name": "Ana Souza",
    Email: "ana@example.com",
    Resume: "cv-1",
    "Years with Go": "5",
    "Why did you leave your last job?": null,
    "Do you need a visa?": "No",
    Gender: null,
    "Which of these have you used?": ["Go", "Postgres"],
    Country: "Brazil",
    "I agree to the privacy policy": null,
  });
  expect(state).toMatchObject({ title: "Backend Engineer", company: "Example Pay" });
  expect(state.fields.find((field) => field.label === "Country")?.options).toEqual([
    "Argentina",
    "Brazil",
    "Chile",
  ]);
  // What is yours to say never reaches Claude, and neither does what you said about it before.
  const sent = `${asked[0]?.system}${asked[0]?.prompt}`;
  expect(asked).toHaveLength(1);
  expect(sent).not.toContain("PRIVATE-ANSWER");
  expect(sent.split("=== Questions")[1]).not.toMatch(/Gender|privacy policy/);
  expect(state.fields.filter((field) => field.problem).map((field) => field.label)).toEqual([
    "I agree to the privacy policy",
  ]);

  state = await approve({ "I agree to the privacy policy": "yes", Gender: "Woman" });
  expect(state.phase).toBe("next");
  // All of them, also those the page has scrolled past.
  expect(state.fields).toHaveLength(10);
  expect(state.fields.filter((field) => field.value !== null && !field.filled)).toEqual([]);
  expect(received).toEqual([]);
  expect(state.buttons[0]).toMatchObject({ label: "Submit application", kind: "submit" });

  state = await press("Submit application");
  expect(received).toEqual([
    {
      name: "Ana Souza",
      email: "ana@example.com",
      cv: "ana.pdf",
      trap1: "",
      trap2: "",
      trap3: "",
      years: "5",
      left: "",
      visa: "0",
      gender: "f",
      used: ["go", "pg"],
      country: "Brazil",
      agree: "yes",
    },
  ]);
  expect(state.says).toMatchObject({ good: true, text: "Thank you for applying!" });

  // Kept for the next form: what you said yourself, but no promise.
  const kept = (await store.settings()).strider.answers.map((item) => item.question);
  expect(kept).toContain("Gender");
  expect(kept).not.toContain("I agree to the privacy policy");
  await filler.finish();
  const jobs = (await store.snapshot()).jobs;
  expect(jobs).toMatchObject([
    { source: "added", status: "applied", title: "Backend Engineer", company: "Example Pay" },
  ]);
  expect(filler.state).toBeNull();
}, 60_000);

test("writes an answer again with what you say, and types it in only once approved", async () => {
  await open("/");
  const state = await press("Apply now");
  const key = (label: string) => state.fields.find((field) => field.label === label)?.key ?? "";
  const left = key("Why did you leave your last job?");

  answers = [{ number: 1, known: false, source: "", values: [], why: "Only you know why" }];
  expect(await filler.redraft(state.step, left, "", "")).toEqual({
    value: null,
    why: "Only you know why",
    warning: null,
    invented: false,
  });
  answers = [
    { number: 1, known: true, source: "you", values: ["The team was closed."], why: "You said so" },
  ];
  const draft = await filler.redraft(state.step, left, "Old words", "the team was closed");
  expect(draft).toMatchObject({ value: "The team was closed.", why: "You said so" });
  const prompt = asked.at(-1)?.prompt ?? "";
  expect(prompt).toContain("Old words");
  expect(prompt).toContain("the team was closed");
  expect(prompt.split("=== Questions")[1]).not.toContain("Years with Go");
  // The rest of the form stays as it was, and nothing is on the page yet.
  expect(filler.state).toMatchObject({ step: state.step, phase: "answers" });
  expect(await browser.contexts().at(-1)?.pages()[0]?.inputValue("textarea")).toBe("");

  // Longer than the page takes: cut after a whole sentence.
  answers = [{ number: 1, known: true, source: "you", values: ["One more. ".repeat(40)], why: "" }];
  const long = await filler.redraft(state.step, left, "", "");
  expect(long.value?.length).toBeLessThanOrEqual(200);

  for (const label of ["Gender", "Full name", "I agree to the privacy policy"])
    await expect(filler.redraft(state.step, key(label), "", "")).rejects.toThrow("yours");
  await expect(filler.redraft(state.step - 1, left, "", "")).rejects.toThrow("changed");

  const done = await approve({
    "Why did you leave your last job?": draft.value,
    "I agree to the privacy policy": "yes",
  });
  expect(done.fields.find((field) => field.key === left)).toMatchObject({
    value: "The team was closed.",
    from: "redraft",
    filled: true,
  });
  // Claude's words are not kept as an answer of yours.
  const kept = (await store.settings()).strider.answers.map((item) => item.question);
  expect(kept).not.toContain("Why did you leave your last job?");
}, 60_000);

test("goes through steps, and asks about questions an answer brings up", async () => {
  await open("/steps");
  let state = await approve({ "Can you travel?": "Yes" });
  expect(state.phase).toBe("answers");
  expect(shown(state)).toEqual({
    "First name": "Ana",
    "Can you travel?": "Yes",
    "How often?": null,
  });
  state = await approve({ "How often?": "Monthly" });
  expect(state.phase).toBe("next");
  state = await press("Next");
  expect(shown(state)).toEqual({ "Last name": "Souza" });
  await approve();
  expect(received).toEqual([]);
  state = await press("Finish");
  expect(received).toEqual([{ sent: "/sent" }]);
  expect(state.says?.good).toBe(true);
  expect(state.pressed).toEqual(["Next", "Finish"]);
}, 60_000);

test("an approval counts only for what you saw", async () => {
  const state = await open("/steps");
  await expect(filler.fill(state.step - 1, {})).rejects.toThrow("changed");
  await expect(open("/steps")).rejects.toThrow("Another form is open");
  const filled = await approve({ "Can you travel?": "No" });
  expect(() => filler.press(filled.step, "h0-99", "Next")).toThrow("no longer there");

  // Something on the page changes an answer after you looked at it.
  await open2("/");
  const page = browser.contexts().at(-1)?.pages()[0];
  await press("Apply now");
  await approve({ "I agree to the privacy policy": "yes" });
  await page?.fill("#n", "Someone Else");
  const stopped = await press("Submit application");
  expect(stopped.error).toMatch(/^Not sent: Full name changed/);
  expect(received).toEqual([]);
}, 60_000);
const open2 = async (path: string) => {
  await filler.close();
  return open(path);
};

test("reads a form inside a frame and leaves the password to you", async () => {
  const state = await open("/framed");
  expect(shown(state)).toEqual({ Email: "ana@example.com", Password: null });
  expect(state.yours).toMatch(/password/);
  await expect(approve()).resolves.toMatchObject({ phase: "next" });
  const { fields } = await ready();
  expect(fields.map((field) => field.filled)).toEqual([true, null]);
}, 60_000);

test("says so when the page holds something other than your answer", async () => {
  await open("/stubborn");
  let state = await approve({ Sex: "Male" });
  expect(state.fields.map((field) => [field.label, field.filled, field.problem])).toEqual([
    ["Name", true, null],
    ["Sex", false, "The page has “Female”"],
  ]);
  filler.edit(state.step);
  state = await approve({ Name: null });
  expect(state.fields[0]).toMatchObject({ filled: false, problem: "The page still has “Someone”" });
}, 60_000);

test("a part of the page that never loads holds nothing up", async () => {
  await open("/hangs");
  const state = await press("Apply now");
  expect(shown(state)).toEqual({ Email: "ana@example.com" });
}, 60_000);

test("says when the opening is closed", async () => {
  const state = await open("/closed");
  expect(state.says).toEqual({ text: "This job posting is closed.", good: false });
}, 60_000);

test("waits for a file to be taken, also when its button goes away", async () => {
  await open("/upload");
  const state = await approve();
  expect(state).toMatchObject({ phase: "next", error: null });
  expect(state.fields.map((field) => [field.label, field.filled])).toEqual([
    ["Resume", true],
    ["Name", true],
  ]);
}, 60_000);

test("shows what the page does not accept", async () => {
  await open("/picky");
  await approve();
  const state = await press("Submit");
  expect(state.phase).toBe("answers");
  expect(state.says).toEqual({ text: "Use your work email", good: false });
  expect(state.fields[0]?.problem).toBe("The page does not accept this");
}, 60_000);

test("a job of Herald's is marked as applied, and a closed window is said so", async () => {
  const job = { id: "remotive:1", source: "remotive", title: "Go Engineer", company: "Acme", status: "new", url: "x", foundAt: 1, emails: [], flags: [] } as unknown as Job; // prettier-ignore
  await store.saveJob(job, "A posting");
  const state = await open("/picky", job.id);
  expect(state).toMatchObject({ title: "Go Engineer", company: "Acme" });
  await browser.contexts().at(-1)?.close();
  expect(filler.state).toMatchObject({ closed: true, error: "The window was closed" });
  expect(() => filler.press(state.step, "a", "b")).toThrow("window was closed");
  await filler.finish();
  expect(statuses).toEqual([[job.id, "applied"]]);
  expect(filler.state).toBeNull();
}, 60_000);

test("a page that only takes emails becomes an email, cookie window or not", async () => {
  const state = await open("/by-email");
  expect(state).toMatchObject({ byEmail: true, closed: true, error: null, title: "Data Engineer" });
  expect(asked).toEqual([]);
  expect(drafts).toEqual([[state.jobId ?? "", "email"]]);
  const found = await store.job(state.jobId ?? "");
  expect(found?.job).toMatchObject({
    source: "added",
    status: "new",
    emails: ["jobs@example-pay.com"],
    how: "Send your CV to jobs@example-pay.com",
  });
  // The same link again is the same job, and the finished session is in nobody's way.
  expect((await open("/by-email")).jobId).toBe(state.jobId);
  await store.saveJob({ ...(found?.job as Job), status: "sent" });
  expect((await open("/by-email")).error).toContain("already applied");
}, 60_000);

test("with a form and an address, the form opens and the email is one press away", async () => {
  const state = await open("/either");
  expect(state).toMatchObject({ byEmail: false, phase: "answers", email: "jobs@example-pay.com" });
  expect(() => filler.switchToEmail(state.step + 1)).toThrow("changed");
  filler.switchToEmail(state.step);
  const next = await ready();
  expect(next).toMatchObject({ byEmail: true, error: null });
  expect((await store.job(next.jobId ?? ""))?.job.applyPage).toBe("form");
  expect(received).toEqual([]);
}, 60_000);

test("a list of openings does not pick an address for you", async () => {
  expect(await open("/many")).toMatchObject({ byEmail: false, email: null });
}, 60_000);

const item = (state: FillSession, label: string) => {
  const found = state.fields.find((field) => field.label === label);
  if (!found) throw new Error(`No ${label} among ${state.fields.map((it) => it.label).join(", ")}`);
  return found;
};

test("types in a list, then picks the right one of what it offers", async () => {
  let state = await open("/lists");
  expect(state.fields.map(({ label, type, search }) => [label, type, search])).toEqual([
    ["Location", "text", false],
    ["School", "choice", true],
    ["Time zone", "choice", true],
    ["Level", "choice", false],
    ["Main language", "choice", false],
  ]);
  expect(item(state, "Level").options).toEqual(["Junior", "Senior"]);
  expect(item(state, "Main language").options).toEqual(["Go", "Rust"]);

  // You can see what the page has before you choose, and looking changes nothing on it.
  const school = item(state, "School").key;
  expect(await filler.find(state.step, school, "federal")).toEqual([
    "Federal University of Bahia",
    "Federal University of Pernambuco",
  ]);
  expect(await filler.find(state.step, school, "Harvard")).toEqual([]);
  expect(await browser.contexts().at(-1)?.pages()[0]?.inputValue("#school")).toBe("");

  state = await approve({
    Location: "Recife, Brazil",
    School: "Federal University",
    "Time zone": "UTC-03:00",
    Level: "Senior",
    "Main language": "Go",
  });
  // Two schools fit, so it is yours to say which. The rest is in, in the page's own words.
  expect(state.phase).toBe("answers");
  expect(item(state, "School")).toMatchObject({
    filled: false,
    problem: "Pick the one you mean",
    options: ["Federal University of Bahia", "Federal University of Pernambuco"],
  });
  expect(shown(state)).toMatchObject({
    Location: "Recife, State of Pernambuco, Brazil",
    "Time zone": "UTC-03:00 Recife",
  });
  state = await approve({ School: "Federal University of Pernambuco" });
  expect(state.phase).toBe("next");
  expect(state.fields.map((field) => [field.label, field.filled, field.problem])).toEqual(
    state.fields.map((field) => [field.label, true, null]),
  );
  await press("Submit");
  expect(received).toEqual([
    {
      town: "Recife, State of Pernambuco, Brazil",
      school: "Federal University of Pernambuco",
      zone: "UTC-03:00 Recife",
      level: "Senior",
      lang: "Go",
    },
  ]);
}, 90_000);

test("says so when a list has nothing like the answer", async () => {
  await open("/lists");
  const state = await approve({ School: "Oxford" });
  expect(item(state, "School")).toMatchObject({
    filled: false,
    problem: "Not in its list. Pick it in the window",
  });
}, 60_000);

/** Waits until auto apply has stopped by itself. */
const stopped = async () => {
  const until = Date.now() + 40_000;
  while (filler.state?.auto || filler.state?.phase === "working") {
    if (Date.now() > until) throw new Error(`Still ${filler.state.doing}`);
    await Bun.sleep(50);
  }
  return filler.state as FillSession;
};
const byItself = async (path: string, invent = false) => {
  await store.saveSettings({ ...(await store.settings()), fill: { auto: true, invent } });
  await filler.start({ url: `${server.url.origin}${path}`, jobId: null });
  return stopped();
};
const BUG = "A retry sent the same payment twice, so I gave each request a key of its own.";

test("applies by itself, from the posting to the confirmation", async () => {
  work = [{ id: "pr-1", kind: "pr", repo: "ana/ledger", title: "Stop double payments", detail: "Idempotency keys", at: 1, url: null, takeaway: null, usedBy: null } as unknown as ActivityItem]; // prettier-ignore
  found = [{ ...(work[0] as ActivityItem), id: "commit:2", title: "Retry with backoff" }];
  answers = [{ number: 1, known: true, source: "pr-1", values: [BUG], why: "", invented: false }];
  const state = await byItself("/auto");
  expect(state).toMatchObject({
    applied: true,
    paused: null,
    error: null,
    pressed: ["Apply now", "Continue", "Submit application"],
  });
  expect(received).toEqual([{ email: "ana@example.com", bug: BUG }]);
  expect((await store.snapshot()).jobs).toMatchObject([{ source: "added", status: "applied" }]);
  // Claude had the work the posts are written from, and what a search for the question found.
  expect(asked.at(-1)?.prompt).toContain("Stop double payments");
  expect(asked.at(-1)?.prompt).toContain("Retry with backoff");
  expect(searched).toHaveLength(1);
  expect(searched[0]?.[2]).toEqual([expect.stringContaining("Tell us about a hard bug")]);
}, 60_000);

test("made-up answers are asked for only when you allow it, and wait for you to see them", async () => {
  answers = [{ number: 1, known: false, source: "", values: [BUG], why: "All of it", invented: true }]; // prettier-ignore
  let state = await byItself("/auto-2");
  expect(state.paused).toBe("Left to you: Tell us about a hard bug");
  expect(item(state, "Tell us about a hard bug").value).toBeNull();
  expect(asked[0]?.prompt).not.toContain("may be made up");
  await filler.close();

  state = await byItself("/auto-2", true);
  expect(asked.at(-1)?.prompt).toContain("may be made up");
  expect(item(state, "Tell us about a hard bug")).toMatchObject({ value: BUG, from: "invented" });
  expect(state.paused).toContain("Claude made these up");
  expect(received).toEqual([]);
  // Approved as you saw it, it goes on by itself.
  await filler.setAuto(state.step, true);
  expect(await stopped()).toMatchObject({ applied: true, paused: null });
  expect(received).toEqual([{ email: "ana@example.com", bug: BUG }]);
}, 60_000);

test("one answer can be made up, and what must be true cannot", async () => {
  const state = await open("/");
  await press("Apply now");
  const key = (label: string) => item(filler.state ?? state, label).key;
  const { step } = await ready();
  answers = [{ number: 1, known: false, source: "", values: ["The project ended."], why: "A guess", invented: true }]; // prettier-ignore
  expect(
    await filler.redraft(step, key("Why did you leave your last job?"), "", "", true),
  ).toMatchObject({
    value: "The project ended.",
    invented: true,
  });
  for (const label of [
    "Do you need a visa?",
    "Years with Go",
    "Gender",
    "I agree to the privacy policy",
  ])
    await expect(filler.redraft(step, key(label), "", "", true)).rejects.toThrow("yours");
}, 60_000);

test("words you keep private stop it, and are named", async () => {
  await store.saveSettings({
    ...(await store.settings()),
    privacy: { ...DEFAULT_SETTINGS.privacy, blockedTerms: ["Bluebird"] },
  });
  answers = [{ number: 1, known: true, source: "work", values: ["I rebuilt Bluebird."], why: "", invented: false }]; // prettier-ignore
  const state = await byItself("/auto-2");
  expect(item(state, "Tell us about a hard bug").warning).toContain("“Bluebird”");
  expect(state.paused).toContain("Check what it gives away");
  expect(received).toEqual([]);
}, 60_000);

test("stops for what only you can do", async () => {
  for (const [path, why] of [
    ["/consent", "Left to you: I agree to the terms of use"],
    ["/framed", "password"],
    ["/code", "sent you a code"],
    ["/openings", "Open the one you mean"],
    ["/closed", "The page says: This job posting is closed."],
  ] as const) {
    const state = await byItself(path);
    expect([path, state.paused?.includes(why), state.applied]).toEqual([path, true, false]);
    await filler.close();
  }
  expect(received).toEqual([]);
}, 90_000);

test("never sends twice when the page says nothing", async () => {
  const state = await byItself("/silent");
  expect(state).toMatchObject({ applied: false, pressed: ["Submit"] });
  expect(state.paused).toContain("does not say whether it went out");
  await filler.setAuto(state.step, true);
  await stopped();
  expect(await browser.contexts().at(-1)?.pages()[0]?.title()).toBe("1");
  expect(statuses).toEqual([]);
}, 60_000);

test("stopping it leaves the next button to you", async () => {
  await store.saveSettings({ ...(await store.settings()), fill: { auto: true, invent: false } });
  await filler.start({ url: `${server.url.origin}/silent`, jobId: null });
  while (!filler.state?.doing.startsWith("Filling")) await Bun.sleep(10);
  await filler.setAuto(0, false);
  const state = await ready();
  await Bun.sleep(300);
  expect(state).toMatchObject({ auto: false, phase: "next", pressed: [] });
  expect(await browser.contexts().at(-1)?.pages()[0]?.title()).toBe("");
}, 60_000);

/** Answers by the words of the question, whatever number each has in the prompt. */
const replies = (known: Record<string, string[]>) => (prompt: string) =>
  [...(prompt.split("=== Questions")[1] ?? "").matchAll(/^(\d+)\. (.+)$/gm)].flatMap(
    ([, number, label]) =>
      known[label ?? ""]
        ? [{ number: Number(number), known: true, source: "CV", values: known[label ?? ""], why: "CV", invented: false }] // prettier-ignore
        : [],
  );
const pageState = () =>
  browser
    .contexts()
    .at(-1)
    ?.pages()[0]
    ?.evaluate(
      () =>
        (
          window as unknown as {
            state: { jobs: object[]; langs: object[]; skills: string[]; sites: object[]; files: string[] }; // prettier-ignore
          }
        ).state,
    );
const inSection = (state: FillSession, section: string, label: string) => {
  const found = state.fields.find((it) => it.section === section && it.label === label);
  if (!found) throw new Error(`No ${label} in ${section}`);
  return found;
};

test("sorts out a page of jobs that a website filled in badly", async () => {
  answers = replies({
    "[Work Experience 1] Job Title": ["Tech Lead"],
    "[Work Experience 1] Company": ["Acme"],
    "[Work Experience 1] I currently work here": ["yes"],
    "[Work Experience 1] From": ["2025-03"],
    "[Work Experience 1] Role Description": ["Led four engineers."],
    "[Work Experience 2] Keep this entry": ["keep"],
    "[Work Experience 2] Job Title": ["Backend Developer"],
    "[Work Experience 2] Company": ["Globex"],
    "[Work Experience 2] I currently work here": ["no"],
    "[Work Experience 2] From": ["2023-02"],
    "[Work Experience 2] To": ["2025-02"],
    "[Work Experience 3] Keep this entry": ["remove"],
    "[Work Experience] How many more to add": ["0"],
    "[Language 1] Overall": ["Intermediate"],
    "[Language 2] Overall": ["Fluent"],
    "[Skills] Type to Add Skills": ["Docker (Software)", "Python", "Go", "PostgreSQL", "Zig"],
    "[Websites] How many more to add": ["1"],
    "[Websites 1] URL": ["https://ana.example.dev"],
  });
  let state = await open("/experience");
  expect(state).toMatchObject({ phase: "answers", error: null });
  // What the website guessed is gone over, and says what it was.
  expect(asked.map((it) => it.prompt).join()).toContain("The page has: Ledger Project");
  expect(inSection(state, "Work Experience 1", "Company")).toMatchObject({
    value: "Acme",
    from: "cv",
    required: true,
    basis: "CV The page had “Ana Souza”.",
  });
  expect(inSection(state, "Work Experience 1", "To")).toMatchObject({
    type: "month",
    problem: null,
  });
  expect(inSection(state, "Work Experience 2", "From").value).toBe("2023-02");
  // A place in a job is not where you live.
  expect(inSection(state, "Work Experience 1", "Location").value).toBeNull();
  expect(inSection(state, "Language 2", "Overall").options).toEqual([
    "Beginner",
    "Intermediate",
    "Fluent",
  ]);
  expect(state.fields.find((it) => it.type === "file")).toMatchObject({
    label: "Resume/CV",
    value: "cv-1",
    required: true,
  });
  expect(state.buttons.map((it) => it.label)).not.toContain("Delete");
  // Nothing is touched before you approve it.
  expect((await pageState())?.jobs).toHaveLength(3);

  await filler.fill(state.step, {});
  state = await ready();
  // The job you left, once it is no longer the current one, asks when it ended.
  const problems = () => state.fields.filter((it) => it.problem).map((it) => [it.section, it.label, it.problem]); // prettier-ignore
  expect([state.phase, state.error, problems()]).toEqual(["answers", null, []]);
  expect(inSection(state, "Work Experience 2", "To").value).toBe("2025-02");
  expect(inSection(state, "Websites 1", "URL").value).toBe("https://ana.example.dev");
  await filler.fill(state.step, {});
  state = await ready();
  expect([state.phase, state.error, problems()]).toEqual(["next", null, []]);
  expect(await pageState()).toMatchObject({
    jobs: [
      { title: "Tech Lead", company: "Acme", here: true, from: "2025-03", about: "Led four engineers." }, // prettier-ignore
      {
        title: "Backend Developer",
        company: "Globex",
        here: false,
        from: "2023-02",
        to: "2025-02",
      },
    ],
    langs: [
      { name: "English", level: "Intermediate" },
      { name: "Portuguese", level: "Fluent" },
    ],
    skills: [
      "Docker (Software) (Suggested)",
      "Python (Programming Language)",
      "Go (Programming Language)",
      "PostgreSQL",
    ],
    sites: [{ url: "https://ana.example.dev" }],
    // Attached once, also when filled in twice.
    files: ["ana.pdf"],
  });
  expect(inSection(state, "Skills", "Type to Add Skills").note).toBe("Not in the page's list: Zig");
  expect(state.buttons[0]).toMatchObject({ label: "Save and Continue", kind: "next" });
  // One job's answers are not kept for another form.
  expect((await store.settings()).strider.answers).toHaveLength(2);
}, 90_000);

test("an entry you want to keep stays, and yours goes", async () => {
  let state = await open("/experience");
  expect(inSection(state, "Work Experience 2", "Keep this entry").value).toBe("keep");
  const values = {
    [inSection(state, "Work Experience 2", "Keep this entry").key]: "remove",
    [inSection(state, "Work Experience 3", "Job Title").key]: "Tech Lead",
  };
  await filler.fill(state.step, values);
  state = await ready();
  expect((await pageState())?.jobs).toMatchObject([
    { title: "Senior Engineer" },
    { title: "Tech Lead", company: "Acme", from: "2025-03" },
  ]);
  expect(inSection(state, "Work Experience 2", "Job Title")).toMatchObject({
    value: "Tech Lead",
    filled: true,
  });
}, 60_000);

test("giving up takes the job off your list", async () => {
  const job = { id: "remotive:2", source: "remotive", title: "Go Engineer", company: "Acme", status: "new", url: "x", foundAt: 1, emails: [], flags: [] } as unknown as Job; // prettier-ignore
  await store.saveJob(job, "A posting");
  await open("/picky", job.id);
  await browser.contexts().at(-1)?.close();
  await filler.giveUp();
  expect(statuses).toEqual([[job.id, "dismissed"]]);
  expect(filler.state).toBeNull();
  // One opened from an address is no job of yours yet.
  await open("/picky");
  await expect(filler.giveUp()).rejects.toThrow("no job");
}, 60_000);

test("by itself, it sorts the jobs out once and goes on", async () => {
  answers = replies({
    "[Work Experience 1] I currently work here": ["yes"],
    "[Work Experience 1] From": ["2025-03"],
    "[Work Experience 2] Keep this entry": ["remove"],
    "[Work Experience 3] Keep this entry": ["remove"],
    "[Language 1] Overall": ["Fluent"],
    "[Language 2] Keep this entry": ["remove"],
    "[Websites] How many more to add": ["1"],
    "[Websites 1] URL": ["https://ana.example.dev"],
  });
  const state = await byItself("/experience");
  expect(state).toMatchObject({ error: null, pressed: ["Save and Continue"], closed: false });
  expect(await pageState()).toMatchObject({
    jobs: [{ title: "Senior Engineer", from: "2025-03" }],
    langs: [{ name: "English", level: "Fluent" }],
    skills: ["Business (Suggested)", "Docker (Software) (Suggested)"],
    sites: [{ url: "https://ana.example.dev" }],
    files: ["ana.pdf"],
  });
}, 60_000);

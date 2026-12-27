<img src="assets/icon.svg" width="64" height="64" alt="">

# Herald

A personal assistant for your LinkedIn presence and job search. It runs on your own computer, with your own accounts, and nothing goes out until you approve it, unless you turn on auto apply for application forms.

- **Posts, every 3 days.** Herald reads your commits, pull requests and the lessons from your T3 Code agent conversations, picks something you learned, something you built, or an AI and computing topic worth knowing about, and drafts a post with an image card (signed with your photo) and hashtags. Eight styles take turns (Signal, Terminal, Essay, Poster, Blueprint, Chalkboard, Numbers, Dialogue), all dark; each has its own typeface, its own way of writing and its own kind of picture, and any draft can be rewritten in another one. Project names, people, companies, links and numbers are kept out, and a privacy check flags anything that slips through. You edit (every change saves itself, and the editor says when it has), approve, and it publishes, now or at the next good slot.
- **Comments, every 6 days.** One on a post and one on an article, each with its own page, clock and settings. Herald reads your LinkedIn feed, searches your topics and opens the pages you follow, all in its own Firefox (or only the public pages, when that is signed out), keeps what is recent, in your topics and already being discussed (5 comments or more by default; never job posts or hiring threads), reads those comments, and drafts one that adds to them. You approve, and it posts. The other good conversations a search finds stay in **Saved**, where you can answer one whenever you like without another search, until they are too old to join.
- **Jobs, every day.** It reads hiring posts in your LinkedIn feed and in post searches (“vaga backend senior remoto”), the openings people announce that LinkedIn Jobs never lists. It scans LinkedIn Jobs with Boolean searches such as `senior AND (ai OR llm) NOT junior`, newest first, plus HN “Who is hiring”, Y Combinator’s startups, Remotive, Remote OK, Himalayas, Arbeitnow, Jobicy, We Work Remotely, Working Nomads and Get on Board. A step of its own reads the networks that compete with Turing: micro1, Mercor, Arc.dev, Alignerr and Braintrust. Two more steps look for startups hiring their first engineers and for small companies, and those are read first. Signed in to Y Combinator, a scan also reads its whole job directory, every open engineering job of every YC company, instead of a couple dozen companies a day. Only postings from the last 3 weeks count (you can change that). Everything is read at the same time and scored as it arrives, so a scan takes two to three minutes. Openings you cannot take from where you live, or that are another line of work, are dropped by rules before Claude reads anything. It scores up to 150 openings from job boards, 80 from the talent networks, 90 from LinkedIn Jobs, 60 from the YC directory and 75 hiring posts a scan against your profile; the rest wait for the next scan. At the end it writes to the best ones that have someone to write to: an email when there is an address, a LinkedIn message and a connection note when a person posted it. When a hiring post only links to a page, Herald reads that page for the address first. Each is built from what that posting asks for and the lines of your CV that answer it, signed with your email, phone and links, with the right CV attached. What the posting asks for and Herald does not know is listed for you. A scan cut short by a restart goes on where it stopped when Herald starts again, within a day. You approve, and emails go out from your Gmail. LinkedIn messages you send yourself: one button copies the text and opens the person. Openings are tagged **Founding role**, **Equity** (with the share when the posting gives it), **Startup** and **Small company** (up to 50 people). Each opening shows its company, and the list filters by company, by those tags, by the site an opening is posted on and by how you apply (email, message, or on a website), and sorts by score, date or company. **Email** means that and nothing else: the posting asks for applications at an address and has no form. An address for accommodation requests, fraud reports or questions does not count. The filters, the search and the job you had open stay as they were when you go to another tab or page. Jobs found before there were tags get them from their words when Herald starts; **Tag with Claude** in Jobs → Settings reads them properly.
- **After you apply, every 2 hours.** Herald looks in your Gmail for mail from the companies you applied to, and Claude says what each one means: received, interview, test, offer, rejected or closed. The application shows it, and **Ongoing** in Jobs lists every application that got an answer, the latest first, with what they last said and a filter for each status. A job you applied to elsewhere is marked as applied when its confirmation arrives. You can also set a **reminder** on any job, for a time or for when someone accepts your connection request, and get an email then. For that, Herald opens your own list of connections every two hours while someone is awaited, and nobody’s profile. The People list uses the same page to see who accepted, at most once a day, and only while someone you looked up has not.
- **Strider invitations, every 4 hours.** If you are on [Strider](https://www.onstrider.com), Herald looks for new invitations, puts them in Jobs with a score and the deadline, and fills in the form from your CV, showing the reason for each answer. What the CV does not say (on-call, US hours, years with a tool it never names) is left to you, and your own answers are kept for the next form that asks. You get an email with the deadline, and one more when it is close. You approve, and Herald sends exactly what you saw; it never sends a form with a required question open.
- **Application forms on any website, one approved step at a time.** Press **Fill in the form** on a job, or paste an address in **Jobs → Fill a form**. The address can be a post on LinkedIn: Claude reads it, and what its author added in the comments, and Herald writes the email it asks for, opens the form it links to, or takes you to the job to write the message. Herald opens the page in a Firefox window of its own, reads the form and answers it from your profile, your CV and what you answered before, with the reason for each answer. Boxes that want something typed and then one of their own options picked are looked up on the page, and when several options fit you choose among them. Long forms that ask for each job, school and language, such as Workday’s, are shown entry by entry. What the website filled in by reading your CV is checked against it: Claude corrects it, suggests which entries to remove and how many to add, and Herald does that when you approve. Month and year boxes and lists of skills are filled in too. Written answers also draw on your work. Claude says what to look for, and Herald searches every branch of the repositories in Settings, your pull requests and commits anywhere on GitHub, and the lessons from your agent conversations, however old. The recent work your posts are written from is given too. **Redraft** writes an answer again, and you can say what to change or what to mention. You check them, it types them in and shows you what the page then holds, and **Next** and **Submit** are pressed only when you press them in Herald. Race, health, consent, identity numbers, passwords and captchas are left to you. For a job on LinkedIn that applies on the company's site, Herald reads that address off the posting while signed in as you, and for a hiring post it follows the link the post gives. When the page takes applications by email instead of a form, no window opens: Herald writes the email, with your CV attached, for you to check and send. When it takes both, one button switches to the email. When you close the form or its window, Herald asks how it went: you applied, you gave up on the job, or you will decide later. A job you gave up on, or marked **Not for me**, leaves the list: **Undo** brings it back, and later the search (Ctrl K) still finds it. LinkedIn's own Easy Apply is left out on purpose: automating it can get an account restricted.
- **Auto apply, if you turn it on.** Herald then goes through the whole form by itself, removing and adding entries where Claude suggests it, sends it once, and marks the job as applied when the page confirms it. It stops and says why at anything that is yours: a required question it cannot answer, consent, a password, a code sent to you, a captcha, a word on your private list, or two buttons it could mean. It never presses a button that sends twice. Off by default.
- **Made-up answers, if you allow them.** **Make it up** on one question, or **Let Claude make answers up** for the whole form, writes a likely scenario from your CV and your work where nothing you gave answers it. Each one is marked as made up, and auto apply waits until you have looked at it. Work authorization, criminal records, degrees, certificates, employers and years of experience are never made up.
- **People, every day.** The Inbox has a list for about ten minutes on LinkedIn: 5 people to look up, starting with whoever posted the jobs that fit you best, each with a connection note; 3 posts on your topics worth a reaction; and a message for one or two people who accepted your request lately. Once a week it adds a group to look for and someone to ask for an endorsement. Nobody comes twice. **Every click on LinkedIn is yours**: Herald copies the text and opens the page, and never searches for people, opens their profiles, reacts, connects or writes by itself. You tick what you did or skip it, and what you did not get to stays for a week (a post, for a day).
- **Gmail and Drive.** Draft alerts and applications go out from your Gmail. Published posts and their images are archived in a Herald folder in your Drive, and Drive turns Word CVs into PDFs.

The Inbox shows how you are keeping up with posting and commenting, which is what LinkedIn's Social Selling Index rewards, and **estimates your SSI score**, which LinkedIn has shown only to Sales Navigator accounts since September 2026.

- LinkedIn [says what feeds each of the four parts](https://www.linkedin.com/help/sales-navigator/answer/a105145), but never published the weights. Herald's weights are its own, set to agree with the few real scores people have published. So it is an estimate, shown with the range it probably falls in, and it can be off by more.
- **Read my LinkedIn** opens your own profile, connections, sent invitations and activity in Herald's Firefox, and nobody else's profile. After the first time it repeats every week.
- **Improve it** asks for what Herald cannot read, such as how many people you search for in a week. A real score you once saw helps most: Herald starts from it, and trusts it less as it gets older.
- **What you tick in the People list** counts too: searches, profiles, messages, days active, groups, and the reactions since the last reading. Where you typed an answer in Improve it, Herald takes the higher of the two and never adds them. Connection requests are left to the weekly reading, so nothing counts twice.

Every scan and draft shows a progress bar with what it is doing.

## Run it

```sh
bun install
bun run browsers     # Playwright's Firefox, once: image cards and comments
bun run build
bun run start        # http://localhost:4620
```

The first time, choose a master password. Herald then fills in your settings: name, headline and About from `~/.t3/projects/job`, your CVs, your git identity, your repositories and your GitHub login, and your email, phone and links from your CV. Check them in **Settings**. How often each thing runs, and what it looks for, is set in the **Settings** tab of its own page.

For development, `bun run dev` serves the app with hot reload at http://localhost:4630.

## Connect your accounts

Everything below is also explained in **Settings → Connections**, with the redirect URLs ready to copy.

**Claude** drafts everything. With Claude Code installed and signed in, Herald uses it and nothing else is needed. To use the API instead: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`, and set `HERALD_LLM=api`.

**LinkedIn** (to publish posts):

1. Create an app at https://www.linkedin.com/developers/apps/new. It needs a company page; any page you admin works.
2. Under **Products**, add “Sign In with LinkedIn using OpenID Connect” and “Share on LinkedIn”.
3. Under **Auth**, add the redirect URL `http://localhost:4620/oauth/linkedin/callback`.
4. Copy `.env.example` to `.env` and fill in `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`. Restart Herald and press **Connect**.

LinkedIn sign-ins last 60 days. Herald reminds you a week before and shows the date in Settings.

**Google** (Gmail and Drive):

1. Create a project at https://console.cloud.google.com and enable the **Gmail API** and the **Google Drive API**.
2. Set up the OAuth consent screen as **External** and add yourself as a test user. Then **publish** it: in testing mode Google signs you out every 7 days. Since only you use it, it does not need verification; you will see an “unverified app” screen once.
3. Create an OAuth client of type **Web application** with the redirect URI `http://localhost:4620/oauth/google/callback`.
4. Fill in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`. Restart and press **Connect**.

Herald asks for `gmail.send`, `gmail.readonly` (to find replies to your applications) and `drive.file` (it sees only files it created). You can leave the reading one out on Google’s page, and everything else still works. If you connected Google before Herald could read mail, press **Reconnect** in Settings. Reading is allowed for the whole mailbox, because Google has nothing narrower, but Herald only searches for the companies and addresses you applied to, for emails that confirm an application, and for LinkedIn’s “accepted your invitation” while you wait for one. The ones that match an application go to Claude, which reads the first part of each; Herald keeps the sender, the subject and a one-line summary. It never changes anything in your mailbox. Turn it off in **Jobs → Settings**.

**LinkedIn in Herald's Firefox** (to find conversations, comment and scan for jobs): hiring posts show only to members, and LinkedIn Jobs answers a signed-in browser without the limit it puts on visitors, so the job scan reads both from here. The comment search reads your feed, topic searches and company pages the same way; articles, newsletters and discussions it opens as a visitor, without your session. Signed out, both still work, slower and without the feed. LinkedIn also lets only approved partner apps comment through its API, so Herald posts approved comments from its own Firefox profile. It uses Playwright's build of Firefox (install it once with `bun run browsers`), because Playwright cannot drive the Firefox you browse with. Your everyday Firefox is still the easy way in: if it is signed in to LinkedIn, **Use my Firefox sign-in** in Settings copies that session over. Otherwise press **Sign in** and log in once in the window that opens, or paste the `li_at` cookie from any signed-in browser. Automating the LinkedIn website is against LinkedIn's user agreement, and LinkedIn can restrict an account for it. Herald keeps it to one or two comments a week, each approved by you, and to scans and searches that only read, at a steady pace; the job scan stops after the minutes you set in **Jobs → Settings**. To keep your account out of all reading, sign Herald's Firefox out. If you would rather not, use **I'll post it myself** on each comment: it copies the text and opens the post.

**T3 Code** (agent conversations): Herald reads T3 Code's database on this computer read-only (`~/.t3/userdata/statev2.sqlite`, or `T3_STATE_DB`), and Claude keeps one takeaway per conversation that taught something, without names or code. Routine threads are marked and skipped. Turn it off in **Posts → Settings**.

**Strider in Herald's Firefox** (optional, for invitations): press **Sign in** in Settings and log in once in the window that opens, or **Use my Firefox sign-in** if your everyday Firefox is signed in to Strider; that is the way around Google refusing to sign in from a window a program controls. It needs a screen, so it works on your own computer, not on a server. Strider has no public API: Herald uses the one its website uses, from inside its page, so a change on their side can stop it, and it then says so instead of guessing. Before sending, it reads the invitation again. If the questions changed, the invitation closed or was already answered, or Strider saved something other than your answers, nothing is submitted and it comes back to you with the reason. “Not for me” hides an invitation in Herald and does not decline it on Strider. Strider's `robots.txt` asks automated visitors to stay out; Herald only opens your own invitations, a few times a day, but Strider could object. How often it looks and the answers it keeps are in **Jobs → Settings**, where the Strider switch turns it off.

**Y Combinator in Herald's Firefox** (optional, for the whole YC job directory): press **Sign in** in Settings and log in once in the window that opens, with your [Work at a Startup](https://www.workatastartup.com) account. If Google refuses that window, use your YC username and password. It needs a screen, so it works on your own computer, not on a server. Each job scan then opens the directory once and asks for what its page asks for: the open engineering jobs, filtered by your **Remote only** setting, by whether they need a US visa when you live elsewhere, and to teams of up to 50 when only the small company step is on; then the companies behind the ones that are new. Jobs you applied to there are left out, and so are the ones not updated within the weeks you set. Herald only reads: applying and writing to founders stays with you, on their site. YC's session ends with the browser, so Herald keeps its cookies in its own Firefox profile for a month after each use. There is no public API, so a change on their side can stop it; the scan then says so and goes on with YC's public pages, which it reads signed out too. The **YC startups** switch in **Jobs → Settings** turns both off.

## Docker and Dokploy

The `Dockerfile` builds an image that runs as an unprivileged user, listens on port 4620 and keeps everything in `/data`: the database, the encryption key, images, CVs and the Firefox profile. It includes Playwright's Firefox for image cards and comments, and Claude Code (build with `--build-arg CLAUDE_CODE=0` to leave it out). `GET /api/health` answers the healthcheck.

In Dokploy:

1. **Create Application**, source **GitHub** (this repository once it is pushed, and its branch), **Build Type: Dockerfile**, path `Dockerfile`.
2. **Environment**:
   - `PUBLIC_ORIGIN=https://your-domain`.
   - Claude: `CLAUDE_CODE_OAUTH_TOKEN` to draft with your Claude subscription (run `claude setup-token` on your computer to get one), or `ANTHROPIC_API_KEY` with `HERALD_LLM=api`.
   - `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. In both developer consoles, add the redirect URLs on your domain: `https://your-domain/oauth/linkedin/callback` and `https://your-domain/oauth/google/callback`.
   - Optional: `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`; `HERALD_SECRET` to keep the encryption key out of the volume.
3. **Advanced → Volumes**: a named volume (type *Volume*, not *Bind*) mounted at `/data`, so the database survives deploys.
4. **Domains**: your domain, **Container Port 4620**, HTTPS on with Let's Encrypt.
5. **Deploy**. The **Logs** show a 6-digit setup code: open the domain, choose the master password and type the code.

A server cannot see your repositories, your T3 Code conversations or your Firefox. Send them from your computer: **Settings → Connections → Sync from your computer** shows a token and the command. In a copy of this repository on your computer (`bun install` once):

```sh
HERALD_URL=https://your-domain HERALD_SYNC_TOKEN=<token> bun run sync --watch
```

It reads your commits and pull requests, T3 Code threads and Firefox's LinkedIn sign-in, sends them, and repeats every 6 hours with `--watch`. Add `--days 30` to send further back, or `--no-linkedin` to keep the sign-in on your computer. Your photo does not travel: add it in **Settings → You**.

LinkedIn may ask you to sign in again when your session suddenly comes from a data center, and it limits fast readers of its job search harder from server addresses. If comments stop working, run the sync again or paste a fresh `li_at`.

## Privacy

Every draft is written under rules that forbid personal data and project internals: no repository, company, customer or codenames, no links to private systems, no confidential numbers. Then a scanner looks for emails, phone numbers, CPF/CNPJ, keys and tokens, internal hosts and private links, and the words on your private list. Herald seeds that list with your repository and organization names; add your employers, clients and products in **Settings → Privacy**. A draft that trips the scanner is rewritten once and then shown with the findings.

The People list sends Claude the names and headlines of the people on it, the posting or post they wrote, and your CV. The list and what you ticked stay in `data/`.

Strider forms go to Claude with your CV and the answers you kept, and to Strider only once you approve them.

Other application forms go to Claude as the text of the page and its questions, with your CV and the answers you kept. For written answers, the titles and descriptions of your recent commits and pull requests and the lessons from agent conversations go along too, and an answer that uses a word from your private list is flagged before it can be sent. Questions on race, health, consent or identity numbers, and what you answered to them, never do. Your short answers are kept for the next form, except identity numbers and consent. The window has its own profile in `data/forms`, apart from your LinkedIn sign-in. Some websites upload a CV as soon as it is attached, before anything is submitted.

Your work history, tokens and drafts stay in `data/`. OAuth tokens are encrypted with a key in `data/secret.key` (or `HERALD_SECRET`).

## Data

SQLite in `data/herald.db` by default. To use Turso instead, set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.

Forgot the master password? Stop Herald and run `bun run reset-password`. Your data stays.

## Checks

```sh
bun run check        # format, lint, types, tests
bun run styles       # redraw the sample cards in assets/styles after changing a style
```

To try a build next to a running Herald, give it its own data, build and port:

```sh
bunx vite build --outDir /tmp/herald-dist
HERALD_DATA_DIR=/tmp/herald-data HERALD_DIST=/tmp/herald-dist PORT=4621 bun src/server/main.ts
```

import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  ImageUp,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "@core/types.ts";
import { act, api, report, useSnapshot } from "../lib/data.ts";
import { combined, useNow } from "../lib/hooks.ts";
import { href, Link } from "../lib/router.tsx";
import { Avatar, Dot, when } from "../ui/bits.tsx";
import { hour, Section, Toggle, useSettings } from "../ui/config.tsx";
import { photoUrl } from "../ui/feed.tsx";
import {
  Button,
  cx,
  Field,
  Input,
  Page,
  Segmented,
  Select,
  Slider,
  TagInput,
  Textarea,
} from "../ui/kit.tsx";

const SECTIONS = [
  ["connections", "Connections"],
  ["profile", "You"],
  ["schedule", "Timing"],
  ["privacy", "Privacy"],
  ["security", "Security"],
] as const;

/** What several pages share. Each page keeps its own options in its Settings tab. */
export function Settings() {
  const snapshot = useSnapshot();
  const profile = useSettings("profile");
  const cadence = useSettings("cadence");
  const publish = useSettings("publish");
  const privacy = useSettings("privacy");
  const { contact } = profile.value;
  const setContact = (change: Partial<typeof contact>) =>
    profile.patch({ contact: { ...contact, ...change } });

  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 30);
  }, []);

  return (
    <Page
      title="Settings"
      lead="Your accounts, how you sound, and what must stay private. Options for posts, comments and jobs are on their own pages."
    >
      <div className="grid gap-8 lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Sections" className="max-lg:hidden">
          <ul className="sticky top-6 space-y-0.5 text-13">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="block rounded-md px-2.5 py-1.5 text-soft hover:bg-sunken hover:text-ink"
                >
                  {label}
                </a>
              </li>
            ))}
            <li className="mt-3 border-t pt-3">
              {(
                [
                  ["/posts", "Posts"],
                  ["/comments/posts", "Post comments"],
                  ["/comments/articles", "Article comments"],
                  ["/jobs", "Jobs"],
                ] as const
              ).map(([path, label]) => (
                <Link
                  key={path}
                  to={href(path, { tab: "settings" })}
                  className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-soft hover:bg-sunken hover:text-ink"
                >
                  {label} <ArrowRight className="size-3.5 text-faint" />
                </Link>
              ))}
            </li>
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
          <Connections snapshot={snapshot} />

          <Section
            id="profile"
            title="You"
            note="Used to write in your voice, match jobs and write application emails."
            state={profile.state}
          >
            <Photo snapshot={snapshot} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                {(id) => (
                  <Input
                    id={id}
                    value={profile.value.name}
                    onChange={(e) => profile.patch({ name: e.target.value })}
                  />
                )}
              </Field>
              <Field label="Headline">
                {(id) => (
                  <Input
                    id={id}
                    value={profile.value.headline}
                    onChange={(e) => profile.patch({ headline: e.target.value })}
                  />
                )}
              </Field>
            </div>
            <div className="mt-4 space-y-4">
              <Field label="About you" hint="Experience, stack, what you want next.">
                {(id) => (
                  <Textarea
                    id={id}
                    rows={6}
                    value={profile.value.about}
                    onChange={(e) => profile.patch({ about: e.target.value })}
                  />
                )}
              </Field>
              <Field
                label="How you write"
                hint="Tone, words you use and avoid, how long. Every draft follows this."
              >
                {(id) => (
                  <Textarea
                    id={id}
                    rows={4}
                    value={profile.value.voice}
                    onChange={(e) => profile.patch({ voice: e.target.value })}
                  />
                )}
              </Field>
            </div>
            <div className="mt-6 border-t pt-5">
              <h3 className="font-medium">For application emails</h3>
              <p className="mt-0.5 mb-4 max-w-[68ch] text-13 text-soft">
                Claude gets these with your CV, to answer what a posting asks for. They never go
                into posts or comments.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Email">
                  {(id) => (
                    <Input
                      id={id}
                      type="email"
                      value={contact.email}
                      onChange={(e) => setContact({ email: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Phone">
                  {(id) => (
                    <Input
                      id={id}
                      type="tel"
                      value={contact.phone}
                      onChange={(e) => setContact({ phone: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Where you are">
                  {(id) => (
                    <Input
                      id={id}
                      value={contact.location}
                      onChange={(e) => setContact({ location: e.target.value })}
                      placeholder="City, country, time zone"
                    />
                  )}
                </Field>
                <Field label="Links">
                  {(id) => (
                    <TagInput
                      id={id}
                      value={contact.links}
                      onChange={(links) => setContact({ links })}
                      placeholder="LinkedIn, GitHub, portfolio"
                    />
                  )}
                </Field>
              </div>
              <div className="mt-4">
                <Field label="Signature" hint="Ends every application email, as written here.">
                  {(id) => (
                    <Textarea
                      id={id}
                      rows={4}
                      value={profile.value.signature}
                      onChange={(e) => profile.patch({ signature: e.target.value })}
                    />
                  )}
                </Field>
              </div>
            </div>
          </Section>

          <Section
            id="schedule"
            title="Timing"
            note="Drafts are prepared early so they wait for you. Nothing goes out until you approve it."
            state={combined(cadence.state, publish.state)}
          >
            <div className="grid gap-6 sm:grid-cols-2">
              <Slider
                label="Prepare drafts at"
                value={cadence.value.draftHour}
                min={0}
                max={23}
                step={1}
                format={hour}
                onChange={(draftHour) => cadence.patch({ draftHour })}
              />
              <Slider
                label="Good time to publish"
                value={publish.value.slotHour}
                min={6}
                max={22}
                step={1}
                format={hour}
                onChange={(slotHour) => publish.patch({ slotHour })}
              />
            </div>
            <div className="mt-6 border-t pt-5">
              <div className="mb-2 text-13 font-medium">After you approve</div>
              <Segmented
                label="After you approve"
                value={publish.value.mode}
                onChange={(mode) => publish.patch({ mode })}
                options={[
                  { value: "slot", label: "Wait for the good time" },
                  { value: "now", label: "Publish right away" },
                ]}
              />
              <p className="mt-1.5 mb-5 text-13 text-faint">You can still choose each time.</p>
              <Toggle
                label="Only on weekdays"
                checked={publish.value.weekdaysOnly}
                onChange={(weekdaysOnly) => publish.patch({ weekdaysOnly })}
              />
            </div>
          </Section>

          <Section
            id="privacy"
            title="Privacy"
            note="Posts and comments are checked for emails, phone numbers, documents, keys, internal links and these words before you see them. One that trips the check is rewritten once, then flagged."
            state={privacy.state}
          >
            <Field
              label="Never mention"
              hint="Company, client, product and project names, people, internal codenames. Case does not matter."
            >
              {(id) => (
                <TagInput
                  id={id}
                  value={privacy.value.blockedTerms}
                  onChange={(blockedTerms) => privacy.patch({ blockedTerms })}
                  placeholder="e.g. a client name"
                />
              )}
            </Field>
          </Section>

          <Security />
        </div>
      </div>
    </Page>
  );
}

function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="group inline-flex max-w-full items-center gap-1.5 rounded-md bg-sunken px-2 py-1 font-mono text-[12px] hover:bg-line"
    >
      <span className="truncate">{text}</span>
      {done ? (
        <Check className="size-3 shrink-0 text-good" />
      ) : (
        <Copy className="size-3 shrink-0 text-faint group-hover:text-ink" />
      )}
    </button>
  );
}

function Account({
  name,
  state,
  detail,
  actions,
  children,
}: {
  name: string;
  state: "good" | "warn" | "quiet";
  detail: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Dot tone={state} />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{name}</div>
          <div className="text-13 text-soft">{detail}</div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children && <div className="mt-3 ml-6">{children}</div>}
    </div>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="list-decimal space-y-1.5 rounded-xl bg-sunken py-3 pr-4 pl-8 text-13 text-soft marker:text-faint">
      {children}
    </ol>
  );
}

function Connections({ snapshot }: { snapshot: Snapshot }) {
  const model = useSettings("llm");
  const visible = useSettings("browserVisible");
  const notify = useSettings("notifyByEmail");
  const { linkedin, google, browser, strider, yc, llm } = snapshot.connections;
  const origin = location.origin;
  const now = useNow();
  const days = linkedin.expiresAt ? Math.round((linkedin.expiresAt - now) / 86_400_000) : null;
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reusing, setReusing] = useState(false);
  return (
    <Section
      id="connections"
      title="Connections"
      note="Everything runs with your own accounts. Keys stay encrypted in Herald's database."
      state={combined(model.state, visible.state, notify.state)}
    >
      <div className="divide-y">
        <Account
          name="Claude"
          state={llm.mode === "none" ? "warn" : "good"}
          detail={
            llm.mode === "none"
              ? "Not found. Install Claude Code and sign in, or set ANTHROPIC_API_KEY in .env, then restart Herald."
              : llm.detail
          }
        >
          <div className="grid max-w-xl gap-4 sm:grid-cols-2">
            <Field label="Model">
              {(id) => (
                <Select
                  id={id}
                  value={model.value.model}
                  onChange={(next) => model.patch({ model: next })}
                  options={[
                    { value: "claude-opus-5-6", label: "Claude Opus 5.6" },
                    { value: "claude-sonnet-5-6", label: "Claude Sonnet 5.6" },
                    { value: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
                    ...(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].includes(
                      model.value.model,
                    )
                      ? []
                      : [{ value: model.value.model, label: model.value.model }]),
                  ]}
                />
              )}
            </Field>
            <div>
              <div className="mb-1.5 text-13 font-medium">Effort</div>
              <Segmented
                label="Effort"
                className="flex w-full"
                value={model.value.effort}
                onChange={(effort) => model.patch({ effort })}
                options={[
                  { value: "low", label: "Low" },
                  { value: "medium", label: "Medium" },
                  { value: "high", label: "High" },
                ]}
              />
            </div>
          </div>
        </Account>

        <Account
          name="LinkedIn"
          state={linkedin.connected ? (days !== null && days < 7 ? "warn" : "good") : "quiet"}
          detail={
            linkedin.connected
              ? `Posting as ${linkedin.name ?? "you"}${days !== null ? `. LinkedIn asks you to sign in again ${days <= 0 ? "now" : `in ${days} days`}.` : ""}`
              : linkedin.configured
                ? "Not connected. Publishing posts needs it."
                : "Needs a LinkedIn app first. Takes five minutes, once."
          }
          actions={
            linkedin.configured && (
              <>
                {linkedin.connected && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void act("linkedin/disconnect", {}, "Disconnected")}
                  >
                    Disconnect
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={linkedin.connected ? "plain" : "primary"}
                  onClick={() => location.assign("/api/linkedin/connect")}
                >
                  {linkedin.connected ? "Reconnect" : "Connect"}
                </Button>
              </>
            )
          }
        >
          {!linkedin.configured && (
            <Steps>
              <li>
                Open{" "}
                <a
                  href="https://www.linkedin.com/developers/apps/new"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-ink hover:underline"
                >
                  LinkedIn Developers
                </a>{" "}
                and create an app. It needs a company page; any page you admin works.
              </li>
              <li>
                Under Products, add “Sign In with LinkedIn using OpenID Connect” and “Share on
                LinkedIn”.
              </li>
              <li>
                Under Auth, add this redirect URL:{" "}
                <CopyText text={`${origin}/oauth/linkedin/callback`} />
              </li>
              <li>
                Put the Client ID and secret in <code className="font-mono">.env</code> as{" "}
                <code className="font-mono">LINKEDIN_CLIENT_ID</code> and{" "}
                <code className="font-mono">LINKEDIN_CLIENT_SECRET</code>, then restart Herald.
              </li>
            </Steps>
          )}
        </Account>

        <Account
          name="LinkedIn in Herald's Firefox"
          state={browser.signedIn ? "good" : "quiet"}
          detail={
            browser.open
              ? "A Firefox window is open. Sign in there; Herald notices when you are done."
              : browser.signedIn
                ? `Signed in. Used to post comments${browser.checkedAt ? `, checked ${when(browser.checkedAt)}` : ""}.`
                : "LinkedIn lets only partner apps comment through its API, so comments go through a Firefox window Herald controls."
          }
          actions={
            <>
              {browser.signedIn && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void act("browser/signout", {}, "Signed out")}
                >
                  <LogOut /> Sign out
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={checking}
                onClick={async () => {
                  setChecking(true);
                  await act("browser/check", {});
                  setChecking(false);
                }}
              >
                <RefreshCw className={cx(checking && "animate-spin")} /> Check
              </Button>
              {!browser.signedIn && browser.firefoxSession && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await act("browser/firefox", {}, "Using your Firefox sign-in");
                    setBusy(false);
                  }}
                >
                  <Globe /> {busy ? "Checking…" : "Use my Firefox sign-in"}
                </Button>
              )}
              {!browser.signedIn && browser.canShow && (
                <Button
                  size="sm"
                  variant={browser.firefoxSession ? "plain" : "primary"}
                  disabled={browser.open || yc.open}
                  onClick={() => void act("browser/signin", {}, "A Firefox window opened")}
                >
                  <Globe /> Sign in
                </Button>
              )}
            </>
          }
        >
          <div className="max-w-xl space-y-3">
            {!browser.signedIn && <PasteSession />}
            {browser.canShow && (
              <Toggle
                label="Show the window while commenting"
                hint="Off: it works in the background."
                checked={visible.value}
                onChange={visible.set}
              />
            )}
            <p className="text-2xs text-faint">
              Automating the LinkedIn website is against its user agreement. Herald keeps it to one
              or two comments a week, each approved by you.
            </p>
          </div>
        </Account>

        <Account
          name="Strider in Herald's Firefox"
          state={strider.signedIn ? "good" : "quiet"}
          detail={
            strider.open
              ? "A Firefox window is open. Sign in there; Herald notices when you are done."
              : strider.signedIn
                ? `Signed in. Invitations are checked on their own${strider.checkedAt ? `, sign-in seen ${when(strider.checkedAt)}` : ""}.`
                : "Sign in once, and Herald finds your invitations and drafts the forms for you to approve."
          }
          actions={
            strider.signedIn ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void act("browser/signout", { site: "strider" }, "Signed out")}
              >
                <LogOut /> Sign out
              </Button>
            ) : (
              <>
                {strider.firefoxSession && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={reusing}
                    onClick={async () => {
                      setReusing(true);
                      await act(
                        "browser/firefox",
                        { site: "strider" },
                        "Using your Firefox sign-in",
                      );
                      setReusing(false);
                    }}
                  >
                    <Globe /> {reusing ? "Checking…" : "Use my Firefox sign-in"}
                  </Button>
                )}
                {browser.canShow && (
                  <Button
                    size="sm"
                    variant={strider.firefoxSession ? "plain" : "primary"}
                    disabled={strider.open || browser.open || yc.open}
                    onClick={() =>
                      void act("browser/signin", { site: "strider" }, "A Firefox window opened")
                    }
                  >
                    <Globe /> Sign in
                  </Button>
                )}
              </>
            )
          }
        >
          <div className="max-w-xl space-y-1.5 text-2xs text-faint">
            {!strider.signedIn && (
              <p>
                If Google refuses to sign you in from this window, sign in to Strider in your
                everyday Firefox and reuse that session here.
              </p>
            )}
            <p>
              Strider has no public way in for programs, and its site asks robots to stay out.
              Herald checks a few times a day and sends only what you approved, but Strider could
              still object to it.
            </p>
          </div>
        </Account>

        <Account
          name="Y Combinator in Herald's Firefox"
          state={yc.signedIn ? "good" : "quiet"}
          detail={
            yc.open
              ? "A Firefox window is open. Sign in there; Herald notices when you are done."
              : yc.signedIn
                ? `Signed in. Each job scan reads the whole Work at a Startup directory${yc.checkedAt ? `, sign-in seen ${when(yc.checkedAt)}` : ""}.`
                : "Sign in once with your Work at a Startup account, and each job scan reads every open engineering job there instead of a few companies a day."
          }
          actions={
            yc.signedIn ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void act("browser/signout", { site: "yc" }, "Signed out")}
              >
                <LogOut /> Sign out
              </Button>
            ) : (
              browser.canShow && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={yc.open || strider.open || browser.open}
                  onClick={() =>
                    void act("browser/signin", { site: "yc" }, "A Firefox window opened")
                  }
                >
                  <Globe /> Sign in
                </Button>
              )
            )
          }
        >
          <div className="max-w-xl space-y-1.5 text-2xs text-faint">
            {!yc.signedIn && (
              <p>
                If Google refuses to sign you in from this window, use your YC username and
                password. If YC emails you a link instead, copy it into this window.
              </p>
            )}
            <p>
              Herald only reads there. It never applies, saves a job or writes to a founder: you do
              that on Work at a Startup.
            </p>
          </div>
        </Account>

        <Sync />

        <Account
          name="Gmail and Google Drive"
          state={google.connected ? "good" : "quiet"}
          detail={
            google.connected
              ? `Sending as ${google.email ?? "you"}. Published posts and their images are kept in a Herald folder in your Drive.${google.canRead ? " Reads replies to your applications." : " Reconnect and allow reading to have replies update your applications."}`
              : google.configured
                ? "Not connected. Sending applications and draft alerts needs it."
                : "Needs a Google Cloud OAuth client first. Five minutes, once."
          }
          actions={
            google.configured && (
              <>
                {google.folderUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => window.open(google.folderUrl ?? "", "_blank", "noopener")}
                  >
                    <ExternalLink /> Drive folder
                  </Button>
                )}
                {google.connected && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void act("google/disconnect", {}, "Disconnected")}
                  >
                    Disconnect
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={google.connected ? "plain" : "primary"}
                  onClick={() => location.assign("/api/google/connect")}
                >
                  {google.connected ? "Reconnect" : "Connect"}
                </Button>
              </>
            )
          }
        >
          {!google.configured && (
            <Steps>
              <li>
                In{" "}
                <a
                  href="https://console.cloud.google.com/projectcreate"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-ink hover:underline"
                >
                  Google Cloud
                </a>
                , create a project and enable the Gmail API and the Google Drive API.
              </li>
              <li>
                Set up the OAuth consent screen as External, add yourself as a user, then publish it
                so sign-ins do not expire after 7 days.
              </li>
              <li>
                Create an OAuth client of type Web application with this redirect URI:{" "}
                <CopyText text={`${origin}/oauth/google/callback`} />
              </li>
              <li>
                Put the ID and secret in <code className="font-mono">.env</code> as{" "}
                <code className="font-mono">GOOGLE_CLIENT_ID</code> and{" "}
                <code className="font-mono">GOOGLE_CLIENT_SECRET</code>, then restart Herald.
              </li>
            </Steps>
          )}
          {google.connected && (
            <div className="max-w-xl">
              <Toggle
                label="Email me when a draft is ready"
                checked={notify.value}
                onChange={notify.set}
              />
            </div>
          )}
        </Account>
      </div>
    </Section>
  );
}

/** Your picture, at the bottom of every image Herald makes for a post. */
function Photo({ snapshot }: { snapshot: Snapshot }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const has = Boolean(snapshot.settings.profile.photo);
  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > 20 * 1024 * 1024) return report(new Error("Pick an image under 20 MB."));
    setBusy(true);
    await act("profile/photo", chosen, "Photo saved");
    setBusy(false);
  };
  return (
    <div className="mb-5 flex items-center gap-4">
      <Avatar name={snapshot.settings.profile.name || "You"} src={photoUrl(snapshot)} size={56} />
      <div className="min-w-0 flex-1">
        <div className="text-13 font-medium">Your photo</div>
        <div className="text-13 text-soft">
          {has
            ? "Shown with your name at the bottom of post images."
            : "Post images show your initials until you add one."}
        </div>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          void upload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {has && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void act("profile/photo/remove", {}, "Photo removed")}
        >
          Remove
        </Button>
      )}
      <Button size="sm" disabled={busy} onClick={() => file.current?.click()}>
        <ImageUp /> {busy ? "Saving…" : has ? "Change" : "Add photo"}
      </Button>
    </div>
  );
}

/** For a server with no screen: the session cookie from a browser where you are signed in. */
function PasteSession() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-13 text-soft hover:text-ink"
      >
        <KeyRound className="size-3.5" /> Paste a session from another browser
      </button>
    );
  return (
    <div className="space-y-2 rounded-xl bg-sunken p-3.5 text-13">
      <p className="text-soft">
        In a browser signed in to LinkedIn, open the developer tools, then Storage (Firefox) or
        Application (Chrome), Cookies, linkedin.com, and copy the value of{" "}
        <code className="font-mono">li_at</code>. Running{" "}
        <code className="font-mono">bun run sync</code> on your computer sends it for you.
      </p>
      <div className="flex gap-2">
        <Input
          type="password"
          aria-label="li_at value"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="AQEDAR…"
          className="font-mono text-[13px]"
        />
        <Button
          variant="primary"
          disabled={busy || value.trim().length < 20}
          onClick={async () => {
            setBusy(true);
            if (await act("browser/session", { liAt: value.trim() }, "Signed in to LinkedIn"))
              setValue("");
            setBusy(false);
          }}
        >
          {busy ? "Checking…" : "Use it"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Herald on a server cannot see your repositories, T3 Code or Firefox. A small script on your
 * computer reads them and sends what Herald needs.
 */
function Sync() {
  const { sync } = useSnapshot().connections;
  const [token, setToken] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const reveal = async (rotate = false) => {
    try {
      const result = await api<{ token: string }>(
        rotate ? "sync/rotate" : "sync/token",
        rotate ? {} : undefined,
      );
      setToken(result.token);
      setShow(true);
    } catch (error) {
      report(error);
    }
  };
  const command = `HERALD_URL=${location.origin} HERALD_SYNC_TOKEN=${token ?? "…"} bun run sync --watch`;
  return (
    <Account
      name="Sync from your computer"
      state={sync.lastAt ? "good" : "quiet"}
      detail={
        sync.lastAt
          ? `Last sync ${when(sync.lastAt)}${sync.detail ? `: ${sync.detail}` : "."}`
          : "When Herald runs on a server, this sends your commits, pull requests, T3 Code conversations and Firefox's LinkedIn sign-in from your computer."
      }
      actions={
        <Button size="sm" variant="ghost" onClick={() => (show ? setShow(false) : void reveal())}>
          <Laptop /> {show ? "Hide" : "Set up"}
        </Button>
      }
    >
      {show && token && (
        <div className="max-w-2xl space-y-2 text-13">
          <p className="text-soft">
            In a copy of Herald on your computer (<code className="font-mono">bun install</code>{" "}
            once), run this. <code className="font-mono">--watch</code> repeats every 6 hours; leave
            it out to send once.
          </p>
          <CopyText text={command} />
          <div className="flex items-center gap-3 text-2xs text-faint">
            <span>The token works like a password for sending work in. Keep it private.</span>
            <button
              type="button"
              onClick={() => void reveal(true)}
              className="shrink-0 text-soft hover:text-ink hover:underline"
            >
              New token
            </button>
          </div>
        </div>
      )}
    </Account>
  );
}

function Security() {
  const lock = useSettings("autoLockMinutes");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const change = async () => {
    if (await act("password", { current, next }, "Password changed")) {
      setCurrent("");
      setNext("");
    }
  };
  return (
    <Section id="security" title="Security" state={lock.state}>
      <Slider
        label="Lock after"
        value={lock.value}
        min={0}
        max={240}
        step={5}
        format={(v) => (v ? `${v} min idle` : "Never")}
        onChange={lock.set}
      />
      <div className="mt-6 border-t pt-5">
        <div className="mb-3 text-13 font-medium">Change the master password</div>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Input
            type="password"
            autoComplete="current-password"
            aria-label="Current password"
            placeholder="Current password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <Input
            type="password"
            autoComplete="new-password"
            aria-label="New password"
            placeholder="New password (8+ characters)"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <Button disabled={!current || next.length < 8} onClick={() => void change()}>
            Change
          </Button>
        </div>
        <p className="mt-2 text-13 text-faint">
          Forgot it? Stop Herald and run <code className="font-mono">bun run reset-password</code>.
          Your data stays.
        </p>
      </div>
    </Section>
  );
}

import { Command } from "cmdk";
import {
  BookOpen,
  Briefcase,
  ClipboardList,
  Ellipsis,
  FileText,
  Inbox as InboxIcon,
  Lock,
  Mail,
  MessageSquareText,
  Monitor,
  Moon,
  PenLine,
  Radar,
  Search,
  Settings as SettingsIcon,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Toaster } from "sonner";
import { hasNews } from "@core/openings.ts";
import type { Snapshot, TaskName } from "@core/types.ts";
import {
  act,
  enter,
  getTheme,
  lock,
  setTheme,
  useAppState,
  type Boot,
  type Theme,
} from "./lib/data.ts";
import { Link, navigate, ROUTES, useLocation, type RoutePath } from "./lib/router.tsx";
import { ArticleComments, PostComments } from "./pages/comments.tsx";
import { Inbox } from "./pages/inbox.tsx";
import { Jobs } from "./pages/jobs.tsx";
import { Posts } from "./pages/posts.tsx";
import { Settings } from "./pages/settings.tsx";
import { Dot, Kbd, when } from "./ui/bits.tsx";
import { Button, cx, Dialog, Input, TipProvider } from "./ui/kit.tsx";
import { Bar, TASK_LABEL } from "./ui/progress.tsx";

const PAGES: Record<RoutePath, () => ReactNode> = {
  "/": Inbox,
  "/posts": Posts,
  "/comments/posts": PostComments,
  "/comments/articles": ArticleComments,
  "/jobs": Jobs,
  "/settings": Settings,
};

const ICONS: Record<RoutePath, LucideIcon> = {
  "/": InboxIcon,
  "/posts": PenLine,
  "/comments/posts": MessageSquareText,
  "/comments/articles": BookOpen,
  "/jobs": Briefcase,
  "/settings": SettingsIcon,
};

export function App() {
  const { boot, snapshot } = useAppState();
  const dark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return (
    <TipProvider delayDuration={250} skipDelayDuration={150}>
      {!boot ? (
        <Offline />
      ) : boot.state !== "open" || !snapshot ? (
        <Gate boot={boot} />
      ) : (
        <Shell snapshot={snapshot} />
      )}
      <Toaster
        theme={dark ? "dark" : "light"}
        position="bottom-right"
        offset={20}
        mobileOffset={{ bottom: 84 }}
        style={
          {
            "--normal-bg": "var(--raised)",
            "--normal-border": "var(--line-strong)",
            "--normal-text": "var(--ink)",
            "--border-radius": "12px",
          } as React.CSSProperties
        }
        toastOptions={{ classNames: { actionButton: "!bg-accent !text-on-accent !font-medium" } }}
      />
    </TipProvider>
  );
}

function Logo({ size = 28 }: { size?: number }) {
  return (
    <img src="/icon.svg" width={size} height={size} alt="" className="shrink-0 rounded-[8px]" />
  );
}

function Offline() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div>
        <Logo size={40} />
        <h1 className="mt-4 text-lg font-semibold">Herald is not running</h1>
        <p className="mt-1 text-soft">Start it with bun run start and reload this page.</p>
        <Button className="mt-5" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    </div>
  );
}

/** The only screen anyone sees without the master password. */
function Gate({ boot }: { boot: Boot }) {
  const setup = boot.state === "setup";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (setup && password.length < 8) return setError("Use at least 8 characters.");
    if (setup && password !== again) return setError("The two passwords are different.");
    setBusy(true);
    setError(null);
    try {
      await enter(
        setup ? "setup" : "unlock",
        setup ? { password, code: code.trim() || undefined } : { password },
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <div className="grid h-full place-items-center overflow-auto p-5">
      <form onSubmit={submit} className="w-full max-w-[360px]">
        <Logo size={44} />
        <h1 className="mt-5 text-xl font-semibold tracking-tight">
          {setup ? "Choose a master password" : "Welcome back"}
        </h1>
        <p className="mt-1 text-soft">
          {setup
            ? "It guards everything Herald can post and send in your name. There is no email reset, so keep it somewhere safe."
            : "Type your master password to open Herald."}
        </p>
        <div className="mt-6 space-y-3">
          {setup && boot.needsCode && (
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Setup code from the server window"
              aria-label="Setup code"
              className="font-mono"
            />
          )}
          <Input
            type="password"
            autoFocus
            autoComplete={setup ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={setup ? "New master password" : "Master password"}
            aria-label="Master password"
            aria-invalid={error !== null}
          />
          {setup && (
            <Input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(event) => setAgain(event.target.value)}
              placeholder="Type it again"
              aria-label="Repeat the master password"
            />
          )}
        </div>
        <p role="alert" className="mt-2 min-h-5 text-13 text-bad">
          {error}
        </p>
        <Button
          type="submit"
          variant="primary"
          className="mt-2 w-full"
          disabled={busy || !password}
        >
          {busy ? "Opening…" : setup ? "Create and open" : "Unlock"}
        </Button>
      </form>
    </div>
  );
}

const SYSTEM = { value: "system" as Theme, icon: Monitor, label: "System theme" };
const THEMES: { value: Theme; icon: LucideIcon; label: string }[] = [
  SYSTEM,
  { value: "dark", icon: Moon, label: "Dark theme" },
  { value: "light", icon: Sun, label: "Light theme" },
];

function cycleTheme() {
  const at = THEMES.findIndex((item) => item.value === getTheme());
  setTheme((THEMES[(at + 1) % THEMES.length] ?? SYSTEM).value);
}

function Toggles() {
  useAppState();
  const theme = THEMES.find((item) => item.value === getTheme()) ?? SYSTEM;
  const ThemeIcon = theme.icon;
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${theme.label}. Change theme`}
        onClick={cycleTheme}
        title={theme.label}
      >
        <ThemeIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Lock Herald"
        onClick={() => void lock()}
        title="Lock"
      >
        <Lock />
      </Button>
    </div>
  );
}

/** What waits for you, per page. Settings shows "!" when a connection needs attention. */
function useBadges(snapshot: Snapshot): Partial<Record<RoutePath, ReactNode>> {
  const posts = snapshot.posts.filter(
    (post) => post.status === "pending" || post.status === "failed",
  ).length;
  const comments = snapshot.engagements.filter(
    (item) => item.status === "pending" || item.status === "failed",
  );
  const onPosts = comments.filter((item) => item.kind === "post").length;
  const onArticles = comments.length - onPosts;
  const jobs = snapshot.jobs.filter(
    (job) => job.status === "drafted" || job.status === "failed" || hasNews(job),
  ).length;
  const { connections } = snapshot;
  const expiring =
    connections.linkedin.expiresAt !== null &&
    connections.linkedin.expiresAt - Date.now() < 7 * 86_400_000;
  const attention =
    !connections.linkedin.connected ||
    !connections.google.connected ||
    connections.llm.mode === "none" ||
    expiring;
  const total = posts + comments.length + jobs;
  return {
    ...(total ? { "/": total } : {}),
    ...(posts ? { "/posts": posts } : {}),
    ...(onPosts ? { "/comments/posts": onPosts } : {}),
    ...(onArticles ? { "/comments/articles": onArticles } : {}),
    ...(jobs ? { "/jobs": jobs } : {}),
    ...(attention ? { "/settings": "!" } : {}),
  };
}

function NavItem({
  path,
  name,
  active,
  badge,
  index,
}: {
  path: RoutePath;
  name: string;
  active: boolean;
  badge?: ReactNode;
  index: number;
}) {
  const Icon = ICONS[path];
  return (
    <Link
      to={path}
      aria-current={active ? "page" : undefined}
      className={cx(
        "group flex h-9 items-center gap-3 rounded-lg px-2.5 text-soft transition-colors duration-75 hover:bg-sunken hover:text-ink",
        active && "bg-sunken font-medium text-ink",
      )}
    >
      <Icon className={cx("size-4 shrink-0", active && "text-accent-ink")} />
      <span className="flex-1 truncate">{name}</span>
      {badge !== undefined ? (
        <span
          className={cx(
            "grid h-5 min-w-5 place-items-center rounded-md px-1 text-2xs font-medium",
            badge === "!" ? "bg-warn-wash text-warn" : "bg-accent-wash text-accent-ink",
          )}
        >
          {badge}
        </span>
      ) : (
        <Kbd className="opacity-0 transition-opacity group-hover:opacity-100">
          {String(index + 1)}
        </Kbd>
      )}
    </Link>
  );
}

/** What runs now and how far it is, or what runs next, so the automation is never a black box. */
function Upcoming({ snapshot }: { snapshot: Snapshot }) {
  const running = (Object.keys(snapshot.tasks) as TaskName[]).filter(
    (name) => snapshot.tasks[name].running,
  );
  if (running.length)
    return (
      <ul className="space-y-2.5 px-2 py-1.5">
        {running.map((name) => {
          const { done = 0, total = 100, step = "Starting" } = snapshot.tasks[name].progress ?? {};
          return (
            <li key={name} title={step}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-13 leading-tight">
                <span className="truncate">{TASK_LABEL[name].running}</span>
                <span className="tab text-2xs text-faint">{Math.round((done / total) * 100)}%</span>
              </div>
              <Bar thin part={done / total} label={TASK_LABEL[name].running} />
            </li>
          );
        })}
      </ul>
    );
  const next = snapshot.tasks.post.next;
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <Dot tone={snapshot.connections.llm.mode === "none" ? "warn" : "good"} />
      <div className="min-w-0 flex-1 text-13 leading-tight">
        <div className="truncate">Herald is on</div>
        <div className="truncate text-2xs text-faint">
          {next ? `Next post draft ${when(next)}` : "Nothing scheduled"}
        </div>
      </div>
    </div>
  );
}

function Shell({ snapshot }: { snapshot: Snapshot }) {
  const { path } = useLocation();
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const badges = useBadges(snapshot);
  const PageComponent = PAGES[path];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((open) => !open);
        return;
      }
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        target.closest(
          "input, textarea, select, [contenteditable], [role=dialog], [role=application]",
        )
      )
        return;
      const number = Number(event.key);
      if (/^\d$/.test(event.key) && number >= 1 && number <= ROUTES.length) {
        navigate((ROUTES[number - 1] as (typeof ROUTES)[number]).path);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const mobile: RoutePath[] = ["/", "/posts", "/comments/posts", "/comments/articles", "/jobs"];
  // Room for one word each at the bottom of a phone.
  const brief: Partial<Record<RoutePath, string>> = {
    "/comments/posts": "Comments",
    "/comments/articles": "Articles",
  };

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-bg px-3 py-4 max-md:hidden">
        <div className="mb-4 flex items-center gap-2.5 px-2">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight">Herald</span>
        </div>
        <button
          type="button"
          onClick={() => setPalette(true)}
          className="mb-3 flex h-9 items-center gap-2.5 rounded-lg border border-line-strong/60 px-2.5 text-soft hover:bg-sunken hover:text-ink"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search or run</span>
          <Kbd>⌘K</Kbd>
        </button>
        <nav aria-label="Pages" className="scroll -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 px-1">
          {ROUTES.map((route, index) => (
            <NavItem
              key={route.path}
              index={index}
              path={route.path}
              name={route.name}
              active={route.path === path}
              badge={badges[route.path]}
            />
          ))}
        </nav>
        <div className="mt-3 space-y-2 border-t pt-3">
          <Upcoming snapshot={snapshot} />
          <Toggles />
        </div>
      </aside>

      <main id="main" className="scroll relative h-full min-w-0 flex-1 [scrollbar-gutter:stable]">
        <PageComponent />
      </main>

      <nav
        aria-label="Pages"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t bg-bg/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {mobile.map((item) => {
          const Icon = ICONS[item];
          const route = ROUTES.find((entry) => entry.path === item);
          const active = path === item;
          return (
            <Link
              key={item}
              to={item}
              aria-current={active ? "page" : undefined}
              className={cx(
                "relative flex h-16 flex-col items-center justify-center gap-1 text-2xs",
                active ? "text-ink" : "text-faint",
              )}
            >
              <Icon className={cx("size-5", active && "text-accent-ink")} />
              {brief[item] ?? route?.name}
              {badges[item] !== undefined && (
                <span className="absolute top-3 right-[calc(50%-16px)] size-2 rounded-full bg-accent" />
              )}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMore(true)}
          className={cx(
            "relative flex h-16 flex-col items-center justify-center gap-1 text-2xs",
            mobile.includes(path) ? "text-faint" : "text-ink",
          )}
        >
          <Ellipsis className={cx("size-5", !mobile.includes(path) && "text-accent-ink")} />
          More
          {badges["/settings"] !== undefined && (
            <span className="absolute top-3 right-[calc(50%-16px)] size-2 rounded-full bg-warn" />
          )}
        </button>
      </nav>

      <Dialog open={more} onClose={() => setMore(false)} title="More">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {ROUTES.filter((route) => !mobile.includes(route.path)).map((route) => {
              const Icon = ICONS[route.path];
              return (
                <Link
                  key={route.path}
                  to={route.path}
                  onClick={() => setMore(false)}
                  className={cx(
                    "flex h-14 items-center gap-3 rounded-xl border px-3.5",
                    route.path === path && "border-accent/50 bg-accent-wash",
                  )}
                >
                  <Icon className="size-4.5 text-soft" />
                  <span className="flex-1">{route.name}</span>
                  {badges[route.path] !== undefined && (
                    <span className="text-2xs font-medium text-warn">{badges[route.path]}</span>
                  )}
                </Link>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <div className="min-w-0 flex-1">
              <Upcoming snapshot={snapshot} />
            </div>
            <Toggles />
          </div>
        </div>
      </Dialog>

      <Palette open={palette} onClose={() => setPalette(false)} snapshot={snapshot} />
    </div>
  );
}

function Palette({
  open,
  onClose,
  snapshot,
}: {
  open: boolean;
  onClose: () => void;
  snapshot: Snapshot;
}) {
  const [query, setQuery] = useState("");
  const go = (action: () => void) => {
    onClose();
    setQuery("");
    action();
  };
  const needle = query.trim().toLowerCase();
  const jobs =
    needle.length >= 2
      ? snapshot.jobs
          .filter(
            // The ones you took off the list are found too: this is the way back to them.
            (job) => `${job.title} ${job.company}`.toLowerCase().includes(needle),
          )
          .sort((a, b) => Number(a.status === "dismissed") - Number(b.status === "dismissed"))
          .slice(0, 5)
      : [];
  const posts =
    needle.length >= 2
      ? snapshot.posts
          .filter((post) => `${post.headline} ${post.body}`.toLowerCase().includes(needle))
          .slice(0, 5)
      : [];
  const item =
    "flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-soft data-[selected=true]:bg-sunken data-[selected=true]:text-ink [&_svg]:size-4";
  const group =
    "px-1.5 [&_[cmdk-group-heading]]:eyebrow [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5";

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      label="Search Herald"
      overlayClassName="fixed inset-0 z-50 animate-fade bg-black/50"
      contentClassName="fixed top-[14vh] left-1/2 z-50 w-[min(94vw,560px)] -translate-x-1/2 animate-pop overflow-hidden rounded-2xl border bg-raised shadow-(--shadow) max-md:top-4"
      loop
    >
      <div className="flex items-center gap-3 border-b px-4">
        <Search className="size-4 text-faint" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Go to a page, find a job or post, run something…"
          className="h-13 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
        />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="scroll max-h-[min(60vh,420px)] pb-2">
        <Command.Empty className="px-4 py-8 text-center text-soft">
          Nothing matches “{query}”.
        </Command.Empty>
        {jobs.length > 0 && (
          <Command.Group heading="Jobs" className={group}>
            {jobs.map((job) => (
              <Command.Item
                key={job.id}
                value={`job ${job.id} ${job.title} ${job.company}`}
                className={item}
                onSelect={() => go(() => navigate(`/jobs?id=${encodeURIComponent(job.id)}`))}
              >
                <Briefcase />
                <span className="truncate">
                  {job.title} · {job.company}
                  {job.status === "dismissed" && " (off your list)"}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {posts.length > 0 && (
          <Command.Group heading="Posts" className={group}>
            {posts.map((post) => (
              <Command.Item
                key={post.id}
                value={`post ${post.id} ${post.headline}`}
                className={item}
                onSelect={() => go(() => navigate(`/posts?id=${post.id}`))}
              >
                <FileText />
                <span className="truncate">{post.headline}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        <Command.Group heading="Run now" className={group}>
          {(
            [
              ["post", "Draft a post", "write", PenLine, "/posts"],
              [
                "comment-post",
                "Find a post to comment on",
                "search",
                MessageSquareText,
                "/comments/posts",
              ],
              [
                "comment-article",
                "Find an article to comment on",
                "search",
                BookOpen,
                "/comments/articles",
              ],
              ["jobs", "Scan job boards", "search", Radar, "/jobs"],
              ["applications", "Write applications", "draft apply email message", Mail, "/jobs"],
              ["strider", "Check Strider", "invitations forms apply", ClipboardList, "/jobs"],
              ["mail", "Check replies", "gmail email answers interview", Mail, "/jobs"],
            ] as const
          ).map(([task, label, also, Icon, page]) => (
            <Command.Item
              key={task}
              value={`${label} ${also}`}
              className={item}
              disabled={snapshot.tasks[task].running}
              onSelect={() =>
                go(() => {
                  void act("run", { task });
                  navigate(page);
                })
              }
            >
              <Icon />
              {label}
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Pages" className={group}>
          {ROUTES.map((route, index) => {
            const Icon = ICONS[route.path];
            return (
              <Command.Item
                key={route.path}
                value={`page ${route.name}`}
                className={item}
                onSelect={() => go(() => navigate(route.path))}
              >
                <Icon />
                <span className="flex-1">{route.name}</span>
                <Kbd>{String(index + 1)}</Kbd>
              </Command.Item>
            );
          })}
        </Command.Group>
        <Command.Group heading="Other" className={group}>
          <Command.Item value="change theme" className={item} onSelect={() => go(cycleTheme)}>
            <Moon />
            Change theme
          </Command.Item>
          <Command.Item value="lock" className={item} onSelect={() => go(() => void lock())}>
            <Lock />
            Lock Herald
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

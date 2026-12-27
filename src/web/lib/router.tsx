import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
} from "react";

/**
 * A small router over the History API. Every page reads from memory, so a route change is only a
 * re-render. Links fire on pointer down with a mouse, which saves the 80 to 120 ms of a full click.
 */
export const ROUTES = [
  { path: "/", name: "Inbox" },
  { path: "/posts", name: "Posts" },
  { path: "/comments/posts", name: "Post comments" },
  { path: "/comments/articles", name: "Article comments" },
  { path: "/jobs", name: "Jobs" },
  { path: "/settings", name: "Settings" },
] as const;

export type RoutePath = (typeof ROUTES)[number]["path"];

export interface Location {
  path: RoutePath;
  query: Record<string, string>;
}

const known = new Set<string>(ROUTES.map((route) => route.path));

/** Addresses from older emails and bookmarks. */
const moved: Record<string, RoutePath> = { "/engage": "/comments/posts", "/activity": "/posts" };

function read(): Location {
  const path = known.has(location.pathname)
    ? (location.pathname as RoutePath)
    : (moved[location.pathname] ?? "/");
  return { path, query: Object.fromEntries(new URLSearchParams(location.search)) };
}

/**
 * What the openings are narrowed to, and the one you had open. It stays when you go to another tab
 * or page, so a link back to the jobs finds the list as you left it.
 */
const KEPT = ["view", "on", "kind", "apply", "company", "tags", "stage", "sort", "q", "id"];
let openings: Record<string, string> = {};
const keep = ({ path, query }: Location) => {
  if (path === "/jobs")
    openings = Object.fromEntries(Object.entries(query).filter(([key]) => KEPT.includes(key)));
};

/** An address with what was kept for its page. What the address says itself comes first. */
export function withKept(url: URL, kept: Record<string, string>, from: Location): URL {
  if (url.pathname !== "/jobs") return url;
  const next = new URL(url);
  // Pressing Jobs beside an open job means the list. From anywhere else, it is still open.
  const listed = from.path === "/jobs" && !from.query.tab && !url.search;
  for (const [key, value] of Object.entries(kept))
    if (!url.searchParams.has(key) && !(listed && key === "id")) next.searchParams.set(key, value);
  return next;
}

let current = read();
keep(current);
const listeners = new Set<() => void>();
const positions = new Map<string, number>();
const scroller = () => document.querySelector<HTMLElement>("#main");

function emit() {
  current = read();
  keep(current);
  for (const listener of listeners) listener();
}

addEventListener("popstate", () => {
  emit();
  requestAnimationFrame(() => scroller()?.scrollTo({ top: positions.get(location.href) ?? 0 }));
});

export const useLocation = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );

export function navigate(to: string, options: { replace?: boolean } = {}) {
  const url = withKept(new URL(to, location.href), openings, current);
  if (url.href === location.href) return;
  positions.set(location.href, scroller()?.scrollTop ?? 0);
  if (options.replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  const samePage = url.pathname === current.path;
  emit();
  if (!samePage) scroller()?.scrollTo({ top: 0 });
}

/** Changes the query string in place, for selections that should survive a reload. */
export function setQuery(patch: Record<string, string | null | undefined>) {
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === "") params.delete(key);
    else params.set(key, value);
  }
  const search = params.toString();
  history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}`);
  emit();
}

export const href = (path: RoutePath, query: Record<string, string | null | undefined> = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  return `${path}${search ? `?${search}` : ""}`;
};

const plain = (event: MouseEvent | PointerEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function Link({ to, onClick, children, ...props }: ComponentProps<"a"> & { to: string }) {
  return (
    <a
      href={to}
      {...props}
      onPointerDown={(event) => {
        props.onPointerDown?.(event);
        if (event.pointerType === "mouse" && plain(event)) {
          event.currentTarget.dataset.went = "1";
          navigate(to);
        }
      }}
      onClick={(event) => {
        onClick?.(event);
        if (!plain(event) || event.defaultPrevented) return;
        event.preventDefault();
        const target = event.currentTarget;
        if (target.dataset.went) delete target.dataset.went;
        else navigate(to);
      }}
    >
      {children}
    </a>
  );
}

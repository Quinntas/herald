import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Snapshot } from "@core/types.ts";

/**
 * Everything the app shows lives in memory as one snapshot. Pages read from it synchronously, so
 * moving between them never waits. Actions go to the server; it answers at once and the fresh
 * snapshot arrives over the live update stream a moment later.
 */
export interface Boot {
  state: "setup" | "locked" | "open";
  needsCode: boolean;
}

interface State {
  boot: Boot | null;
  snapshot: Snapshot | null;
}

let state: State = { boot: null, snapshot: null };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function set(change: Partial<State>) {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

export const useAppState = () => useSyncExternalStore(subscribe, () => state);

export function useSnapshot(): Snapshot {
  const { snapshot } = useAppState();
  if (!snapshot) throw new Error("Snapshot is not loaded");
  return snapshot;
}

const read = (key: string) => {
  try {
    return localStorage.getItem(`herald.${key}`);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(`herald.${key}`, value);
  } catch {
    // Private windows may refuse storage. The choice then lasts until the tab closes.
  }
};

export type Theme = "system" | "dark" | "light";
export const getTheme = () => (read("theme") as Theme | null) ?? "system";
export function setTheme(theme: Theme) {
  write("theme", theme);
  const light = matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" || (theme === "system" && !light),
  );
  set({});
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T = { ok: true }>(
  path: string,
  body?: unknown,
  init: RequestInit = {},
): Promise<T> {
  const raw = body instanceof Blob || body instanceof ArrayBuffer;
  const response = await fetch(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined || raw ? (init.headers ?? {}) : { "content-type": "application/json" },
    body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError("Herald is not running. Start it and try again.", 0);
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401 && state.boot?.state === "open") showLocked();
  if (!response.ok || data === null) {
    throw new ApiError(data?.error ?? `The server answered ${response.status}`, response.status);
  }
  return data;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const report = (error: unknown) => void toast.error(message(error));

/** Sends an action, shows what went wrong if anything did, and says it worked when asked to. */
export async function act(path: string, body: unknown, done?: string): Promise<boolean> {
  try {
    await api(path, body);
    if (done) toast(done);
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/** Takes a job off the list. The way back is in the message, and lasts a little longer. */
export async function hideJob(id: string, path: string, body: object, done: string) {
  const hidden = await act(path, body);
  if (hidden)
    toast(done, {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: () => void act("job/status", { id, status: "new" }, "Back in review"),
      },
    });
  return hidden;
}

/** Copies the text, if there is one, and opens a page in a new tab for you to use it on. */
export async function copyAndOpen(text: string, url: string) {
  // Copied first: the browser refuses once the new tab has taken over.
  const copied =
    !text ||
    (await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    ));
  if (!copied) return report(new Error("Could not copy. Select the text and copy it yourself."));
  window.open(url, "_blank", "noopener");
}

let events: EventSource | null = null;

function showLocked() {
  events?.close();
  events = null;
  set({ boot: { state: "locked", needsCode: false }, snapshot: null });
}

export async function refresh() {
  set({ snapshot: await api<Snapshot>("snapshot") });
}

function listen() {
  events?.close();
  events = new EventSource("/api/events");
  let timer = 0;
  events.addEventListener("message", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void refresh().catch(() => {}), 80);
  });
  events.addEventListener("progress", (event) => {
    const { snapshot } = state;
    if (snapshot)
      set({
        snapshot: { ...snapshot, tasks: JSON.parse(event.data as string) as Snapshot["tasks"] },
      });
  });
  // A dropped stream (sleep, restart) reconnects by itself; catch up on what was missed.
  events.addEventListener("open", () => void refresh().catch(() => {}));
}

/** Uses the data that came inside the page. Only the development server has to ask for it. */
export async function start() {
  const inline = document.querySelector("#boot")?.textContent;
  if (inline) {
    set(JSON.parse(inline) as State);
    document.querySelector("#boot")?.remove();
  } else {
    const boot = await api<Boot>("boot");
    set({ boot, snapshot: boot.state === "open" ? await api<Snapshot>("snapshot") : null });
  }
  if (state.snapshot) listen();
}

export async function enter(path: "setup" | "unlock", body: object) {
  await api(path, body);
  const snapshot = await api<Snapshot>("snapshot");
  set({ boot: { state: "open", needsCode: false }, snapshot });
  listen();
}

export async function lock() {
  await api("lock", {}).catch(() => {});
  showLocked();
}

/** Keeps the session alive while you use the app and locks the screen when you walk away. */
export function watchIdle() {
  let last = Date.now();
  let pinged = Date.now();
  const touch = () => {
    last = Date.now();
    if (state.snapshot && last - pinged > 60_000) {
      pinged = last;
      void api("ping", {}).catch(() => {});
    }
  };
  for (const name of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    addEventListener(name, touch, { passive: true });
  }
  setInterval(() => {
    const minutes = state.snapshot?.settings.autoLockMinutes ?? 0;
    if (minutes > 0 && Date.now() - last > minutes * 60_000) void lock();
  }, 15_000);
}

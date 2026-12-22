import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

/** Every editor with unsaved work registers here, so leaving the page can save it or warn. */
const pending = new Map<symbol, () => Promise<void>>();
addEventListener("beforeunload", (event) => {
  if (!pending.size) return;
  for (const flush of pending.values()) void flush();
  event.preventDefault();
});
/** Saves everything still waiting, for example before an approve. */
export const flushAll = () => Promise.all([...pending.values()].map((flush) => flush()));

/**
 * Keeps an edit in local state and saves it shortly after you stop typing, when the field loses
 * focus, when you leave the page, and before anything that sends the item out.
 *
 * Each change gets a revision number. A save only marks the edit clean if nothing was typed while
 * it was in flight, so no keystroke is ever overwritten by the server's copy. A failed save stays
 * dirty, shows "Not saved" and tries again.
 */
export function useDraft<T>(
  key: string,
  server: T,
  save: (value: T) => Promise<boolean>,
  delay = 600,
): { value: T; set: (value: T) => void; state: SaveState; flush: () => Promise<void> } {
  const [value, setValue] = useState(server);
  const [state, setState] = useState<SaveState>("idle");
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const latest = useRef(value);
  const timer = useRef<number>(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const id = useRef(Symbol(key));
  const saveRef = useRef(save);
  useLayoutEffect(() => {
    saveRef.current = save;
  });

  const [seenKey, setSeenKey] = useState(key);
  const [seenServer, setSeenServer] = useState(server);
  // Another item: start over from its server copy.
  if (seenKey !== key) {
    setSeenKey(key);
    setSeenServer(server);
    setValue(server);
    setState("idle");
  } else if (seenServer !== server && JSON.stringify(seenServer) !== JSON.stringify(server)) {
    // A newer server copy (a redraft, another tab) replaces the text only when nothing is pending.
    setSeenServer(server);
    if (state === "idle" || state === "saved") setValue(server);
  }

  // A new item starts from its server copy. Leaving an item (another post, another page) saves
  // what is still pending for it, with that item's own save.
  useEffect(() => {
    revision.current = 0;
    savedRevision.current = 0;
    latest.current = server;
    const mine = Symbol(key);
    id.current = mine;
    const saveThis = saveRef.current;
    return () => {
      window.clearTimeout(timer.current);
      pending.delete(mine);
      if (revision.current !== savedRevision.current) void saveThis(latest.current);
    };
    // Only when the item changes; the server copy is handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const flush = async (): Promise<void> => {
    window.clearTimeout(timer.current);
    if (inFlight.current) await inFlight.current;
    if (revision.current === savedRevision.current) return;
    const target = revision.current;
    setState("saving");
    let ok = false;
    const run = (async () => {
      ok = await saveRef.current(latest.current);
    })();
    inFlight.current = run;
    await run;
    inFlight.current = null;
    if (!ok) {
      setState("error");
      timer.current = window.setTimeout(() => void flush(), 15_000);
      return;
    }
    savedRevision.current = Math.max(savedRevision.current, target);
    if (savedRevision.current === revision.current) {
      pending.delete(id.current);
      setState("saved");
    } else void flush();
  };

  const set = (next: T) => {
    latest.current = next;
    revision.current += 1;
    pending.set(id.current, flush);
    setValue(next);
    setState("dirty");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), delay);
  };

  return { value, set, state, flush };
}

/** The status of several drafts on one screen, worst first. */
export function combined(...states: SaveState[]): SaveState {
  for (const state of ["error", "saving", "dirty", "saved"] as const)
    if (states.includes(state)) return state;
  return "idle";
}

/** Grows a textarea with its content, so the whole text is always in view. */
export function useAutoGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [value]);
  return ref;
}

/** The current time, refreshed every so often so "in 3 h" labels stay true while the page is open. */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(timer);
  }, [every]);
  return now;
}

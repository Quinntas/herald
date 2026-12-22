import { cx } from "./kit.tsx";

export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cx(
        "inline-grid h-5 min-w-5 place-items-center rounded border border-line-strong/70 px-1 font-mono text-[10px] text-faint",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "3 min ago", "in 2 h", "yesterday": the way people say times out loud. */
export function when(time: number | null, now = Date.now()): string {
  if (!time) return "never";
  const diff = time - now;
  const future = diff > 0;
  const span = Math.abs(diff);
  if (span < MINUTE) return future ? "in a moment" : "just now";
  if (span < HOUR) {
    const minutes = Math.round(span / MINUTE);
    return future ? `in ${minutes} min` : `${minutes} min ago`;
  }
  if (span < DAY) {
    const hours = Math.round(span / HOUR);
    return future ? `in ${hours} h` : `${hours} h ago`;
  }
  const days = Math.round(span / DAY);
  if (days === 1) return future ? "tomorrow" : "yesterday";
  return future ? `in ${days} days` : `${days} days ago`;
}

export const dateTime = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export const shortDate = (time: number) =>
  new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Initials on a soft tile, for people with no picture. */
export function Avatar({
  name,
  src,
  size = 40,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return src ? (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-full object-cover"
    />
  ) : (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      className="grid shrink-0 place-items-center rounded-full bg-accent-wash font-medium text-accent-ink"
    >
      {initials || "•"}
    </span>
  );
}

/** A small status dot with words next to it, so state never rests on colour alone. */
export function Dot({ tone }: { tone: "good" | "warn" | "bad" | "quiet" | "busy" }) {
  return (
    <span
      className={cx(
        "size-2 shrink-0 rounded-full",
        tone === "good" && "bg-good",
        tone === "warn" && "bg-warn",
        tone === "bad" && "bg-bad",
        tone === "quiet" && "bg-line-strong",
        tone === "busy" && "animate-pulse bg-accent",
      )}
    />
  );
}

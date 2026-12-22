import {
  Check,
  CloudOff,
  Globe,
  Loader,
  MessageCircle,
  Repeat2,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsUp,
} from "lucide-react";
import { useState } from "react";
import {
  REPLY_LABEL,
  type DraftStatus,
  type Job,
  type JobStatus,
  type PostImage,
  type PrivacyFlag,
  type ReplyKind,
  type Snapshot,
} from "@core/types.ts";
import type { SaveState } from "../lib/hooks.ts";
import { Avatar } from "./bits.tsx";
import { cx, Pill } from "./kit.tsx";

const STATUS: Record<
  DraftStatus,
  { label: string; tone: "quiet" | "accent" | "warn" | "bad" | "good" }
> = {
  pending: { label: "Needs review", tone: "warn" },
  scheduled: { label: "Scheduled", tone: "accent" },
  sending: { label: "Sending…", tone: "accent" },
  done: { label: "Published", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  discarded: { label: "Discarded", tone: "quiet" },
};

export function StatusPill({ status, done = "Published" }: { status: DraftStatus; done?: string }) {
  const item = STATUS[status];
  return <Pill tone={item.tone}>{status === "done" ? done : item.label}</Pill>;
}

const JOB: Record<
  JobStatus,
  { label: string; tone: "quiet" | "accent" | "warn" | "bad" | "good" }
> = {
  new: { label: "New", tone: "quiet" },
  drafted: { label: "Draft ready", tone: "warn" },
  scheduled: { label: "Sending soon", tone: "accent" },
  sending: { label: "Sending…", tone: "accent" },
  sent: { label: "Applied by email", tone: "good" },
  applied: { label: "Applied", tone: "good" },
  dismissed: { label: "Dismissed", tone: "quiet" },
  failed: { label: "Failed", tone: "bad" },
};

export const STAGE_TONE: Record<ReplyKind, "quiet" | "accent" | "warn" | "bad" | "good"> = {
  received: "quiet",
  reply: "accent",
  interview: "good",
  test: "warn",
  offer: "good",
  rejected: "bad",
  closed: "quiet",
};

/** Where a job is: on its way out, or, once you applied, what they said. */
export function JobStatusPill({ job }: { job: Pick<Job, "status" | "strider" | "stage"> }) {
  const item = JOB[job.status];
  const applied = job.status === "sent" || job.status === "applied";
  return (
    <>
      <Pill tone={item.tone}>
        {job.status === "sent" && job.strider ? "Applied on Strider" : item.label}
      </Pill>
      {applied && job.stage && <Pill tone={STAGE_TONE[job.stage]}>{REPLY_LABEL[job.stage]}</Pill>}
    </>
  );
}

export const mediaUrl = (image: PostImage) => `/media/${image.id}`;

/** Your photo as Herald has it, versioned by file name so a new one shows at once. */
export const photoUrl = (snapshot: Snapshot) =>
  snapshot.settings.profile.photo
    ? `/api/profile/photo?v=${encodeURIComponent(snapshot.settings.profile.photo)}`
    : snapshot.connections.linkedin.picture;

/** Hashtags and links in the accent colour, the way the feed shows them. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(#[\p{L}\p{N}_]+|https?:\/\/\S+)/gu);
  return (
    <>
      {parts.map((part, index) =>
        /^#|^https?:/.test(part) ? (
          <span key={index} className="font-medium text-accent-ink">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * The post as it will look in the feed: same truncation ("…more" after about three lines), same
 * order of text, hashtags and image. What you approve here is what people see.
 */
export function FeedPreview({
  snapshot,
  body,
  hashtags,
  images,
}: {
  snapshot: Snapshot;
  body: string;
  hashtags: string[];
  images: PostImage[];
}) {
  const [open, setOpen] = useState(false);
  const { profile } = snapshot.settings;
  const name = snapshot.connections.linkedin.name ?? profile.name ?? "You";
  const text = `${body.trim()}${hashtags.length ? `\n\n${hashtags.map((tag) => `#${tag}`).join(" ")}` : ""}`;
  const cut = text.length > 210 && !open;
  const lines = text.split("\n");
  const short = cut ? `${lines.slice(0, 3).join("\n").slice(0, 210).trimEnd()}` : text;
  return (
    <article className="overflow-hidden rounded-xl border bg-panel text-[14px] leading-[1.45] shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      <header className="flex gap-2.5 px-4 pt-3">
        <Avatar name={name} src={photoUrl(snapshot)} size={48} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{name}</div>
          <div className="truncate text-13 text-soft">{profile.headline || "Your headline"}</div>
          <div className="flex items-center gap-1 text-2xs text-faint">
            Now · <Globe className="size-3" />
          </div>
        </div>
      </header>
      <div className="prose-post px-4 pt-2.5 pb-2">
        <Rich text={short} />
        {cut && (
          <>
            {"… "}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="text-soft hover:text-accent-ink hover:underline"
            >
              more
            </button>
          </>
        )}
      </div>
      {images.length > 0 && (
        <div className={cx("grid gap-0.5 bg-sunken", images.length > 1 && "grid-cols-2")}>
          {images.slice(0, 4).map((image) => (
            <img
              key={image.id}
              src={mediaUrl(image)}
              alt={image.alt}
              className="w-full object-cover"
              loading="lazy"
            />
          ))}
        </div>
      )}
      <footer className="grid grid-cols-4 border-t px-2 py-1 text-13 font-medium text-soft">
        {[
          [ThumbsUp, "Like"],
          [MessageCircle, "Comment"],
          [Repeat2, "Repost"],
          [Send, "Send"],
        ].map(([Icon, label]) => {
          const I = Icon as typeof ThumbsUp;
          return (
            <span key={label as string} className="flex h-10 items-center justify-center gap-1.5">
              <I className="size-4" />
              <span className="max-sm:hidden">{label as string}</span>
            </span>
          );
        })}
      </footer>
    </article>
  );
}

/** The privacy check, in words: what was found, or that nothing was. */
export function Flags({ flags, className }: { flags: PrivacyFlag[]; className?: string }) {
  if (!flags.length) {
    return (
      <div
        className={cx(
          "flex items-start gap-2.5 rounded-xl bg-good-wash px-3.5 py-3 text-13 text-good",
          className,
        )}
      >
        <ShieldCheck className="mt-0.5 size-4 shrink-0" />
        <span>No personal data, secrets or private names found.</span>
      </div>
    );
  }
  return (
    <div className={cx("rounded-xl bg-warn-wash px-3.5 py-3 text-13", className)}>
      <div className="flex items-center gap-2 font-medium text-warn">
        <ShieldAlert className="size-4" />
        {flags.length === 1 ? "One thing looks private" : `${flags.length} things look private`}
      </div>
      <ul className="mt-2 space-y-1">
        {flags.map((flag) => (
          <li key={`${flag.kind}:${flag.match}`} className="flex gap-2 text-ink">
            <span className="text-soft">{flag.note}:</span>
            <code className="truncate font-mono text-[12px]">{flag.match}</code>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-soft">
        Edit the text to remove them, or approve anyway if they are fine to share.
      </p>
    </div>
  );
}

/** Where an edit stands. It always says something once you have typed, so you never wonder. */
export function Saved({ state, className }: { state: SaveState; className?: string }) {
  if (state === "idle") return null;
  const look = {
    dirty: {
      text: "Unsaved changes",
      tone: "text-faint",
      icon: <span className="size-1.5 rounded-full bg-warn" />,
    },
    saving: {
      text: "Saving…",
      tone: "text-faint",
      icon: <Loader className="size-3 animate-spin" />,
    },
    saved: { text: "Saved", tone: "text-good", icon: <Check className="size-3" /> },
    error: { text: "Not saved, retrying", tone: "text-bad", icon: <CloudOff className="size-3" /> },
  }[state];
  return (
    <span
      role="status"
      aria-live="polite"
      className={cx("inline-flex items-center gap-1 text-2xs font-medium", look.tone, className)}
    >
      {look.icon}
      {look.text}
    </span>
  );
}

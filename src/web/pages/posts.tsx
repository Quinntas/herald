import {
  ArrowLeft,
  ExternalLink,
  ImagePlus,
  Lightbulb,
  Paintbrush,
  PenLine,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import {
  STYLE_NAMES,
  STYLES,
  TOPIC_LABEL,
  type Card,
  type CardTemplate,
  type Post,
  type PostStyle,
  type PostTopic,
  type Snapshot,
} from "@core/types.ts";
import { act, api, report, useSnapshot } from "../lib/data.ts";
import { combined, flushAll, useAutoGrow, useDraft } from "../lib/hooks.ts";
import { href, Link, navigate, useLocation } from "../lib/router.tsx";
import { ApproveDialog, type When } from "../ui/approve.tsx";
import { dateTime, when } from "../ui/bits.tsx";
import { Tabs } from "../ui/config.tsx";
import { Flags, FeedPreview, mediaUrl, Saved, StatusPill } from "../ui/feed.tsx";
import {
  Button,
  Confirm,
  cx,
  Dialog,
  Empty,
  Field,
  Input,
  Page,
  Panel,
  Pill,
  Segmented,
  Select,
  TagInput,
  Textarea,
} from "../ui/kit.tsx";
import { TaskProgress, WorkProgress } from "../ui/progress.tsx";
import { PostSettings } from "./posts-settings.tsx";

export function Posts() {
  const snapshot = useSnapshot();
  const { query } = useLocation();
  const post = query.id ? snapshot.posts.find((item) => item.id === query.id) : undefined;
  if (post) return <Editor key={post.id} post={post} snapshot={snapshot} />;
  return <List snapshot={snapshot} />;
}

const GROUPS: { title: string; test: (post: Post) => boolean }[] = [
  {
    title: "Waiting for you",
    test: (post) => post.status === "pending" || post.status === "failed",
  },
  { title: "Scheduled", test: (post) => post.status === "scheduled" || post.status === "sending" },
  { title: "Published", test: (post) => post.status === "done" },
];

function List({ snapshot }: { snapshot: Snapshot }) {
  const [drafting, setDrafting] = useState(false);
  const [showDiscarded, setShowDiscarded] = useState(false);
  const { query } = useLocation();
  const task = snapshot.tasks.post;
  const discarded = snapshot.posts.filter((post) => post.status === "discarded");
  return (
    <Page
      title="Posts"
      lead={`A draft every ${snapshot.settings.cadence.postDays} days from your recent work. Nothing goes out until you approve it.`}
      actions={
        <Button variant="primary" onClick={() => setDrafting(true)} disabled={task.running}>
          <Sparkles /> {task.running ? "Drafting…" : "Draft a post"}
        </Button>
      }
    >
      <Tabs
        tabs={[
          { value: "drafts", label: "Drafts and posts" },
          { value: "settings", label: "Settings" },
        ]}
      />
      <TaskProgress name="post" />
      {query.tab === "settings" ? (
        <PostSettings />
      ) : snapshot.posts.filter((post) => post.status !== "discarded").length === 0 ? (
        <Panel>
          <Empty
            icon={<PenLine />}
            title="No posts yet"
            action={
              <Button variant="primary" onClick={() => setDrafting(true)} disabled={task.running}>
                <Sparkles /> Draft the first one
              </Button>
            }
          >
            {task.next
              ? `The first draft is due ${when(task.next)}.`
              : "Drafts appear here for you to edit and approve."}{" "}
            You can also ask for one now.
          </Empty>
        </Panel>
      ) : (
        <div className="space-y-8">
          {GROUPS.map((group) => {
            const posts = snapshot.posts.filter(group.test);
            if (!posts.length) return null;
            return (
              <section key={group.title}>
                <h2 className="mb-2.5 text-13 font-medium text-soft">
                  {group.title} <span className="text-faint">· {posts.length}</span>
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {posts.map((post) => (
                    <PostTile key={post.id} post={post} />
                  ))}
                </div>
              </section>
            );
          })}
          {discarded.length > 0 && (
            <section>
              <button
                type="button"
                onClick={() => setShowDiscarded(!showDiscarded)}
                className="text-13 text-faint hover:text-ink"
              >
                {showDiscarded ? "Hide" : "Show"} {discarded.length} discarded
              </button>
              {showDiscarded && (
                <div className="mt-3 grid gap-3 opacity-70 sm:grid-cols-2 xl:grid-cols-3">
                  {discarded.map((post) => (
                    <PostTile key={post.id} post={post} />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
      <NewDraft open={drafting} onClose={() => setDrafting(false)} />
    </Page>
  );
}

function PostTile({ post }: { post: Post }) {
  const image = post.images[0];
  const time =
    post.status === "done" && post.doneAt
      ? `Published ${when(post.doneAt)}`
      : post.status === "scheduled" && post.scheduledFor
        ? `Goes out ${dateTime(post.scheduledFor)}`
        : `Drafted ${when(post.createdAt)}`;
  return (
    <Link
      to={href("/posts", { id: post.id })}
      className="group flex overflow-hidden rounded-2xl border bg-panel transition-colors duration-75 hover:border-line-strong"
    >
      <div className="w-24 shrink-0 bg-sunken">
        {image && (
          <img src={mediaUrl(image)} alt="" className="size-full object-cover" loading="lazy" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-center gap-1.5">
          <StatusPill status={post.status} />
          {post.flags.length > 0 && post.status === "pending" && (
            <Pill tone="warn">Check privacy</Pill>
          )}
        </div>
        <div className="line-clamp-2 font-medium leading-snug">{post.headline}</div>
        <div className="mt-auto truncate text-2xs text-faint">
          {STYLES[post.style ?? "signal"].name} · {time}
        </div>
      </div>
    </Link>
  );
}

function NewDraft({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [topic, setTopic] = useState<PostTopic | "auto">("auto");
  const [hint, setHint] = useState("");
  const [style, setStyle] = useState<PostStyle | null>(null);
  const go = async () => {
    const ok = await act("run", {
      task: "post",
      topic: topic === "auto" ? null : topic,
      style,
      hint: hint.trim() || null,
    });
    if (ok) {
      setHint("");
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Draft a post"
      note="Herald reads your recent work, picks an angle and writes the post and its image."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void go()}>
            <Sparkles /> Draft it
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-1.5 text-13 font-medium">Kind of post</div>
          <Segmented
            label="Kind of post"
            className="flex w-full"
            value={topic}
            onChange={setTopic}
            options={[
              { value: "auto", label: "Pick for me" },
              { value: "learned", label: "Learned" },
              { value: "built", label: "Built" },
              { value: "awareness", label: "Worth knowing" },
            ]}
          />
          <p className="mt-1.5 text-13 text-faint">
            {topic === "auto"
              ? "Rotates between the three, starting with the one used least lately."
              : topic === "awareness"
                ? "Searches the web for something in AI or computing people should know about."
                : topic === "learned"
                  ? "Something you figured out in your recent work, told as a lesson."
                  : "Something you shipped, told without naming the project or company."}
          </p>
        </div>
        <div>
          <div className="mb-1.5 text-13 font-medium">Style</div>
          <StylePicker value={style} onChange={setStyle} />
          <p className="mt-2 text-13 text-faint">
            {style
              ? `${STYLES[style].writing}. ${STYLES[style].look}.`
              : "None picked: the styles you keep on take turns."}
          </p>
        </div>
        <Field
          label="Anything in particular? (optional)"
          hint="A subject, a PR, an angle. Leave empty and Herald chooses."
        >
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={hint}
              onChange={(event) => setHint(event.target.value)}
              placeholder="e.g. what I learned moving our queue from polling to webhooks"
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

/** The eight styles as small pictures of what they make. */
function StylePicker({
  value,
  onChange,
  ready = [],
  disabled,
}: {
  value: PostStyle | null;
  onChange: (style: PostStyle) => void;
  /** Styles this post already has a version in. */
  ready?: PostStyle[];
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Style" className="grid grid-cols-8 gap-2 max-sm:grid-cols-4">
      {STYLE_NAMES.map((name) => (
        <button
          key={name}
          type="button"
          role="radio"
          aria-checked={name === value}
          disabled={disabled}
          title={`${STYLES[name].writing}. ${STYLES[name].look}.`}
          onClick={() => onChange(name)}
          className="group min-w-0 text-left disabled:opacity-60"
        >
          <span
            className={cx(
              "block overflow-hidden rounded-lg ring-1 ring-line-strong group-hover:ring-faint",
              name === value && "ring-2 ring-accent group-hover:ring-accent",
            )}
          >
            <img src={`/styles/${name}.jpg`} alt="" className="block aspect-[4/5] w-full" />
          </span>
          <span
            className={cx(
              "mt-1 flex items-center gap-1 text-2xs text-soft",
              name === value && "font-medium text-ink",
            )}
          >
            <span className="truncate">{STYLES[name].name}</span>
            {ready.includes(name) && (
              <span
                aria-label="already written"
                className="size-1.5 shrink-0 rounded-full bg-good"
              />
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

function Editor({ post, snapshot }: { post: Post; snapshot: Snapshot }) {
  const editable =
    post.status === "pending" || post.status === "failed" || post.status === "scheduled";
  const text = useDraft(`${post.id}:body`, post.body, (body) =>
    act("post/update", { id: post.id, body }),
  );
  const tags = useDraft(
    `${post.id}:tags`,
    post.hashtags,
    (hashtags) => act("post/update", { id: post.id, hashtags }),
    200,
  );
  const grow = useAutoGrow(text.value);
  const [approving, setApproving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [restyling, setRestyling] = useState<PostStyle | null>(null);
  const style = post.style ?? "signal";
  const ready = Object.keys(post.variants ?? {}) as PostStyle[];
  const restyle = async (next: PostStyle) => {
    if (next === style || restyling) return;
    await flushAll();
    setRestyling(next);
    await act("post/restyle", { id: post.id, style: next });
    setRestyling(null);
  };
  const file = useRef<HTMLInputElement>(null);

  const approve = async (at: When) => {
    await flushAll();
    return act(
      "post/approve",
      { id: post.id, when: at },
      at === "now" ? "Publishing…" : "Scheduled",
    );
  };
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    try {
      await api(
        `post/image?id=${encodeURIComponent(post.id)}&alt=${encodeURIComponent(chosen.name.replace(/\.\w+$/, ""))}`,
        chosen,
      );
    } catch (error) {
      report(error);
    }
  };
  const removeImage = (id: string) =>
    void act("post/update", {
      id: post.id,
      images: post.images.filter((image) => image.id !== id),
    });
  const words = text.value.trim().split(/\s+/).filter(Boolean).length;
  const saved = combined(text.state, tags.state);

  return (
    <Page
      title={post.headline}
      lead={
        <span className="flex flex-wrap items-center gap-2">
          <StatusPill status={post.status} />
          <span>
            {TOPIC_LABEL[post.topic]}, {STYLES[style].name.toLowerCase()} style
          </span>
          <span className="text-faint">· drafted {when(post.createdAt)}</span>
          {editable && <Saved state={saved} className="ml-1" />}
        </span>
      }
      actions={
        <>
          <Button variant="ghost" onClick={() => navigate("/posts")}>
            <ArrowLeft /> All posts
          </Button>
          {(post.status === "pending" || post.status === "failed") && (
            <>
              <Button variant="ghost" onClick={() => setDiscarding(true)}>
                <Trash2 /> Discard
              </Button>
              <Button variant="primary" onClick={() => setApproving(true)}>
                {post.status === "failed" ? "Try again" : "Approve"}
              </Button>
            </>
          )}
          {post.status === "scheduled" && (
            <Button
              onClick={() => void act("post/unschedule", { id: post.id }, "Back in your drafts")}
            >
              <Undo2 /> Unschedule
            </Button>
          )}
          {post.status === "done" && post.url && (
            <Button onClick={() => window.open(post.url ?? "", "_blank", "noopener")}>
              <ExternalLink /> Open on LinkedIn
            </Button>
          )}
        </>
      }
    >
      {post.status === "failed" && post.error && (
        <div className="mb-5 rounded-xl bg-bad-wash px-4 py-3 text-13 text-bad">
          Could not publish: {post.error}
        </div>
      )}
      {post.status === "scheduled" && post.scheduledFor && (
        <div className="mb-5 rounded-xl bg-accent-wash/60 px-4 py-3 text-13">
          Approved. Goes out <strong className="font-medium">{dateTime(post.scheduledFor)}</strong>{" "}
          ({when(post.scheduledFor)}). You can still edit it until then.
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
        <div className="min-w-0 space-y-5">
          {post.angle && (
            <div className="flex gap-3 rounded-xl bg-sunken px-4 py-3 text-13">
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-accent-ink" />
              <div>
                <div className="font-medium">Why this post</div>
                <p className="mt-0.5 text-soft">{post.angle}</p>
              </div>
            </div>
          )}
          {editable && (
            <Panel title="Style" aside="Each one rewrites the post and redraws the image">
              {restyling && !ready.includes(restyling) ? (
                <WorkProgress
                  title={`Rewriting as ${STYLES[restyling].name}`}
                  step="New words, new typeface, new picture. This version is kept."
                  usual={35_000}
                />
              ) : (
                <StylePicker
                  value={restyling ?? style}
                  ready={ready}
                  disabled={restyling !== null}
                  onChange={(next) => void restyle(next)}
                />
              )}
            </Panel>
          )}
          <Panel
            title="Text"
            aside={
              <span className="flex items-center gap-3">
                <Saved state={saved} />
                <span className={cx("tab", text.value.length > 2800 && "text-warn")}>
                  {words} words · {text.value.length}/3000
                </span>
              </span>
            }
          >
            <Textarea
              ref={grow}
              aria-label="Post text"
              value={text.value}
              readOnly={!editable || restyling !== null}
              onChange={(event) => text.set(event.target.value)}
              onBlur={() => void text.flush()}
              className="min-h-56 resize-none font-[450] leading-relaxed"
            />
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-13">
                <span className="font-medium">Hashtags</span>
                <span className="text-faint">3 to 5 works best</span>
              </div>
              {editable ? (
                <TagInput
                  value={tags.value}
                  onChange={tags.set}
                  prefix="#"
                  placeholder="Add a hashtag and press Enter"
                />
              ) : (
                <div className="text-soft">{post.hashtags.map((tag) => `#${tag}`).join(" ")}</div>
              )}
            </div>
          </Panel>

          <Panel
            title="Images"
            aside={
              post.images.length === 0 ? (
                <span className="text-warn">At least one is needed</span>
              ) : (
                `${post.images.length} of 9`
              )
            }
          >
            <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-2">
              {post.images.map((image) => (
                <figure
                  key={image.id}
                  className="group relative overflow-hidden rounded-xl border bg-sunken"
                >
                  <img
                    src={mediaUrl(image)}
                    alt={image.alt}
                    className="aspect-[4/5] w-full object-cover"
                  />
                  <figcaption className="absolute inset-x-0 bottom-0 flex gap-1 bg-gradient-to-t from-black/70 to-transparent p-2 pt-6">
                    {image.source === "card" && post.card && editable && (
                      <button
                        type="button"
                        onClick={() => setCardOpen(true)}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-white/90 px-2 text-2xs font-medium text-black hover:bg-white"
                      >
                        <Paintbrush className="size-3" /> Edit card
                      </button>
                    )}
                    {editable && (
                      <button
                        type="button"
                        aria-label="Remove image"
                        onClick={() => removeImage(image.id)}
                        className="ml-auto grid size-7 place-items-center rounded-md bg-black/50 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </figcaption>
                </figure>
              ))}
              {editable && post.images.length < 9 && (
                <button
                  type="button"
                  onClick={() => file.current?.click()}
                  className="grid aspect-[4/5] place-items-center rounded-xl border border-dashed border-line-strong text-13 text-soft hover:bg-sunken hover:text-ink"
                >
                  <span className="flex flex-col items-center gap-1.5">
                    <ImagePlus className="size-5" />
                    Add a photo
                  </span>
                </button>
              )}
              {editable && !post.images.some((image) => image.source === "card") && post.card && (
                <button
                  type="button"
                  onClick={() => setCardOpen(true)}
                  className="grid aspect-[4/5] place-items-center rounded-xl border border-dashed border-line-strong text-13 text-soft hover:bg-sunken hover:text-ink"
                >
                  <span className="flex flex-col items-center gap-1.5">
                    <RotateCcw className="size-5" />
                    Bring back the card
                  </span>
                </button>
              )}
            </div>
            <input
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/gif"
              hidden
              onChange={(event) => void upload(event)}
            />
          </Panel>

          <Flags flags={post.flags} />

          {post.sources.length > 0 && (
            <Panel title="Based on">
              <ul className="space-y-2 text-13">
                {post.sources.map((source) => (
                  <li key={source.id} className="flex items-baseline gap-2">
                    <span className="size-1.5 shrink-0 translate-y-[-2px] rounded-full bg-line-strong" />
                    <span className="min-w-0 flex-1">
                      {source.url ? (
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          {source.title}
                        </a>
                      ) : (
                        source.title
                      )}
                      {source.repo && <span className="text-faint"> · {source.repo}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-2xs text-faint">
                Only you see this. The post itself never names repositories, companies or customers.
              </p>
            </Panel>
          )}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <div className="mb-2 text-13 font-medium text-soft">How it will look</div>
          <FeedPreview
            snapshot={snapshot}
            body={text.value}
            hashtags={tags.value}
            images={post.images}
          />
        </aside>
      </div>

      <ApproveDialog
        open={approving}
        onClose={() => setApproving(false)}
        onApprove={approve}
        publish={snapshot.settings.publish}
        what="post"
        custom
        note={
          post.flags.length
            ? "The privacy check found something. Make sure it is fine to share."
            : undefined
        }
      />
      <Confirm
        open={discarding}
        onClose={() => setDiscarding(false)}
        title="Discard this draft?"
        action="Discard"
        onConfirm={() => {
          void act("post/discard", { id: post.id }, "Discarded");
          navigate("/posts");
        }}
      >
        The material it used stays available for future posts.
      </Confirm>
      {post.card && (
        <CardEditor
          key={JSON.stringify(post.card)}
          open={cardOpen}
          onClose={() => setCardOpen(false)}
          postId={post.id}
          card={post.card}
        />
      )}
    </Page>
  );
}

/** The four layouts of the Signal style. Every other style has one of its own. */
const LAYOUTS: { value: CardTemplate; label: string }[] = [
  { value: "insight", label: "Key points" },
  { value: "code", label: "Code" },
  { value: "flow", label: "Steps" },
  { value: "compare", label: "Before and after" },
];

/** What the lines of each card mean, for the ones that are a list of lines. */
const LINES: Partial<Record<CardTemplate, { label: string; hint: string; most: number }>> = {
  terminal: {
    label: "Session",
    hint: "One per line. Start with “$ ” for a command, “+ ” for success, “! ” for a failure, “# ” for a note.",
    most: 14,
  },
  poster: {
    label: "Statement",
    hint: "One or two words per line, up to five lines. Star the line that should be red.",
    most: 5,
  },
  diagram: { label: "Parts", hint: "One per line, up to five: “Name: what it does”.", most: 5 },
  sketch: {
    label: "Notes",
    hint: "One per line, up to four. An arrow joins each to the next.",
    most: 4,
  },
  stat: { label: "Bars", hint: "One per line, up to four: “Label: 42 ms”.", most: 4 },
  dialogue: {
    label: "Conversation",
    hint: "One per line, up to four: question, answer, question, answer.",
    most: 4,
  },
};

/** Moves the words across when you change the layout, so nothing typed is lost. */
function convert(card: Card, template: CardTemplate): Card {
  if (card.template === template) return card;
  const lines =
    card.template === "insight"
      ? card.points
      : card.template === "flow"
        ? card.steps
        : card.template === "code"
          ? card.code.split("\n").filter(Boolean).slice(0, 4)
          : card.template === "compare"
            ? [card.before.value, card.after.value]
            : [];
  const base = { kicker: card.kicker, title: card.title };
  switch (template) {
    case "insight":
      return { template, ...base, points: lines.slice(0, 4) };
    case "flow":
      return { template, ...base, steps: lines.slice(0, 5) };
    case "code":
      return { template, ...base, language: "ts", code: lines.join("\n") };
    case "compare":
      return {
        template,
        ...base,
        before: { label: "Before", value: lines[0] ?? "" },
        after: { label: "After", value: lines[1] ?? "" },
        note: "",
      };
    default:
      return card;
  }
}

function CardEditor({
  open,
  onClose,
  postId,
  card,
}: {
  open: boolean;
  onClose: () => void;
  postId: string;
  card: Card;
}) {
  const [draft, setDraft] = useState<Card>(card);
  const [busy, setBusy] = useState(false);
  const signal = LAYOUTS.some((layout) => layout.value === draft.template);
  const list = LINES[draft.template];
  const patch = (change: Partial<Card>) => setDraft({ ...draft, ...change } as Card);
  const lines = (value: string) =>
    value
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line, index, all) => line || index < all.length - 1);
  const save = async () => {
    setBusy(true);
    const clean = { ...draft } as Card;
    if (clean.template === "insight") clean.points = clean.points.filter((point) => point.trim());
    if (clean.template === "flow") clean.steps = clean.steps.filter((step) => step.trim());
    if ("lines" in clean) clean.lines = clean.lines.filter((line) => line.trim());
    const ok = await act("post/card", { id: postId, card: clean }, "Card redrawn");
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Edit the image card"
      note="Wrap words in **double stars** to colour them. The card is redrawn when you save."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            <Paintbrush /> {busy ? "Drawing…" : "Redraw card"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className={cx("grid gap-4", signal && "sm:grid-cols-[200px_minmax(0,1fr)]")}>
          {signal && (
            <Field label="Layout">
              {(id) => (
                <Select
                  id={id}
                  value={draft.template}
                  options={LAYOUTS}
                  onChange={(template) => setDraft(convert(draft, template))}
                />
              )}
            </Field>
          )}
          <Field label="Small label on top">
            {(id) => (
              <Input
                id={id}
                value={draft.kicker}
                maxLength={40}
                onChange={(event) => patch({ kicker: event.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Title">
          {(id) => (
            <Input
              id={id}
              value={draft.title}
              maxLength={110}
              onChange={(event) => patch({ title: event.target.value })}
            />
          )}
        </Field>
        {draft.template === "insight" && (
          <Field label="Points" hint="One per line, up to four.">
            {(id) => (
              <Textarea
                id={id}
                rows={5}
                value={draft.points.join("\n")}
                onChange={(event) => patch({ points: lines(event.target.value).slice(0, 4) })}
              />
            )}
          </Field>
        )}
        {draft.template === "flow" && (
          <Field label="Steps" hint="One per line, up to five.">
            {(id) => (
              <Textarea
                id={id}
                rows={5}
                value={draft.steps.join("\n")}
                onChange={(event) => patch({ steps: lines(event.target.value).slice(0, 5) })}
              />
            )}
          </Field>
        )}
        {draft.template === "code" && (
          <>
            <Field label="Language">
              {(id) => (
                <Input
                  id={id}
                  value={draft.language}
                  onChange={(event) => patch({ language: event.target.value })}
                />
              )}
            </Field>
            <Field label="Code" hint="Up to 20 lines. Short lines read better on a phone.">
              {(id) => (
                <Textarea
                  id={id}
                  rows={10}
                  spellCheck={false}
                  value={draft.code}
                  onChange={(event) => patch({ code: event.target.value })}
                  className="font-mono text-[12.5px]"
                />
              )}
            </Field>
          </>
        )}
        {draft.template === "compare" && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["before", "after"] as const).map((side) => (
                <div key={side} className="space-y-2 rounded-xl bg-sunken p-3">
                  <Input
                    aria-label={`${side} label`}
                    value={draft[side].label}
                    onChange={(event) =>
                      patch({ [side]: { ...draft[side], label: event.target.value } })
                    }
                  />
                  <Input
                    aria-label={`${side} value`}
                    value={draft[side].value}
                    onChange={(event) =>
                      patch({ [side]: { ...draft[side], value: event.target.value } })
                    }
                    className="text-lg font-semibold"
                  />
                </div>
              ))}
            </div>
          </>
        )}
        {draft.template === "stat" && (
          <Field label="The number" hint="Short, with its unit: 4x, 72%, 40 ms.">
            {(id) => (
              <Input
                id={id}
                value={draft.value}
                maxLength={10}
                onChange={(event) => patch({ value: event.target.value })}
                className="text-lg font-semibold"
              />
            )}
          </Field>
        )}
        {draft.template === "essay" && (
          <>
            <Field label="Under the title">
              {(id) => (
                <Input
                  id={id}
                  value={draft.deck}
                  maxLength={180}
                  onChange={(event) => patch({ deck: event.target.value })}
                />
              )}
            </Field>
            <Field label="Quote">
              {(id) => (
                <Textarea
                  id={id}
                  rows={2}
                  value={draft.quote}
                  maxLength={200}
                  onChange={(event) => patch({ quote: event.target.value })}
                />
              )}
            </Field>
          </>
        )}
        {list && "lines" in draft && (
          <Field label={list.label} hint={list.hint}>
            {(id) => (
              <Textarea
                id={id}
                rows={Math.min(12, Math.max(4, draft.lines.length + 1))}
                spellCheck={draft.template !== "terminal"}
                value={draft.lines.join("\n")}
                onChange={(event) =>
                  patch({ lines: lines(event.target.value).slice(0, list.most) })
                }
                className={cx(draft.template === "terminal" && "font-mono text-[12.5px]")}
              />
            )}
          </Field>
        )}
        {"note" in draft && (
          <Field label="Note under it">
            {(id) => (
              <Input
                id={id}
                value={draft.note}
                maxLength={160}
                onChange={(event) => patch({ note: event.target.value })}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

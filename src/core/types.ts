import type { SsiState } from "./ssi.ts";

/**
 * Everything the web app shows comes in one snapshot of these shapes. The server owns them; the
 * page reads them from memory, so moving between screens never waits on the network.
 */

export type PostTopic = "learned" | "built" | "awareness";

/**
 * A draft moves left to right. `pending` waits for you. `scheduled` is approved and waits for its
 * time. Only `failed` goes back to you, with the reason.
 */
export type DraftStatus = "pending" | "scheduled" | "sending" | "done" | "failed" | "discarded";

export interface PostImage {
  id: string;
  alt: string;
  source: "card" | "upload";
  width: number;
  height: number;
}

/** What the image card says. The server draws it; you can edit the words and redraw. */
export type Card =
  | { template: "insight"; kicker: string; title: string; points: string[] }
  | { template: "code"; kicker: string; title: string; language: string; code: string }
  | { template: "flow"; kicker: string; title: string; steps: string[] }
  | {
      template: "compare";
      kicker: string;
      title: string;
      before: { label: string; value: string };
      after: { label: string; value: string };
      note: string;
    }
  // One picture per writing style. `lines` are plain strings, so each stays easy to edit:
  /** "$ command", "+ worked", "! failed", "# comment"; anything else is output. */
  | { template: "terminal"; kicker: string; title: string; lines: string[] }
  | { template: "essay"; kicker: string; title: string; deck: string; quote: string }
  /** `lines` stack into one statement in giant type. */
  | { template: "poster"; kicker: string; title: string; lines: string[]; note: string }
  /** "Part: what it does", top to bottom. */
  | { template: "diagram"; kicker: string; title: string; lines: string[]; note: string }
  | { template: "sketch"; kicker: string; title: string; lines: string[]; note: string }
  /** "Label: 42" bars under one big value. */
  | {
      template: "stat";
      kicker: string;
      title: string;
      value: string;
      lines: string[];
      note: string;
    }
  /** Question, answer, question, answer. */
  | { template: "dialogue"; kicker: string; title: string; lines: string[] };

export type CardTemplate = Card["template"];

/** A style decides three things together: the typeface, how the post is written, and the picture. */
export type PostStyle =
  | "signal"
  | "terminal"
  | "essay"
  | "poster"
  | "blueprint"
  | "chalk"
  | "numbers"
  | "dialogue";

export interface PrivacyFlag {
  kind: "email" | "phone" | "secret" | "link" | "address" | "term" | "document";
  match: string;
  note: string;
}

export interface SourceRef {
  id: string;
  title: string;
  repo: string | null;
  url: string | null;
}

export interface Post {
  id: string;
  status: DraftStatus;
  topic: PostTopic;
  /** One line for lists: what the post is about. */
  headline: string;
  body: string;
  hashtags: string[];
  images: PostImage[];
  card: Card | null;
  /** Missing on posts drafted before styles existed: signal. */
  style?: PostStyle;
  /** The same post as it was in other styles, so switching back costs nothing. */
  variants?: Partial<Record<PostStyle, PostVariant>>;
  /** Why this post, in the drafting model's words, so you can judge the angle fast. */
  angle: string;
  sources: SourceRef[];
  flags: PrivacyFlag[];
  scheduledFor: number | null;
  doneAt: number | null;
  url: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export type PostVariant = Pick<Post, "headline" | "body" | "hashtags" | "images" | "card">;

export interface Reply {
  author: string;
  text: string;
}

export interface Target {
  url: string;
  author: string;
  headline: string;
  title: string;
  excerpt: string;
  postedAt: string | null;
  why: string;
  /** Read from the public page by Herald, not reported by the search. */
  comments?: number;
  likes?: number;
  /** The comments the page shows, which the draft builds on. */
  discussion?: Reply[];
}

export type EngageKind = "post" | "article";

export interface Engagement {
  id: string;
  kind: EngageKind;
  status: DraftStatus;
  target: Target;
  /** Other posts the search turned up. Since there are saved conversations, they go there. */
  alternatives: Target[];
  body: string;
  flags: PrivacyFlag[];
  scheduledFor: number | null;
  doneAt: number | null;
  via: "api" | "browser" | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export type JobSource =
  | "linkedin"
  | "linkedin-posts"
  | "hn"
  | "remotive"
  | "remoteok"
  | "himalayas"
  | "jobicy"
  | "weworkremotely"
  | "workingnomads"
  | "getonbrd"
  | "arbeitnow"
  /** Y Combinator's job lists and directory: startups, with team size and equity. */
  | "yc"
  /** Turing's competitors: networks that place vetted engineers in contract work. */
  | "micro1"
  | "mercor"
  | "arc"
  | "alignerr"
  | "braintrust"
  /** A form you gave Herald the address of. */
  | "added"
  /** Invitations to you on app.onstrider.com, each with a form to fill in before a deadline. */
  | "strider";

export type JobStatus =
  | "new"
  | "drafted"
  | "scheduled"
  | "sending"
  | "sent"
  | "applied"
  | "dismissed"
  | "failed";

export interface ApplicationEmail {
  to: string;
  subject: string;
  body: string;
  cvId: string | null;
  /** What the posting asks for that your CV and details do not answer, for you to add. */
  asks?: string[];
}

/** How to reach you. Goes to the model that writes applications, never into a post. */
export interface Contact {
  email: string;
  phone: string;
  location: string;
  links: string[];
}

/** The person or company behind a hiring post. */
export interface Poster {
  name: string;
  headline: string;
  url: string;
  /** How far they are from you. Only 1st degree gets a plain message for free. */
  degree: 1 | 2 | 3 | null;
}

/** For LinkedIn. Herald writes it; you send it. */
export interface JobMessage {
  body: string;
  /** Short enough to go with a connection request, for people you are not connected to. */
  note: string;
  asks: string[];
  sentAt: number | null;
}

export type FormQuestionType = "boolean" | "numeric" | "short_text" | "long_text";

export interface FormQuestion {
  title: string;
  description: string;
  type: FormQuestionType;
  required: boolean;
  /** The answer must point at jobs in your Strider profile. */
  needsExperience: boolean;
}

/** Strider's own id for a job in your profile, sent back as it came. */
export type ExperienceId = string | number;

export interface FormAnswer {
  /** "yes" or "no", a number, or text, as the question asks. Null: nobody answered it yet. */
  value: string | number | null;
  experiences: ExperienceId[];
  /** Who answered: Claude from your CV, an answer you gave before, or you. Null with no value. */
  from: "cv" | "saved" | "you" | null;
  /** The line of the CV behind it, or why it is left to you. */
  basis: string;
}

/** The form behind a Strider invitation. Herald fills it in; it goes out when you approve it. */
export interface StriderForm {
  /** Strider's id for the invitation. */
  invitation: string;
  deadline: number | null;
  questions: FormQuestion[];
  /** One for each question, in the same order. */
  answers: FormAnswer[];
  /** The jobs in your Strider profile, to point answers at. */
  experiences: { id: ExperienceId; label: string }[];
  /** Why it cannot be sent from here, such as an incomplete Strider profile. */
  blocked: string | null;
  /** Worth knowing before you say yes, such as pay below your minimum. */
  note: string | null;
  /** When the reminder about the deadline went out. */
  remindedAt: number | null;
}

export type FillType =
  | "text"
  | "long"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  /** A month of a year, YYYY-MM. */
  | "month"
  /** One of the options: a list, radio buttons, or two buttons. */
  | "choice"
  /** Any number of the options. */
  | "many"
  /** One box to tick: "yes" or "no". */
  | "check"
  /** The id of one of your CVs. */
  | "file"
  /** Typed by you in the window, never through Herald. */
  | "password"
  /** Whether one entry of a list, such as a job, stays on the form: "keep" or "remove". */
  | "entry"
  /** How many more entries a list gets: "0", "1"… */
  | "add";

export type FillValue = string | string[] | null;

/** One question of an application form on any website. */
export interface FillField {
  key: string;
  /** The page's own name for the element, when it has one. */
  id: string;
  /** The part of the form it is in, "Work Experience 2", or empty. */
  section: string;
  /** The section is one of several alike, so the same question comes up once in each. */
  entry: boolean;
  label: string;
  hint: string;
  type: FillType;
  required: boolean;
  /** Empty for a list that only shows its options once you type. */
  options: string[];
  /** A list to type in, which may offer more than `options` once you do. */
  search: boolean;
  limit: number | null;
  value: FillValue;
  /** Who answered. "page": it was already on the page. "invented": Claude made it up. */
  from: "profile" | "cv" | "saved" | "page" | "you" | "redraft" | "invented" | null;
  basis: string;
  /** Not something to be answered for you: consent, race, health, identity numbers. */
  personal: boolean;
  /** Something from your private list that the answer gives away. */
  warning: string | null;
  /** Whether the page holds the answer now. Null: not typed in yet. */
  filled: boolean | null;
  problem: string | null;
  /** What the page did not take as it was given, when the rest is fine. */
  note: string | null;
}

export interface FillButton {
  key: string;
  label: string;
  kind: "submit" | "next" | "open" | "other";
  /** How many the page has with these words. */
  times: number;
}

/**
 * An application form open in a window of Herald's Firefox. It waits for you before every step:
 * typing the answers in, going to the next page, and sending.
 */
export interface FillSession {
  id: string;
  /** Goes up each time the page is read. An approval counts for the step you were looking at. */
  step: number;
  jobId: string | null;
  address: string;
  title: string;
  company: string;
  /** "answers": check them, then have them typed in. "next": choose the button to press. */
  phase: "working" | "answers" | "next";
  /** What it is doing, while working. */
  doing: string;
  fields: FillField[];
  buttons: FillButton[];
  /** What the page says after a press: a confirmation, or what is wrong. */
  says: { text: string; good: boolean } | null;
  /** Something only you can do in the window, such as a captcha. */
  yours: string | null;
  error: string | null;
  /** The window is gone. */
  closed: boolean;
  /** The buttons pressed so far, in order. */
  pressed: string[];
  /** Goes up with each new picture of the page. 0: none yet. */
  picture: number;
  /** An address the page also takes applications at. */
  email: string | null;
  /** It is applied to by email after all: the window is gone, and the job holds the email. */
  byEmail: boolean;
  /** Auto apply: Herald goes on by itself, up to sending, and stops where it needs you. */
  auto: boolean;
  /** Why auto apply stopped. */
  paused: string | null;
  /** Claude may make up what nothing you gave answers. */
  invent: boolean;
  /** The page confirmed it, and the job is marked as applied. */
  applied: boolean;
}

/** Something you answered yourself on a form, given to Claude the next time it is asked. */
export interface SavedAnswer {
  question: string;
  value: string | number;
}

/** What a posting gives away about the company and the offer. */
export interface JobTags {
  /** One of the first engineers, or someone to build the thing with the founders. */
  founding: boolean;
  equity: boolean;
  /** The share as written: "0.5% - 2%". */
  equityText: string | null;
  startup: boolean;
  /** How many people work there, when it is said. */
  people: number | null;
  /** Its Y Combinator batch, such as "S24". */
  batch: string | null;
  /** "rules": from the words alone. "claude": Claude read it. "site": the job board says so. */
  by: "rules" | "claude" | "site";
}

/** Something to come back to on a job. Herald emails you and puts it at the top of the Inbox. */
export interface Reminder {
  /** What to do then, in your words. */
  note: string;
  /** When to say it. Null: only when they accept. */
  at: number | null;
  /** Say it as soon as this person accepts your connection request on LinkedIn. */
  accept: { name: string; url: string } | null;
  setAt: number;
  /** Set once it is due, and why. */
  due: { at: number; why: "time" | "accepted" } | null;
}

/** What an email about an application means for it. */
export type ReplyKind =
  | "received"
  | "reply"
  | "interview"
  | "test"
  | "offer"
  | "rejected"
  | "closed";

export const REPLY_LABEL: Record<ReplyKind, string> = {
  received: "Received",
  reply: "Replied",
  interview: "Interview",
  test: "Test to do",
  offer: "Offer",
  rejected: "Rejected",
  closed: "Closed",
};
export const REPLY_KINDS = Object.keys(REPLY_LABEL) as ReplyKind[];

/** An email about a job you applied to, found in your Gmail. */
export interface JobReply {
  /** Gmail's ids, to open it there. */
  id: string;
  threadId: string;
  from: string;
  subject: string;
  at: number;
  kind: ReplyKind;
  /** One line: what they say or ask for. */
  summary: string;
  /** You opened the job since it arrived. */
  seen: boolean;
}

/** Longest note LinkedIn takes with a connection request on a free account. */
export const NOTE_MAX = 200;

export interface Job {
  id: string;
  source: JobSource;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string;
  excerpt: string;
  emails: string[];
  salary: string | null;
  postedAt: number | null;
  foundAt: number;
  score: number | null;
  fit: string | null;
  lang: "en" | "pt";
  status: JobStatus;
  email: ApplicationEmail | null;
  /** These three are missing on jobs found before Herald wrote messages. */
  message?: JobMessage | null;
  poster?: Poster | null;
  /** How the posting says to apply, when it is not an ordinary form: "Comment FULL STACK". */
  how?: string | null;
  /** When you hid it. Not set on the ones Herald turned down by itself. */
  hiddenAt?: number | null;
  /** Only on Strider invitations. */
  strider?: StriderForm;
  /** Missing on jobs found before Herald tagged them, until the next start. */
  tags?: JobTags;
  /** The application form or page the posting leads to. */
  form?: { name: string; url: string } | null;
  /** What the page the posting links to takes, once Herald has read it. "email": no form there. */
  applyPage?: "email" | "form";
  /** On LinkedIn, and only through its own Easy Apply. */
  easyApply?: boolean;
  reminder?: Reminder | null;
  /** Emails about it, oldest first. */
  replies?: JobReply[];
  /** Where it stands since you applied. From the emails, or set by you. */
  stage?: ReplyKind | null;
  /** The Gmail conversation your application started. */
  threadId?: string | null;
  flags: PrivacyFlag[];
  sentAt: number | null;
  error: string | null;
}

/** connect: look someone up. react: leave a reaction. message: write to a new connection. */
export type OutreachKind = "connect" | "react" | "message" | "group" | "endorse";

/** One line of the People list. You do it on LinkedIn; Herald only prepares it. */
export interface OutreachItem {
  /** The kind and whom or what it is about, so nothing is listed twice. */
  id: string;
  kind: OutreachKind;
  status: "open" | "done" | "skipped";
  /** The last day it was on the list: "2026-12-22". */
  day: string;
  createdAt: number;
  doneAt: number | null;
  /** Whom it is about, or who wrote the post. Null for groups. */
  person: Pick<Poster, "name" | "headline" | "url"> | null;
  /** Why it is here: the role they posted, how the post starts, the topic. */
  about: string;
  /** The page to open: a profile, a post or a search for groups. */
  url: string;
  /** The connection note or the message, for you to copy. */
  text: string;
  flags: PrivacyFlag[];
  /** The job they posted. A message ticked here counts as sent there too. */
  jobId: string | null;
}

/** Something you did, for the SSI estimate. */
export interface Tick {
  kind: OutreachKind;
  at: number;
}

export interface PeopleList {
  /** The day the list is for. Null: none was made yet. */
  day: string | null;
  items: OutreachItem[];
  /** The last 90 days, and every group you joined. */
  ticks: Tick[];
}

export interface ActivityItem {
  id: string;
  /** "thread": a conversation with a coding agent in T3 Code. */
  kind: "commit" | "pr" | "note" | "thread";
  repo: string | null;
  title: string;
  detail: string;
  url: string | null;
  at: number;
  usedBy: string | null;
  /** Threads only: what is worth sharing from it, in one or two sentences. Null: nothing. */
  takeaway?: string | null;
  /** Threads only: the takeaway was looked for. */
  checked?: boolean;
}

/** Posts and articles are searched and drafted apart, each on its own clock. */
export type TaskName =
  | "post"
  | "comment-post"
  | "comment-article"
  | "jobs"
  /** Application emails and messages for the best open matches. Runs when asked, and ends every job scan. */
  | "applications"
  /** New invitations on Strider, and what became of the ones already here. */
  | "strider"
  /** Reads the emails about jobs you applied to. */
  | "mail"
  /** Looks for people who accepted your connection request, when a reminder waits for one. */
  | "connections"
  /** Tags the jobs already in the list. Runs when asked. */
  | "tags"
  /** Reads your own LinkedIn pages for the SSI estimate. Weekly, once you ran it yourself. */
  | "ssi"
  /** Makes today's People list from what the other tasks already read. */
  | "people"
  | "activity";

/** How far a running task is. `total` is 1 to 100; `step` says what is happening in words. */
export interface Progress {
  done: number;
  total: number;
  step: string;
}

export interface TaskState {
  last: number | null;
  next: number | null;
  running: boolean;
  message: string | null;
  ok: boolean | null;
  progress?: Progress | null;
}

export interface Run {
  id: string;
  task: TaskName | "publish";
  startedAt: number;
  finishedAt: number | null;
  ok: boolean | null;
  message: string;
}

export interface Cv {
  id: string;
  name: string;
  lang: "en" | "pt";
  /** File name inside data/cvs. A PDF when Drive could convert it. */
  file: string;
  driveId: string | null;
}

export interface RepoSource {
  path: string;
  label: string;
}

/** How Herald looks for one kind of conversation. */
export interface EngageSettings {
  everyDays: number;
  topics: string[];
  avoid: string[];
  /** Only answer where this many people have commented, so there is a conversation to join. */
  minComments: number;
  maxAgeDays: number;
  /** LinkedIn pages to start from: "company/nvidia-ai", "newsletters/…", or a person's post. */
  follow: string[];
}

export interface Settings {
  autoLockMinutes: number;
  profile: {
    name: string;
    headline: string;
    about: string;
    voice: string;
    /** Closes every application email: name, links, phone if you want one. */
    signature: string;
    contact: Contact;
    /** File name in data/profile, shown on image cards. Null: initials. */
    photo: string | null;
  };
  cadence: {
    postDays: number;
    jobsHours: number;
    /** Local hour when drafts are prepared, so they wait for you in the morning. */
    draftHour: number;
  };
  publish: {
    /** After you approve: publish right away, or at the next good slot. */
    mode: "now" | "slot";
    slotHour: number;
    weekdaysOnly: boolean;
  };
  privacy: {
    blockedTerms: string[];
  };
  sources: {
    repos: RepoSource[];
    github: string;
    authors: string[];
    lookbackDays: number;
    /** Conversations with coding agents in T3 Code on this computer. */
    t3: { enabled: boolean; path: string };
  };
  posts: {
    /** Styles that take turns. The one used longest ago goes next. */
    styles: PostStyle[];
  };
  engage: Record<EngageKind, EngageSettings>;
  jobs: {
    /** Plain role names, used by the boards that only take simple words. */
    queries: string[];
    /** LinkedIn search strings, Boolean allowed: senior AND (ai OR llm) NOT intern. */
    searches: string[];
    /** Searches among LinkedIn posts, for openings people announce in the feed. */
    postSearches: string[];
    /** Only postings from the last this many weeks. */
    maxAgeWeeks: number;
    /** Minutes spent reading LinkedIn per scan, listings and posts together. */
    linkedinMinutes: number;
    locations: string[];
    remoteOnly: boolean;
    minScore: number;
    autoDraft: number;
    exclude: string[];
    /** Also search for startups looking for their first engineers. */
    startups: boolean;
    /** Also search for small companies. */
    small: boolean;
    /** Update applied jobs from your Gmail. */
    readMail: boolean;
    sources: Record<Exclude<JobSource, "added">, boolean>;
  };
  strider: {
    everyHours: number;
    answers: SavedAnswer[];
  };
  /** How a new application form starts. Both can be changed while it is open. */
  fill: Pick<FillSession, "auto" | "invent">;
  cvs: Cv[];
  llm: {
    model: string;
    effort: "low" | "medium" | "high";
  };
  notifyByEmail: boolean;
  browserVisible: boolean;
}

export interface Connections {
  linkedin: {
    configured: boolean;
    connected: boolean;
    name: string | null;
    picture: string | null;
    expiresAt: number | null;
  };
  google: {
    configured: boolean;
    connected: boolean;
    email: string | null;
    folderUrl: string | null;
    /** You allowed Herald to read your mail. */
    canRead: boolean;
  };
  browser: {
    signedIn: boolean;
    checkedAt: number | null;
    open: boolean;
    /** A window can be shown here; false on a server. */
    canShow: boolean;
    /** Your everyday Firefox on this computer is signed in to LinkedIn. */
    firefoxSession: boolean;
  };
  /** Strider in the same Firefox, with the same meanings. */
  strider: {
    signedIn: boolean;
    checkedAt: number | null;
    open: boolean;
    firefoxSession: boolean;
  };
  /** Work at a Startup, Y Combinator's job site, in the same Firefox. */
  yc: {
    signedIn: boolean;
    checkedAt: number | null;
    open: boolean;
  };
  t3: {
    found: boolean;
    path: string;
    threads: number;
  };
  sync: {
    /** Last time `bun run sync` sent your work from your computer. */
    lastAt: number | null;
    detail: string | null;
  };
  llm: {
    mode: "api" | "cli" | "none";
    detail: string;
  };
}

export interface Snapshot {
  settings: Settings;
  posts: Post[];
  engagements: Engagement[];
  /** Conversations searches found that you can still join, best and newest finds first. */
  conversations: Record<EngageKind, Target[]>;
  jobs: Job[];
  runs: Run[];
  tasks: Record<TaskName, TaskState>;
  connections: Connections;
  ssi: SsiState;
  people: PeopleList;
  /** The form being filled in, if one is open. */
  filling: FillSession | null;
}

export const TOPIC_LABEL: Record<PostTopic, string> = {
  learned: "Something I learned",
  built: "Something I built",
  awareness: "Worth knowing",
};

export const STYLES: Record<PostStyle, { name: string; look: string; writing: string }> = {
  signal: {
    name: "Signal",
    look: "Clean blue card with points, code or steps",
    writing: "A clear lesson, plainly told",
  },
  terminal: {
    name: "Terminal",
    look: "Green on black, a session you can read",
    writing: "A build log: what I ran, what broke, what fixed it",
  },
  essay: {
    name: "Essay",
    look: "Magazine cover in a dark serif",
    writing: "A short story that opens in the middle of the scene",
  },
  poster: {
    name: "Poster",
    look: "One statement in giant letters",
    writing: "A blunt opinion in one-line paragraphs",
  },
  blueprint: {
    name: "Blueprint",
    look: "Technical drawing of how the parts connect",
    writing: "A numbered teardown of how it works",
  },
  chalk: {
    name: "Chalkboard",
    look: "Handwriting and arrows on a dark board",
    writing: "Explained to a friend, with one analogy",
  },
  numbers: {
    name: "Numbers",
    look: "One huge figure over a bar chart",
    writing: "Starts from a number, then says what it means",
  },
  dialogue: {
    name: "Dialogue",
    look: "A conversation in large speech blocks",
    writing: "Questions people ask, answered straight",
  },
};
export const STYLE_NAMES = Object.keys(STYLES) as PostStyle[];

/** Networks like Turing, read as a step of their own. */
export const TALENT = ["micro1", "mercor", "arc", "alignerr", "braintrust"] as const;
export type TalentSource = (typeof TALENT)[number];

export const SOURCE_LABEL: Record<JobSource, string> = {
  linkedin: "LinkedIn Jobs",
  "linkedin-posts": "LinkedIn posts",
  hn: "HN Who's hiring",
  remotive: "Remotive",
  remoteok: "Remote OK",
  himalayas: "Himalayas",
  jobicy: "Jobicy",
  weworkremotely: "We Work Remotely",
  workingnomads: "Working Nomads",
  getonbrd: "Get on Board",
  arbeitnow: "Arbeitnow",
  yc: "YC startups",
  micro1: "micro1",
  mercor: "Mercor",
  arc: "Arc.dev",
  alignerr: "Alignerr",
  braintrust: "Braintrust",
  added: "Added by you",
  strider: "Strider",
};

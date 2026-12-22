import { z } from "zod";
import { sameQuestions } from "../core/form.ts";
import type {
  ExperienceId,
  FormAnswer,
  FormQuestion,
  FormQuestionType,
  StriderForm,
} from "../core/types.ts";
import { htmlToText } from "./jobs.ts";

/**
 * Strider's own interface, the one its website uses: there is no public one. Everything here goes
 * through a `StriderCall`, which main.ts fills with Herald's signed-in Firefox and the tests with
 * a made-up Strider. What comes back is checked before use, so a change on their side stops the
 * work with a reason instead of sending something wrong.
 */
export type StriderCall = (
  method: "GET" | "PATCH" | "POST",
  path: string,
  body?: unknown,
) => Promise<{ status: number; json: unknown }>;

export class StriderError extends Error {
  override name = "StriderError";
}
/** The session ended: nothing works until you sign in again. */
export class StriderSignedOut extends StriderError {
  override name = "StriderSignedOut";
}
/** The invitation can no longer be answered: it expired, was closed or was turned down. */
export class StriderClosed extends StriderError {
  override name = "StriderClosed";
}
/** Strider needs something Herald leaves to you, and says no until it is done. */
export class StriderBlocked extends StriderError {
  override name = "StriderBlocked";
}
/** The questions are not the ones you approved answers to. */
export class StriderChanged extends StriderError {
  override name = "StriderChanged";
  constructor(readonly invitation: Invitation) {
    super("Strider changed the questions. Check the answers and approve again.");
  }
}

export const invitationUrl = (id: string) => `https://app.onstrider.com/job-opportunities/${id}`;

const key = z.union([z.string().min(1), z.number()]);
const time = z
  .string()
  .nullish()
  .transform((value) => (value ? Date.parse(value) || null : null));
const words = z
  .string()
  .nullish()
  .transform((value) => value ?? "");
const labels = z
  .array(z.object({ label: words }))
  .nullish()
  .transform((list) => (list ?? []).map((item) => item.label).filter(Boolean));

const profileShape = z.object({
  profile: z.object({
    id: key,
    fulfillment: z.object({ percentage: z.number() }),
    experiencesHistory: z.array(
      z.object({
        id: key,
        title: words,
        experienceOrganization: z.object({ name: words }).nullish(),
        startDate: time,
        endDate: time,
      }),
    ),
  }),
});

const listShape = z.array(
  z.object({ id: key, status: z.string(), deadlineAt: time, createdAt: time }),
);

const invitationShape = z.object({
  id: key,
  status: z.string(),
  createdAt: time,
  deadlineAt: time,
  firstViewedAt: time,
  startedFillingAt: time,
  submittedAt: time,
  declinedAt: time,
  screening: z.object({
    id: key,
    questions: z.array(
      z.object({
        title: z.string(),
        description: words,
        // Kept as it comes: a kind Herald does not know blocks the form, not the whole check.
        type: z.string(),
        required: z.boolean().nullish(),
        workExperienceRequired: z.boolean().nullish(),
      }),
    ),
  }),
  screeningAnswers: z
    .array(
      z.object({
        value: z.union([z.string(), z.number()]).nullish(),
        linkedWorkExperienceIds: z.array(key).nullish(),
      }),
    )
    .nullish(),
  profileImprovements: z.unknown(),
  englishCheck: z.object({ status: z.string().nullish() }).nullish(),
  payRateWarning: z
    .object({
      minimumPayRate: z.number().nullish(),
      maximumPayRate: z.number().nullish(),
      candidateMinimumPayRate: z.number().nullish(),
      paymentModel: z.string().nullish(),
    })
    .nullish(),
  jobDescription: z.object({
    title: words,
    companyName: words,
    engagementType: words,
    projectDescription: words,
    detailedRequirements: words,
    winCriteria: words,
    benefits: words,
    publicNotes: words,
    minimumEnglishLevel: words,
    minimumYearsOfExperience: z.union([z.string(), z.number()]).nullish(),
    requiredSkills: labels,
    processSteps: z
      .array(z.object({ name: words, timing: words }))
      .nullish()
      .transform((list) => list ?? []),
  }),
});

type RawInvitation = z.infer<typeof invitationShape>;

export interface StriderProfile {
  id: ExperienceId;
  complete: boolean;
  experiences: StriderForm["experiences"];
}

export interface Invitation {
  id: string;
  status: string;
  createdAt: number | null;
  deadline: number | null;
  title: string;
  company: string;
  description: string;
  screeningId: string | number;
  questions: FormQuestion[];
  answers: Pick<FormAnswer, "value" | "experiences">[] | null;
  viewed: boolean;
  started: boolean;
  /** Sent, by Herald or by you on their site. */
  submitted: boolean;
  /** Waiting for an answer that Strider still takes. */
  open: boolean;
  blocked: string | null;
  note: string | null;
}

const TYPES: FormQuestionType[] = ["boolean", "numeric", "short_text", "long_text"];
const OPEN = new Set(["received", "pending"]);
const CLOSED = new Set(["not_interested", "not_picked", "expired", "closed"]);

function read<T>(shape: z.ZodType<T>, what: string, answer: { status: number; json: unknown }): T {
  if (answer.status < 200 || answer.status > 299)
    throw new StriderError(`Strider answered ${answer.status} when asked for ${what}`);
  const parsed = shape.safeParse(answer.json);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new StriderError(
    `Strider changed how it sends ${what} (${issue?.path.join(".") || "all of it"}: ${issue?.message})`,
  );
}

const month = (at: number | null) =>
  at === null
    ? "now"
    : new Date(at).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });

export async function readProfile(call: StriderCall): Promise<StriderProfile> {
  const { profile } = read(profileShape, "your profile", await call("GET", "profile"));
  return {
    id: profile.id,
    complete: profile.fulfillment.percentage >= 100,
    experiences: profile.experiencesHistory.map((item) => ({
      id: item.id,
      label: `${[item.title, item.experienceOrganization?.name].filter(Boolean).join(" at ") || "Untitled"}${item.startDate ? ` (${month(item.startDate)} to ${month(item.endDate)})` : ""}`,
    })),
  };
}

/** Every invitation, answered or not, in short. */
export async function listInvitations(call: StriderCall, profile: StriderProfile) {
  const list = read(
    listShape,
    "your invitations",
    await call("GET", `profile/${profile.id}/job-opportunities`),
  );
  return list.map((item) => ({
    id: String(item.id),
    status: item.status,
    open: OPEN.has(item.status) && (item.deadlineAt === null || item.deadlineAt > Date.now()),
  }));
}

const money = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

function payNote({ payRateWarning: pay }: RawInvitation): string | null {
  if (!pay) return null;
  const { minimumPayRate: low, maximumPayRate: high, candidateMinimumPayRate: yours } = pay;
  const range = [low, high].filter((value) => typeof value === "number").map(money);
  const per = pay.paymentModel === "hourly" ? " an hour" : pay.paymentModel ? " a month" : "";
  return `Strider warns that the pay is below your minimum${
    range.length
      ? `: $${[...new Set(range)].join(" to $")}${per}${typeof yours === "number" ? `, and your minimum is $${money(yours)}` : ""}`
      : ""
  }.`;
}

function describe({ jobDescription: job }: RawInvitation): string {
  const part = (heading: string, html: string) => {
    const text = htmlToText(html);
    return text && `${heading}\n${text}`;
  };
  const facts = [
    job.engagementType && `Engagement: ${job.engagementType.replaceAll("_", " ")}`,
    job.minimumYearsOfExperience && `Experience: ${job.minimumYearsOfExperience} years or more`,
    job.minimumEnglishLevel && `English: ${job.minimumEnglishLevel}`,
    job.requiredSkills.length && `Skills: ${job.requiredSkills.join(", ")}`,
  ].filter(Boolean);
  const steps = job.processSteps.map(
    (step, index) => `${index + 1}. ${step.name}${step.timing ? ` (${step.timing})` : ""}`,
  );
  return [
    facts.join("\n"),
    part("About the project", job.projectDescription),
    part("What they ask for", job.detailedRequirements),
    part("What success looks like", job.winCriteria),
    part("Benefits", job.benefits),
    part("Notes", job.publicNotes),
    steps.length ? `Hiring process\n${steps.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const IMPROVE =
  "Strider wants you to improve your profile for this one first. Open it on Strider and finish it there.";

export async function readInvitation(
  call: StriderCall,
  profile: StriderProfile,
  id: string,
): Promise<Invitation> {
  const raw = read(
    invitationShape,
    "an invitation",
    await call("GET", `profile/${profile.id}/job-opportunities/${encodeURIComponent(id)}`),
  );
  const strange = raw.screening.questions.find(
    (question) => !TYPES.includes(question.type as FormQuestionType),
  );
  return {
    id: String(raw.id),
    status: raw.status,
    createdAt: raw.createdAt,
    deadline: raw.deadlineAt,
    title: raw.jobDescription.title,
    company: raw.jobDescription.companyName,
    description: describe(raw),
    screeningId: raw.screening.id,
    questions: raw.screening.questions.map((question) => ({
      title: question.title.trim(),
      description: question.description.trim(),
      type: question.type as FormQuestionType,
      required: question.required !== false,
      needsExperience: question.workExperienceRequired === true,
    })),
    answers:
      raw.screeningAnswers?.map((answer) => ({
        value: answer.value ?? null,
        experiences: answer.linkedWorkExperienceIds ?? [],
      })) ?? null,
    viewed: raw.firstViewedAt !== null,
    started: raw.startedFillingAt !== null,
    submitted:
      raw.submittedAt !== null ||
      (raw.declinedAt === null && !OPEN.has(raw.status) && !CLOSED.has(raw.status)),
    open: OPEN.has(raw.status) && raw.submittedAt === null && raw.declinedAt === null,
    blocked: strange
      ? `Herald does not know this kind of question yet: “${clip(strange.title)}”. Fill this one in on Strider.`
      : raw.profileImprovements
        ? IMPROVE
        : raw.englishCheck?.status === "expired"
          ? "Your English video on Strider expired. Record a new one there first."
          : !profile.complete
            ? "Your Strider profile is not complete. Finish it there first."
            : null,
    note:
      [
        payNote(raw),
        raw.englishCheck?.status === "missing" &&
          "Strider has no English video of you yet and may ask for one later.",
      ]
        .filter(Boolean)
        .join(" ") || null,
  };
}

const clip = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);

const same = (a: Pick<FormAnswer, "value" | "experiences">, b: typeof a) =>
  String(a.value ?? "").trim() === String(b.value ?? "").trim() &&
  a.experiences.length === b.experiences.length &&
  a.experiences.every((id) => b.experiences.some((other) => String(other) === String(id)));

/**
 * Sends the form you approved: the same steps as Strider's own page, each checked before the next.
 * The invitation is read first, so one that was already sent is never sent twice, and read again
 * after the answers are saved, so what goes out is what you approved.
 */
export async function submitForm(
  call: StriderCall,
  form: StriderForm,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<"sent" | "already"> {
  const profile = await readProfile(call);
  const look = () => readInvitation(call, profile, form.invitation);
  const before = await look();
  if (before.submitted) return "already";
  if (!before.open || (before.deadline !== null && before.deadline <= Date.now()))
    throw new StriderClosed("This invitation is closed. Strider no longer takes an answer.");
  if (!sameQuestions(before.questions, form.questions)) throw new StriderChanged(before);
  if (before.blocked) throw new StriderBlocked(before.blocked);

  const base = `profile/${profile.id}/screening-assignments/${before.screeningId}`;
  // Strider's page notes these two when a form is opened. Neither is worth stopping for.
  if (!before.viewed) await call("PATCH", `${base}/views`);
  if (!before.started) await call("PATCH", `${base}/fills`);

  const saved = await call("PATCH", `${base}/answers`, {
    answers: form.answers.map(({ value, experiences }) => ({
      value,
      linkedWorkExperienceIds: experiences,
    })),
  });
  if (saved.status === 409) {
    const now = await look();
    if (now.submitted) return "already";
    throw new StriderChanged(now);
  }
  if (saved.status < 200 || saved.status > 299)
    throw new StriderError(`Strider did not take the answers (${saved.status}). Nothing was sent.`);

  const filled = await look();
  if (filled.submitted) return "already";
  if (!sameQuestions(filled.questions, form.questions)) throw new StriderChanged(filled);
  if (
    filled.answers?.length !== form.answers.length ||
    !form.answers.every((answer, index) => same(answer, filled.answers![index]!))
  )
    throw new StriderError("Strider saved something other than your answers. Nothing was sent.");
  if (filled.blocked) throw new StriderBlocked(filled.blocked);

  // From here the application may be out even when the answer gets lost, so Strider is asked
  // whether it has it rather than sending it again.
  const sent = await call("POST", `${base}/submissions`).catch((error: unknown) => {
    if (error instanceof StriderSignedOut) throw error;
    return null;
  });
  // A refusal is an answer. Only silence, or a yes that does not show yet, is worth waiting out.
  const refused = sent !== null && (sent.status < 200 || sent.status > 299);
  for (const pause of refused ? [0] : [0, 2_000, 5_000]) {
    if (pause) await wait(pause);
    const after = await look().catch(() => null);
    if (after?.submitted) return "sent";
  }
  throw new StriderError(
    refused
      ? `Strider did not take the application (${sent.status}). Your answers are saved there; open it on Strider to see why.`
      : "Strider did not confirm the application. Look at it on Strider before you try again.",
  );
}

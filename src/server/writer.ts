import { isPersonal } from "../core/fill.ts";
import { fitText } from "../core/form.ts";
import type { WrittenAnswer } from "../core/types.ts";
import { cvTexts } from "./cv.ts";
import type { Llm } from "./llm.ts";
import { answerPrompt, answerSchema, type AskedText } from "./prompts.ts";
import type { Store } from "./store.ts";
import { TaskError } from "./errors.ts";

/**
 * Writes the answer to one text question of an application form, because you asked for it. What you
 * typed in the field so far is what it builds on. It comes back for you to read; nothing is filled in.
 */
export async function writeAnswer(
  { store, llm }: { store: Store; llm: Llm },
  asked: AskedText,
): Promise<WrittenAnswer> {
  // The same promise as everywhere: these questions, and what you say about them, stay here.
  if (isPersonal({ label: asked.question, type: "text", hint: asked.hint }))
    throw new TaskError("This one is yours to answer. Herald does not send it to Claude");
  const settings = await store.settings();
  const { text, check } = await llm.ask({
    ...answerPrompt(settings, await cvTexts(settings), asked),
    schema: answerSchema,
    model: settings.llm.model,
    effort: settings.llm.effort,
    label: "form answer",
  });
  const plain = asked.long ? text.trim() : text.replace(/\s+/g, " ").trim();
  return { text: asked.limit ? fitText(plain, asked.limit) : plain, check: check.trim() };
}

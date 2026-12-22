import { LoaderCircle, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WrittenAnswer } from "@core/types.ts";
import { api, report } from "../lib/data.ts";
import { Button } from "./kit.tsx";

/** Said once above the questions of a form. */
export const WRITE_HINT =
  "“Write it for me” drafts the answer to a text question. Type a few words first and it builds on them.";

/**
 * Claude writes one text answer when you press the button. The text goes in the field for you to
 * read and change, and what was there comes back with Undo.
 */
export function useWriter({
  value,
  path,
  body,
  onText,
  onBusy,
}: {
  value: string;
  path: string;
  body: object;
  onText: (text: string) => void;
  /** Counts the answers being written, so a form is not approved halfway. */
  onBusy: (change: 1 | -1) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<(WrittenAnswer & { before: string }) | null>(null);
  // The form may have changed around it by the time the answer is there.
  const put = useRef(onText);
  useLayoutEffect(() => {
    put.current = onText;
  });
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);

  const wrote = Boolean(got?.text) && got?.text === value;
  const write = async () => {
    setBusy(true);
    onBusy(1);
    try {
      const answer = await api<WrittenAnswer>(path, { ...body, notes: value });
      if (shown.current) {
        setGot({ ...answer, before: value });
        if (answer.text) put.current(answer.text);
      }
    } catch (error) {
      report(error);
    }
    setBusy(false);
    onBusy(-1);
  };
  const button = (
    <span className="flex items-center">
      {wrote && !busy && got?.before && (
        <Button size="sm" variant="ghost" onClick={() => put.current(got.before)}>
          <Undo2 /> Undo
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void write()}>
        {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
        {busy ? "Writing…" : value.trim() ? "Rewrite it" : "Write it for me"}
      </Button>
    </span>
  );
  // Without a text it says what to type, until something is typed.
  const check = got?.check && (wrote || (!got.text && got.before === value)) ? got.check : "";
  const note = check && !busy && (
    <p role="status" className="mt-2 rounded-lg bg-warn-wash px-3 py-2 text-13">
      {check}
    </p>
  );
  return { busy, wrote, button, note };
}

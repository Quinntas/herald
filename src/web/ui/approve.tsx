import { CalendarClock, Send, Zap } from "lucide-react";
import { useState } from "react";
import { useNow } from "../lib/hooks.ts";
import type { Settings } from "@core/types.ts";
import { dateTime } from "./bits.tsx";
import { Button, cx, Dialog, Input } from "./kit.tsx";

/** The same rule the server uses: the next slot hour, skipping weekends when asked to. */
export function nextSlot(from: number, publish: Settings["publish"]): number {
  const date = new Date(from);
  date.setMinutes(0, 0, 0);
  date.setHours(publish.slotHour);
  if (date.getTime() <= from) date.setDate(date.getDate() + 1);
  while (publish.weekdaysOnly && (date.getDay() === 0 || date.getDay() === 6))
    date.setDate(date.getDate() + 1);
  return date.getTime();
}

const local = (time: number) => {
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
};

export type When = "now" | "slot" | number;

/**
 * Approving is the one step that sends something out under your name, so it gets a moment of its
 * own: when it goes, in plain words, and a single button that says exactly that.
 */
export function ApproveDialog({
  open,
  onClose,
  onApprove,
  publish,
  what,
  custom = false,
  note,
}: {
  open: boolean;
  onClose: () => void;
  onApprove: (when: When) => Promise<boolean>;
  publish: Settings["publish"];
  what: string;
  custom?: boolean;
  note?: string;
}) {
  const now = useNow();
  const slot = nextSlot(now, publish);
  const [choice, setChoice] = useState<"now" | "slot" | "pick">(publish.mode);
  const [picked, setPicked] = useState(() => local(slot + 86_400_000));
  const [busy, setBusy] = useState(false);
  const pickedTime = new Date(picked).getTime();
  const options = [
    { value: "now" as const, icon: Zap, title: "Right now", detail: "Goes out within a minute." },
    { value: "slot" as const, icon: Send, title: "Next good slot", detail: dateTime(slot) },
    ...(custom
      ? [
          {
            value: "pick" as const,
            icon: CalendarClock,
            title: "Pick a time",
            detail: "Any time in the next month.",
          },
        ]
      : []),
  ];
  const submit = async () => {
    const when: When = choice === "pick" ? pickedTime : choice;
    if (choice === "pick" && !(pickedTime > Date.now())) return;
    setBusy(true);
    const ok = await onApprove(when);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Approve ${what}`}
      note={note}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            {choice === "now" ? `Publish ${what} now` : "Schedule it"}
          </Button>
        </>
      }
    >
      <div role="radiogroup" aria-label="When" className="space-y-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={choice === option.value}
            aria-label={option.title}
            onClick={() => setChoice(option.value)}
            className={cx(
              "flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors duration-75",
              choice === option.value ? "border-accent bg-accent-wash/60" : "hover:bg-sunken",
            )}
          >
            <option.icon
              className={cx(
                "size-4 shrink-0",
                choice === option.value ? "text-accent-ink" : "text-soft",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{option.title}</span>
              <span className="block truncate text-13 text-soft">{option.detail}</span>
            </span>
          </button>
        ))}
        {choice === "pick" && (
          <Input
            type="datetime-local"
            aria-label="Publish at"
            value={picked}
            min={local(now)}
            onChange={(event) => setPicked(event.target.value)}
          />
        )}
      </div>
    </Dialog>
  );
}

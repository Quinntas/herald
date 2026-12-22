import { clsx, type ClassValue } from "clsx";
import { ChevronDown, X } from "lucide-react";
import { Dialog as RadixDialog, Select as RadixSelect, Tooltip as RadixTooltip } from "radix-ui";
import { useId, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";

export const cx = (...values: ClassValue[]) => twMerge(clsx(values));

const VARIANTS = {
  primary: "bg-accent text-on-accent hover:brightness-110 font-medium",
  plain: "border border-line-strong/70 bg-panel text-ink hover:bg-sunken",
  ghost: "text-soft hover:bg-sunken hover:text-ink",
  danger: "bg-bad-wash text-bad hover:brightness-110 font-medium",
};

export function Button({
  variant = "plain",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof VARIANTS; size?: "sm" | "md" | "icon" }) {
  return (
    <button
      type="button"
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg whitespace-nowrap transition-[background-color,filter,color] duration-100 disabled:opacity-45 [&_svg]:size-4",
        size === "md" && "h-9 px-3.5 max-md:h-11",
        size === "sm" && "h-8 px-2.5 text-13 max-md:h-10",
        size === "icon" && "size-9 max-md:size-11",
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Page({
  title,
  lead,
  actions,
  children,
  fill = false,
}: {
  title: string;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** On a wide screen, exactly as tall as the window, for pages whose columns scroll by themselves. */
  fill?: boolean;
}) {
  return (
    <div
      className={cx(
        "mx-auto w-full max-w-[1180px] px-5 pt-6 pb-16 max-md:px-4 max-md:pt-4 max-md:pb-28 lg:px-10 lg:pt-9",
        fill && "lg:flex lg:h-full lg:min-h-160 lg:flex-col lg:pb-6",
      )}
    >
      <header className="mb-7 flex min-h-9 flex-wrap items-start justify-between gap-x-6 gap-y-3 max-md:mb-5">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {lead && <p className="mt-0.5 max-w-[62ch] text-soft">{lead}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Panel({
  title,
  aside,
  children,
  className,
  flush = false,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section
      className={cx("min-w-0 rounded-2xl border bg-panel", !flush && "p-5 max-md:p-4", className)}
    >
      {title && (
        <div
          className={cx(
            "mb-4 flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-0.5",
            flush && "mb-0 px-5 pt-5 pb-3 max-md:px-4",
          )}
        >
          <h2 className="min-w-0 truncate font-medium">{title}</h2>
          {aside && <div className="text-13 text-soft">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  children,
  note,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-13 text-soft">{label}</div>
      <div className="mt-1 truncate text-2xl font-medium tracking-tight max-md:text-xl">
        {children}
      </div>
      {note && <div className="mt-0.5 text-13 text-faint">{note}</div>}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-xl bg-sunken text-soft [&_svg]:size-5">
        {icon}
      </div>
      <div className="font-medium">{title}</div>
      {children && <p className="mt-1 max-w-[44ch] text-soft">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Pill({
  tone = "quiet",
  children,
}: {
  tone?: "quiet" | "accent" | "warn" | "bad" | "good";
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-2xs font-medium whitespace-nowrap [&_svg]:size-3",
        tone === "quiet" && "bg-sunken text-soft",
        tone === "accent" && "bg-accent-wash text-accent-ink",
        tone === "warn" && "bg-warn-wash text-warn",
        tone === "bad" && "bg-bad-wash text-bad",
        tone === "good" && "bg-good-wash text-good",
      )}
    >
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx("inline-flex rounded-lg bg-sunken p-0.5", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            "h-8 flex-1 rounded-md px-3 text-13 whitespace-nowrap text-soft max-md:h-10",
            option.value === value
              ? "bg-panel text-ink shadow-[0_0_0_1px_var(--line-strong)]"
              : "hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  note,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 animate-fade bg-black/50" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className={cx(
            "fixed z-50 flex max-h-[88dvh] flex-col border bg-raised shadow-(--shadow) outline-none",
            "max-md:inset-x-0 max-md:bottom-0 max-md:animate-sheet max-md:rounded-t-2xl max-md:pb-[env(safe-area-inset-bottom)]",
            "md:top-1/2 md:left-1/2 md:w-[min(92vw,460px)] md:-translate-x-1/2 md:-translate-y-1/2 md:animate-pop md:rounded-2xl",
            wide && "md:w-[min(94vw,680px)]",
          )}
        >
          <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
            <div className="min-w-0">
              <RadixDialog.Title className="text-base font-semibold tracking-tight">
                {title}
              </RadixDialog.Title>
              {note && <p className="mt-0.5 text-13 text-soft">{note}</p>}
            </div>
            <RadixDialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close" className="-mt-1.5 -mr-2">
                <X />
              </Button>
            </RadixDialog.Close>
          </div>
          <div className="scroll min-h-0 flex-1 px-5 pt-1 pb-5">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t px-5 py-3.5">{footer}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Confirm({
  open,
  title,
  children,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Keep</Button>
          <Button
            variant="danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {action}
          </Button>
        </>
      }
    >
      <div className="text-soft">{children}</div>
    </Dialog>
  );
}

const FIELD =
  "h-10 w-full rounded-lg border border-line-strong/70 bg-bg px-3 text-ink outline-none placeholder:text-faint focus:border-accent max-md:h-11 max-md:text-base";

export const Input = ({ className, ...props }: ComponentProps<"input">) => (
  <input className={cx(FIELD, className)} autoComplete="off" {...props} />
);

export const Textarea = ({ className, ...props }: ComponentProps<"textarea">) => (
  <textarea
    className={cx(
      "w-full resize-y rounded-lg border border-line-strong/70 bg-bg px-3 py-2.5 text-ink outline-none placeholder:text-faint focus:border-accent max-md:text-base",
      className,
    )}
    {...props}
  />
);

/** A list of short words or phrases: type and press Enter to add, click × to drop. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder,
  prefix = "",
}: {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  prefix?: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const parts = draft
      .split(/[,\n]/)
      .map((part) => part.trim().replace(prefix ? new RegExp(`^\\${prefix}+`) : /^$/, ""))
      .filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])]);
    setDraft("");
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      add();
    } else if (event.key === "Backspace" && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  return (
    <div className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-lg border border-line-strong/70 bg-bg px-2 py-1.5 focus-within:border-accent">
      {value.map((item) => (
        <span
          key={item}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-sunken pr-1 pl-2 text-13"
        >
          {prefix}
          {item}
          <button
            type="button"
            aria-label={`Remove ${item}`}
            onClick={() => onChange(value.filter((other) => other !== item))}
            className="grid size-5 place-items-center rounded text-faint hover:bg-line hover:text-ink"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKey}
        onBlur={add}
        placeholder={value.length ? "" : placeholder}
        autoComplete="off"
        className="h-7 min-w-24 flex-1 bg-transparent px-1 text-ink outline-none placeholder:text-faint"
      />
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-13 font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <p className="mt-1.5 text-13 text-faint">{hint}</p>}
    </div>
  );
}

export function Select<T extends string>({
  id,
  value,
  options,
  onChange,
  label,
  className,
}: {
  id?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label?: string;
  className?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={(next) => onChange(next as T)}>
      <RadixSelect.Trigger
        id={id}
        aria-label={label}
        className={cx(
          FIELD,
          "flex items-center justify-between gap-2 text-left whitespace-nowrap",
          className,
        )}
      >
        <span className="truncate">
          <RadixSelect.Value />
        </span>
        <RadixSelect.Icon>
          <ChevronDown className="size-4 text-faint" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={6}
          className="z-60 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) animate-pop overflow-hidden rounded-xl border bg-raised p-1 shadow-(--shadow)"
        >
          <RadixSelect.Viewport>
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex h-9 cursor-pointer items-center rounded-lg px-2.5 outline-none select-none data-highlighted:bg-sunken data-[state=checked]:font-medium data-[state=checked]:text-accent-ink max-md:h-11"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-100",
        checked ? "bg-accent" : "bg-line-strong",
      )}
    >
      <span
        className={cx(
          "absolute top-1 left-1 size-4 rounded-full bg-white transition-transform duration-100",
          checked && "translate-x-4",
        )}
      />
    </button>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => ReactNode;
  onChange: (value: number) => void;
  hint?: ReactNode;
}) {
  const id = useId();
  const fill = max > min ? ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-13 text-soft">
          {label}
        </label>
        <span className="tab shrink-0 font-medium">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        className="range mt-1 block w-full max-md:h-9"
        style={{ "--fill": `${fill}%` } as React.CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {hint && <p className="text-13 text-faint">{hint}</p>}
    </div>
  );
}

export function Tip({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          sideOffset={6}
          collisionPadding={8}
          className="z-70 max-w-64 animate-fade rounded-lg border bg-raised px-2.5 py-1.5 text-13 shadow-(--shadow)"
        >
          {text}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
export const TipProvider = RadixTooltip.Provider;

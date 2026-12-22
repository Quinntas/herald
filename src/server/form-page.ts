import type { FillType } from "../core/types.ts";

/**
 * Reads the form on a page the way a person sees it. Fields nobody can see are left out: they are
 * traps for robots, and an answer in one gets an application thrown away.
 */

export interface RawField {
  /** Written on the element as `data-herald`, to find it again. */
  ref: string;
  type: FillType;
  label: string;
  hint: string;
  required: boolean;
  options: string[];
  /** What it holds now: a text, or the options chosen. For a file, its name. */
  value: string[];
  limit: number | null;
  autocomplete: string;
  /** How it is answered: typed in, picked from a native list, clicked, or searched. */
  how: "type" | "select" | "click" | "search" | "file";
  /** The page marks it as wrong. */
  invalid: boolean;
}
export interface RawForm {
  fields: RawField[];
  buttons: { ref: string; label: string; sends: boolean }[];
  /** What the page shows in words, for the posting and for a confirmation. */
  text: string;
  alerts: string[];
  lang: string;
  /** The whole page, behind any window over it: its words and the addresses it links to. */
  whole: { text: string; mail: { href: string; label: string }[] };
}

/** Runs in the page, so everything it uses is inside. `stamp` starts each ref. */
export function readForm(stamp: string): RawForm {
  type Box = HTMLInputElement;
  const everything = (root: ParentNode): Element[] =>
    [...root.querySelectorAll("*")].flatMap((item) =>
      item.shadowRoot ? [item, ...everything(item.shadowRoot)] : [item],
    );
  const parentOf = (item: Element): Element | null =>
    item.parentElement ?? ((item.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
  const squeeze = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

  const visible = (item: Element): boolean => {
    if (!item.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = item.getBoundingClientRect();
    if (box.width < 3 || box.height < 3) return false;
    let right = box.right;
    let bottom = box.bottom;
    for (let up: Element | null = item; up; up = parentOf(up)) {
      right += up === item ? 0 : up.scrollLeft;
      bottom += up === item ? 0 : up.scrollTop;
      if (up.getAttribute("aria-hidden") === "true" || up.hasAttribute("inert")) return false;
      if (up !== item && getComputedStyle(up).overflow !== "visible") {
        const outer = up.getBoundingClientRect();
        if (outer.width < 3 || outer.height < 3) return false;
      }
    }
    // Pushed off to the left or above, where no scrolling reaches.
    return right > 0 && bottom > 0;
  };
  const CONTROLS = "input,select,textarea,button,svg,style,script,noscript,[role=listbox],[role=combobox]"; // prettier-ignore
  /** Blocks one under the other are read apart, letters in a line are not. */
  const display = (item: Element) =>
    [...item.children].some((inner) => !getComputedStyle(inner).display.startsWith("inline"))
      ? " "
      : "";
  const wordsOf = (item: Element | null | undefined): string => {
    if (!item) return "";
    const words = (node: Node, hidden: boolean): string =>
      node instanceof Element
        ? (node !== item && node.matches(CONTROLS)) || (!hidden && !node.checkVisibility())
          ? ""
          : [...node.childNodes].map((inner) => words(inner, hidden)).join(display(node))
        : node.nodeType === Node.TEXT_NODE
          ? (node.textContent ?? "")
          : "";
    // "Uploading…" and "Not found" wait hidden beside many labels. A label may be hidden whole.
    return squeeze(words(item, false)) || squeeze(words(item, true));
  };
  const byIds = (item: Element, name: string) =>
    squeeze(
      (item.getAttribute(name) ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => wordsOf((item.getRootNode() as Document | ShadowRoot).getElementById?.(id)))
        .join(" "),
    );

  const all = everything(document);
  // A window over the page is what a person deals with first.
  const over = all
    .filter(
      (item) =>
        (item.matches("dialog[open],[aria-modal=true],[role=dialog]") && visible(item)) || false,
    )
    .filter((item) => item.querySelector("input:not([type=hidden]),select,textarea"))
    .at(-1);
  const scope = over ? [over, ...everything(over)] : all;

  // An element keeps its mark from one reading to the next, whatever its label turns into.
  const root = document.documentElement;
  const taken = new Set<string>();
  const mark = (items: Element[], group = false) => {
    let ref = items[0]?.getAttribute("data-herald")?.split(".")[0] ?? "";
    if (!ref.startsWith(stamp) || taken.has(ref)) {
      const count = Number(root.getAttribute("data-herald-count")) + 1;
      root.setAttribute("data-herald-count", String(count));
      ref = `${stamp}${count}`;
    }
    taken.add(ref);
    items.forEach((item, index) =>
      item.setAttribute("data-herald", group ? `${ref}.${index}` : ref),
    );
    return ref;
  };
  const isControl = (item: Element) =>
    item.matches("input:not([type=hidden]),select,textarea,[role=combobox],[role=radio],[role=checkbox]"); // prettier-ignore

  /** The nearest words around a control that belong to no other control. */
  const nearby = (items: Element[], skip: string[] = []): string => {
    let up = parentOf(items[0] as Element);
    for (let step = 0; up && step < 6; step += 1, up = parentOf(up)) {
      const inside = everything(up).filter((item) => isControl(item) && !items.includes(item));
      if (inside.some(visible)) return "";
      if (!items.every((item) => up?.contains(item))) continue;
      let text = wordsOf(up);
      for (const words of skip) text = text.replace(words, " ");
      text = squeeze(text);
      // "Upload a file" says how, not what.
      if (items[0]?.matches("[type=file]") && GENERIC.test(text)) continue;
      if (/\p{L}/u.test(text)) return text.slice(0, 400);
    }
    return "";
  };
  const GENERIC = /^(or |drag|drop|attach|upload|browse|choose|select( a)? file|click|no file|enter manually|anexar|escolher)/i; // prettier-ignore
  const labelFor = (item: Element): string => {
    const group = item.closest("fieldset,[role=group]");
    const own = [
      squeeze([...((item as Box).labels ?? [])].map(wordsOf).join(" ")),
      byIds(item, "aria-labelledby"),
      squeeze(item.getAttribute("aria-label")),
    ].find(Boolean);
    if (own && !((item as Box).type === "file" && GENERIC.test(own))) return own;
    const around =
      (group && everything(group).filter(isControl).length === 1
        ? wordsOf(group.querySelector("legend")) || byIds(group, "aria-labelledby")
        : "") || nearby([item], own ? [own] : []);
    return (
      around ||
      own ||
      squeeze(item.getAttribute("placeholder")) ||
      squeeze(item.getAttribute("title")) ||
      squeeze((item.getAttribute("name") ?? "").replace(/[_\-.[\]]+/g, " "))
    );
  };
  const optionOf = (item: Element): string =>
    squeeze([...((item as Box).labels ?? [])].map(wordsOf).join(" ")) ||
    byIds(item, "aria-labelledby") ||
    squeeze(item.getAttribute("aria-label")) ||
    wordsOf(item) ||
    (parentOf(item)?.querySelectorAll("input").length === 1 ? wordsOf(parentOf(item)) : "") ||
    squeeze((item as Box).value);
  const groupLabel = (items: Element[]): string => {
    let up: Element | null = parentOf(items[0] as Element);
    while (up && !items.every((item) => up?.contains(item))) up = parentOf(up);
    const box = up?.closest("fieldset,[role=radiogroup],[role=group]");
    // A group around several questions names none of them.
    const own = box && everything(box).filter((item) => isControl(item) && visible(item)).every((item) => items.includes(item)); // prettier-ignore
    return (
      (own &&
        (byIds(box, "aria-labelledby") ||
          wordsOf(box.querySelector("legend")) ||
          squeeze(box.getAttribute("aria-label")))) ||
      nearby(items, items.map(optionOf))
    );
  };
  const REQUIRED = /[*✱]|\((required|obrigat[oó]ri[oa])\)|\brequired$/i;
  const needed = (item: Element, label: string) =>
    (item as Box).required === true ||
    item.getAttribute("aria-required") === "true" ||
    item.closest("[role=radiogroup],[role=group]")?.getAttribute("aria-required") === "true" ||
    REQUIRED.test(label);
  const wrong = (item: Element) => item.getAttribute("aria-invalid") === "true";
  const on = (item: Element) =>
    (item as Box).checked === true ||
    item.getAttribute("aria-checked") === "true" ||
    item.getAttribute("aria-pressed") === "true";
  /** Radio buttons and boxes are often drawn by their label, with the real one see-through. */
  const reachable = (item: Element) =>
    visible(item) ||
    [...((item as Box).labels ?? [])].some(visible) ||
    ((item as Box).type === "file" &&
      [parentOf(item), parentOf(parentOf(item) ?? item)].some((up) => up && visible(up)));

  const fields: RawField[] = [];
  const used = new Set<Element>();
  const add = (item: Element, field: Partial<RawField> & Pick<RawField, "type" | "how">) => {
    let label = field.label ?? labelFor(item);
    // An attached file's name joins the words around it.
    if (field.type === "file")
      for (const name of field.value ?? []) label = squeeze(label.replace(name, " "));
    if (!label) return;
    const limit = (item as Box).maxLength;
    fields.push({
      ref: field.ref ?? mark([item]),
      label: label.slice(0, 600),
      hint: byIds(item, "aria-describedby").slice(0, 300),
      required: needed(item, label),
      options: [],
      value: [],
      limit: limit > 0 && limit < 100_000 ? limit : null,
      autocomplete: item.getAttribute("autocomplete") ?? "",
      invalid: wrong(item),
      ...field,
    });
  };
  /** Several boxes or buttons that answer one question. */
  const addGroup = (items: Element[], type: "choice" | "many") => {
    for (const item of items) used.add(item);
    const label = groupLabel(items);
    if (!label) return;
    const ref = mark(items, true);
    const first = items[0] as Element;
    add(first, {
      ref,
      type,
      how: "click",
      label,
      hint: "",
      required: items.some((item) => needed(item, "")) || REQUIRED.test(label),
      options: items.map(optionOf),
      value: items.filter(on).map(optionOf),
      invalid: items.some(wrong),
    });
  };
  const TYPES: Record<string, FillType> = { email: "email", tel: "tel", url: "url", number: "number", date: "date", password: "password" }; // prettier-ignore

  for (const item of scope) {
    if (used.has(item) || (item as Box).disabled) continue;
    if (item instanceof HTMLSelectElement) {
      if (!visible(item)) continue;
      const blank = (option: HTMLOptionElement) =>
        !option.value || option.disabled || /^(select|choose|please|selecione|escolha|--)/i.test(squeeze(option.text)); // prettier-ignore
      const real = [...item.options].filter((option) => !blank(option));
      add(item, {
        type: item.multiple ? "many" : "choice",
        how: "select",
        options: real.map((option) => squeeze(option.text)),
        value: real.filter((option) => option.selected).map((option) => squeeze(option.text)),
      });
      continue;
    }
    const role = item.getAttribute("role");
    const input = item instanceof HTMLInputElement ? item : null;
    const kind = input?.type ?? "";
    if (kind === "radio" || role === "radio") {
      if (!reachable(item)) continue;
      const box = item.closest("[role=radiogroup],fieldset");
      const group = scope.filter(
        (other) =>
        input
          ? (other as Box).type === "radio" &&
            (other as Box).name === input.name &&
            (other as Box).form === input.form &&
            (Boolean(input.name) || other.closest("[role=radiogroup],fieldset") === box)
          : other.getAttribute("role") === "radio" && other.closest("[role=radiogroup],fieldset") === box, // prettier-ignore
      );
      addGroup(group, "choice");
      continue;
    }
    if (kind === "checkbox" || role === "checkbox" || role === "switch") {
      if (!reachable(item)) continue;
      const box = item.closest("fieldset,[role=group]");
      const boxes = scope.filter(
        (other) =>
          (other as Box).type === "checkbox" &&
          reachable(other) &&
          ((input?.name && (other as Box).name === input.name) ||
            (box && other.closest("fieldset,[role=group]") === box)),
      );
      if (boxes.length > 1) addGroup(boxes, "many");
      else add(item, { type: "check", how: "click", value: on(item) ? ["yes"] : [] });
      continue;
    }
    if (kind === "file") {
      if (reachable(item))
        add(item, { type: "file", how: "file", value: [...(input?.files ?? [])].map((it) => it.name) }); // prettier-ignore
      continue;
    }
    if (role === "combobox" && !(item instanceof HTMLSelectElement)) {
      // Once something is chosen, the box to type in is often see-through behind it.
      const drawn = [item, parentOf(item), parentOf(parentOf(item) ?? item)];
      if (!item.checkVisibility() || !drawn.some((up) => up && visible(up))) continue;
      // The chosen option is often drawn beside the box you type in.
      let shown = squeeze(input ? input.value : wordsOf(item) || item.textContent);
      let up = parentOf(item);
      for (let step = 0; !shown && up && step < 4; step += 1, up = parentOf(up))
        shown = squeeze(up.querySelector('[class*="singleValue" i],[class*="single-value" i],[class*="multiValue" i],[class*="multi-value" i]')?.textContent); // prettier-ignore
      add(item, {
        type: "choice",
        how: "search",
        value: shown && !/^(select|choose|search|start typing|selecione)/i.test(shown) ? [shown] : [], // prettier-ignore
      });
      continue;
    }
    const typed =
      input && !/^(hidden|submit|button|image|reset|search|range|color)$/.test(kind)
        ? input
        : item instanceof HTMLTextAreaElement
          ? item
          : null;
    if (typed) {
      if (!visible(item) || typed.readOnly || role === "searchbox") continue;
      add(item, {
        type: typed instanceof HTMLTextAreaElement ? "long" : (TYPES[kind] ?? "text"),
        how: "type",
        // A password stays between you and the page.
        value: typed.value && kind !== "password" ? [typed.value] : [],
      });
      continue;
    }
    if (item.getAttribute("contenteditable") === "true" && visible(item)) {
      add(item, { type: "long", how: "type", value: squeeze(item.textContent) ? [squeeze(item.textContent)] : [] }); // prettier-ignore
      continue;
    }
    // Two buttons, "Yes" and "No", drawn as a choice.
    if (item instanceof HTMLButtonElement && /^(yes|sim|s[ií])$/i.test(squeeze(item.textContent))) {
      const pair = [...(parentOf(item)?.children ?? [])].filter(
        (other) =>
          other instanceof HTMLButtonElement &&
          /^(yes|sim|s[ií]|no|n[aã]o)$/i.test(squeeze(other.textContent)),
      );
      if (pair.length === 2 && pair.every(visible)) {
        for (const button of pair) used.add(button);
        const label = nearby(pair);
        if (!label) continue;
        const ref = mark(pair, true);
        const chosen = pair.filter((button) => on(button) || /(^|[_\s-])(active|selected|checked)/i.test(button.className)); // prettier-ignore
        add(item, {
          ref,
          type: "choice",
          how: "click",
          label,
          options: pair.map((button) => squeeze(button.textContent)),
          value: chosen.map((button) => squeeze(button.textContent)),
        });
      }
    }
  }

  const buttons: RawForm["buttons"] = [];
  for (const item of scope) {
    if (used.has(item) || !visible(item)) continue;
    const link = item instanceof HTMLAnchorElement;
    // It would open a mail program, not the form.
    if (link && /^mailto:/i.test(item.href)) continue;
    const sends = (item as HTMLButtonElement).type === "submit" && Boolean((item as Box).form);
    if (!item.matches("button,input[type=submit],input[type=button],a[href],[role=button]")) continue; // prettier-ignore
    if ((item as HTMLButtonElement).disabled) continue;
    const label = squeeze(
      item.textContent || (item as Box).value || item.getAttribute("aria-label"),
    );
    if (!label || label.length > 60) continue;
    if (link && item.getAttribute("role") !== "button" && !/\bapply\b|candidat|inscrev|postular|^(next|continue)\b/i.test(label)) continue; // prettier-ignore
    if (buttons.some((other) => other.label === label) && !sends) continue;
    buttons.push({ ref: mark([item]), label, sends });
  }

  const shown = (over ?? document.body) as HTMLElement | null;
  return {
    fields,
    buttons: buttons.slice(0, 60),
    text: (shown?.innerText ?? "").slice(0, 20_000),
    alerts: scope
      .filter((item) => item.matches('[role=alert],[aria-live=assertive],[class*="error" i]'))
      .filter(visible)
      .map((item) => squeeze((item as HTMLElement).innerText))
      .filter((text) => text.length > 3 && text.length < 300)
      .slice(0, 6),
    lang: document.documentElement.lang,
    whole: {
      text: (document.body?.innerText ?? "").slice(0, 60_000),
      mail: all
        .filter((item) => item instanceof HTMLAnchorElement && /^mailto:/i.test(item.href))
        .slice(0, 60)
        .map((item) => ({
          href: (item as HTMLAnchorElement).href,
          label: squeeze(item.textContent),
        })),
    },
  };
}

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
  /** The element's own id, which outlives its being drawn again. */
  id: string;
  /** The named part of the form it is in, such as "Work Experience 2". */
  section: string;
  /** That part is one of several alike. */
  entry: boolean;
  /** A date in a box for each part: which part each box takes. */
  parts: ("day" | "month" | "year")[];
  /** A list that looks things up only once Enter is pressed. */
  enter: boolean;
  /**
   * How it is answered: typed in, picked from a native list, clicked, searched, typed part by part,
   * picked one after the other into a box that keeps them all, or by pressing a button of the page
   * that takes an entry away or adds one.
   */
  how: "type" | "select" | "click" | "search" | "file" | "parts" | "pick" | "press";
  /** A list that is typed in to find an option, and not only opened. */
  typed: boolean;
  /** The page marks it as wrong. */
  invalid: boolean;
}
export interface RawForm {
  fields: RawField[];
  /** `times`: how many with the same words, of which only the first is given. */
  buttons: { ref: string; label: string; sends: boolean; times: number }[];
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
        .map((id) => (item.getRootNode() as Document | ShadowRoot).getElementById?.(id))
        // A button that opens a list also names itself, with the option it shows.
        .filter((named) => named !== item)
        .map(wordsOf)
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
  /** Around the box to type in, older lists have a frame that is only called a combobox. */
  const frames = (item: Element) =>
    item.getAttribute("role") === "combobox" &&
    !(item instanceof HTMLInputElement) &&
    item.querySelector("input:not([type=hidden])") !== null;
  /** Opens a list of options, or offers one while you type, however the page is built. */
  const isList = (item: Element) => {
    if (item instanceof HTMLSelectElement || frames(item)) return false;
    if (item.getAttribute("role") === "combobox") return true;
    if (item.matches("button,[role=button]")) return item.getAttribute("aria-haspopup") === "listbox"; // prettier-ignore
    return (
      item instanceof HTMLInputElement &&
      !/^(hidden|submit|button|checkbox|radio|file|search)$/.test(item.type) &&
      item.getAttribute("role") !== "searchbox" &&
      (/^(list|both)$/.test(item.getAttribute("aria-autocomplete") ?? "") ||
        item.getAttribute("aria-haspopup") === "listbox" ||
        item.classList.contains("pac-target-input") ||
        Boolean(item.closest("[role=combobox]")))
    );
  };
  const isControl = (item: Element) =>
    isList(item) ||
    (!frames(item) &&
      item.matches(
        "input:not([type=hidden]),select,textarea,[role=radio],[role=checkbox],[role=spinbutton]",
      ));

  /** The box around a search that keeps what is picked, each as a tag that can be taken out. */
  const TAGS = '[role=listbox][aria-label*="selected" i]';
  const tagBox = (item: Element): Element | null => {
    if (!(item instanceof HTMLInputElement) || /^(hidden|checkbox|radio|file)$/.test(item.type))
      return null;
    const box = item.closest('[data-automation-id="multiSelectContainer"],[class*="is-multi" i]');
    if (box) return box;
    let up = parentOf(item);
    for (let step = 0; up && step < 5; step += 1, up = parentOf(up)) {
      if ([...up.querySelectorAll("input,select,textarea")].some((it) => it !== item && visible(it))) return null; // prettier-ignore
      if (up.querySelector(TAGS)) return up;
    }
    return null;
  };
  const tagsIn = (box: Element) => {
    const some = [...box.querySelectorAll('[class*="multiValue" i],[class*="multi-value" i]')];
    const found = some.length ? some : [...box.querySelectorAll(`${TAGS} [role=option]`)];
    return found.filter((tag) => !found.some((other) => other !== tag && other.contains(tag)));
  };
  /** The page's own guesses say so, and lose the note once you keep them. */
  const tagText = (tag: Element) =>
    squeeze(wordsOf(tag) || tag.textContent)
      .replace(/\s*\((suggested|sugerid[oa])\)$/i, "")
      .replace(/\s*[×✕✖]$/, "");

  /** Which part of a date a box takes, from what it is called. */
  const partOf = (item: Element): RawField["parts"][number] | null => {
    const name = `${item.getAttribute("aria-label") ?? ""} ${item.getAttribute("aria-valuetext") ?? ""}`;
    if (/\b(month|m[eê]s|mes|mm)\b/i.test(name)) return "month";
    if (/\b(day|dia|d[ií]a|dd)\b/i.test(name)) return "day";
    return /\b(year|ano|a[nñ]o|yyyy|aaaa)\b/i.test(name) ? "year" : null;
  };
  /** The boxes a date is typed in, part by part, when an element is one of them. */
  const dateOf = (item: Element): { box: Element; boxes: Element[] } | null => {
    if (item.getAttribute("role") !== "spinbutton" || !partOf(item)) return null;
    let found: { box: Element; boxes: Element[] } | null = null;
    let up = parentOf(item);
    for (let step = 0; up && step < 6; step += 1, up = parentOf(up)) {
      const boxes = everything(up).filter((it) => it.getAttribute("role") === "spinbutton");
      const parts = boxes.map(partOf);
      if (parts.includes(null) || new Set(parts).size !== parts.length) break;
      if (!found || boxes.length > found.boxes.length) found = { box: up, boxes };
      if (up.matches("[role=group],fieldset")) break;
    }
    return found;
  };

  // A form can ask the same of each of several things: jobs, schools, languages.
  const GROUPS = "fieldset,[role=group],[role=region]";
  const groupName = (group: Element) => {
    const legend = group.matches("fieldset") ? group.querySelector("legend") : null;
    const name =
      byIds(group, "aria-labelledby") ||
      wordsOf(legend) ||
      squeeze(group.getAttribute("aria-label"));
    return name.length > 80 ? "" : name.replace(/[\s*✱:]+$/, "");
  };
  /** Parts nobody named, with the name Herald gives them. */
  const unnamed = new Map<Element, string>();
  const sectionOf = (item: Element, not = ""): string => {
    const bare = (text: string) => text.replace(/[\s*✱:]+$/, "").toLowerCase();
    for (let up = parentOf(item); up; up = parentOf(up)) {
      const name = unnamed.get(up) ?? (up.matches(GROUPS) ? groupName(up) : "");
      if (name && bare(name) !== bare(not) && !/current value|yyyy|aaaa/i.test(name)) return name;
    }
    return "";
  };
  const isEntry = (section: string) =>
    /[\s#]\d+$/.test(section) && !/^(step|part|section|page|etapa|passo|parte|p[aá]gina)\b/i.test(section); // prettier-ignore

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
    const frame = parentOf(item)?.closest("[role=combobox]");
    const own = [
      squeeze([...((item as Box).labels ?? [])].map(wordsOf).join(" ")),
      byIds(item, "aria-labelledby"),
      squeeze(item.getAttribute("aria-label")),
      frame && (byIds(frame, "aria-labelledby") || squeeze(frame.getAttribute("aria-label"))),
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
  /** Where each of `fields` is on the page. */
  const places: Element[] = [];
  const used = new Set<Element>();
  const add = (item: Element, field: Partial<RawField> & Pick<RawField, "type" | "how">) => {
    let label = field.label ?? labelFor(item);
    // An attached file's name joins the words around it.
    if (field.type === "file")
      for (const name of field.value ?? []) label = squeeze(label.replace(name, " "));
    if (!label) return;
    const limit = (item as Box).maxLength;
    const section = sectionOf(item, label);
    places.push(item);
    fields.push({
      ref: field.ref ?? mark([item]),
      label: label.slice(0, 600),
      hint: byIds(item, "aria-describedby").slice(0, 300),
      required: needed(item, label),
      options: [],
      value: [],
      limit: limit > 0 && limit < 100_000 ? limit : null,
      autocomplete: item.getAttribute("autocomplete") ?? "",
      typed: false,
      invalid: wrong(item),
      id: item.id.slice(0, 200),
      section,
      entry: isEntry(section),
      parts: [],
      enter: false,
      ...field,
    });
  };
  /** A date's name is around its boxes, which are themselves called "Month" and "Year". */
  const addDate = ({ box, boxes }: { box: Element; boxes: Element[] }) => {
    for (const item of boxes) used.add(item);
    const parts = boxes.flatMap((item) => partOf(item) ?? []);
    if (!parts.includes("year") || (parts.includes("day") && !parts.includes("month"))) return;
    if (!visible(box) && !boxes.some(visible)) return;
    let label = "";
    for (let up: Element | null = box; up && !label; up = parentOf(up)) {
      if (everything(up).some((it) => isControl(it) && !boxes.includes(it) && visible(it))) break;
      const name = up.matches(GROUPS)
        ? wordsOf(up.querySelector("legend")) || groupName(up)
        : wordsOf(up.querySelector("label"));
      if (!/current value|yyyy|aaaa/i.test(name)) label = name;
    }
    label ||= nearby(boxes)
      .replace(/\b(mm|dd|yyyy|aaaa|\d{1,4})\b|\//gi, " ")
      .trim();
    if (!label) return;
    const first = boxes[0] as Element;
    const held = (part: RawField["parts"][number], size: number) => {
      const item = boxes[parts.indexOf(part)];
      const text = item && ((item as Box).value || item.getAttribute("aria-valuenow"));
      return text && Number(text) > 0 ? String(Number(text)).padStart(size, "0") : "";
    };
    const now = [
      held("year", 4),
      ...(parts.includes("month") ? [held("month", 2)] : []),
      ...(parts.includes("day") ? [held("day", 2)] : []),
    ];
    const ref = mark(boxes, true);
    add(first, {
      ref,
      type: parts.includes("day") ? "date" : parts.includes("month") ? "month" : "number",
      how: "parts",
      label,
      hint: parts.length === 1 ? "A year, such as 2021" : "",
      required: boxes.some((item) => needed(item, "")) || REQUIRED.test(label),
      value: now.every(Boolean) ? [now.join("-")] : [],
      invalid: boxes.some(wrong),
      limit: null,
      parts,
    });
  };
  /** Files a page took are often shown by name beside the box, which is empty again. */
  const attachedTo = (item: Element): string[] => {
    let names: string[] = [];
    let up = parentOf(item);
    for (let step = 0; up && step < 5; step += 1, up = parentOf(up)) {
      const inside = everything(up);
      if (inside.some((it) => it !== item && isControl(it) && visible(it))) break;
      names = inside
        .filter((it) => !it.childElementCount && visible(it))
        .map((it) => squeeze(it.textContent))
        .filter((text) => text.length < 200 && /^[^,;:]*[\p{L}\p{N})\]_-]\.(pdf|docx?|odt|rtf|txt)$/iu.test(text)); // prettier-ignore
      if (names.length) break;
    }
    return [...new Set(names)];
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
  const TYPES: Record<string, FillType> = { email: "email", tel: "tel", url: "url", number: "number", date: "date", month: "month", password: "password" }; // prettier-ignore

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
    const date = dateOf(item);
    if (date) {
      addDate(date);
      continue;
    }
    const keeps = tagBox(item);
    if (keeps) {
      used.add(item);
      if (!visible(keeps)) continue;
      const tags = tagsIn(keeps);
      const ref = mark([item]);
      tags.forEach((tag, index) => tag.setAttribute("data-herald-tag", `${ref}.${index}`));
      add(item, {
        ref,
        type: "many",
        how: "pick",
        hint: "",
        typed: true,
        value: tags.map(tagText).filter(Boolean),
        enter: item.getAttribute("enterkeyhint") === "search",
      });
      continue;
    }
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
      // Around questions of other kinds as well, a frame is a part of the form and no question.
      const mixed =
        box &&
        everything(box).some(
          (other) => isControl(other) && !/^(checkbox|file)$/.test((other as Box).type ?? "") && visible(other), // prettier-ignore
        );
      const boxes = scope.filter(
        (other) =>
          (other as Box).type === "checkbox" &&
          reachable(other) &&
          (other === item ||
            (input?.name && (other as Box).name === input.name) ||
            (box && !mixed && other.closest("fieldset,[role=group]") === box)),
      );
      // The same words again are the same question about something else, not another option.
      const words = new Set(boxes.map(optionOf));
      if (boxes.length > 1 && words.size > 1) addGroup(boxes, "many");
      else add(item, { type: "check", how: "click", value: on(item) ? ["yes"] : [] });
      continue;
    }
    if (kind === "file") {
      if (!reachable(item)) continue;
      const box = item.closest(GROUPS);
      const alone = box && everything(box).filter(isControl).length === 1 ? box : null;
      const own = [...(input?.files ?? [])].map((it) => it.name);
      add(item, {
        type: "file",
        how: "file",
        value: own.length ? own : attachedTo(item),
        ...(alone && [...alone.querySelectorAll("label,legend")].some((it) => REQUIRED.test(wordsOf(it))) // prettier-ignore
          ? { required: true }
          : {}),
      });
      continue;
    }
    if (isList(item)) {
      used.add(item);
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
        typed: input !== null && !input.readOnly,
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
      const offered = [...(input?.list?.options ?? [])].map((it) => squeeze(it.value || it.text));
      if (offered.some(Boolean)) {
        add(item, {
          type: "choice",
          how: "type",
          typed: true,
          options: offered.filter(Boolean).slice(0, 1000),
          value: typed.value ? [typed.value] : [],
        });
        continue;
      }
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

  // Parts alike that nobody named or numbered: boxes side by side that ask the same things.
  const labelsIn = (block: Element) =>
    new Set(fields.flatMap((field, index) => (block.contains(places[index] ?? null) ? [field.label] : []))); // prettier-ignore
  fields.forEach((field, index) => {
    const twin = fields.findIndex((other, at) => at > index && !other.entry && other.label === field.label && other.type === field.type && other.section === field.section); // prettier-ignore
    if (field.entry || twin < 0) return;
    const [one, other] = [places[index], places[twin]];
    let block = one as Element;
    let up = parentOf(block);
    while (up && !up.contains(other as Element)) [block, up] = [up, parentOf(up)];
    if (!up || unnamed.has(block)) return;
    const asked = labelsIn(block);
    const alike = [...up.children].filter((it) => {
      const same = [...labelsIn(it)].filter((label) => asked.has(label)).length;
      return it.tagName === block.tagName && same > 1 && same * 2 >= asked.size;
    });
    if (alike.length < 2) return;
    const heading = (some: ParentNode, before?: Element) =>
      [...some.querySelectorAll("h1,h2,h3,h4,h5,h6,legend")]
        .filter(
          (it) =>
            !before ||
            (it.compareDocumentPosition(before) & 4 && !alike.some((box) => box.contains(it))),
        ) // prettier-ignore
        .map(wordsOf)
        .filter((text) => text && text.length < 60)
        .at(before ? -1 : 0);
    const list = heading(up, block) ?? (parentOf(up) && heading(parentOf(up) as Element, block)) ?? "Entry"; // prettier-ignore
    alike.forEach((box, at) => {
      const own = heading(box);
      unnamed.set(box, own && isEntry(own) ? own : `${list} ${at + 1}`);
    });
  });
  if (unnamed.size)
    fields.forEach((field, index) => {
      field.section = sectionOf(places[index] as Element, field.label);
      field.entry = isEntry(field.section);
    });

  // The buttons that take one of them away, or add one, are answers too: they change what is asked.
  const REMOVE = /^(delete|remove|excluir|remover|apagar|eliminar)\b/i;
  const ADD = /^\+?\s*(add|adicionar|incluir|agregar|a[nñ]adir)\b(?!.*\b(file|cv|resume|letter|photo|attachment|arquivo|anexo|curr[ií]culo)\b)/i; // prettier-ignore
  if (fields.length)
    for (const item of scope) {
      if (used.has(item) || !item.matches("button,[role=button]") || !visible(item)) continue;
      if ((item as HTMLButtonElement).disabled) continue;
      const label = squeeze(item.textContent || item.getAttribute("aria-label"));
      if (label.length > 40) continue;
      const section = sectionOf(item);
      const list = section || [...unnamed.values()].at(-1)?.replace(/\s*\d+$/, "") || "";
      const taken = (type: FillType, name: string) =>
        fields.some((field) => field.type === type && field.section === name);
      if (REMOVE.test(label) && isEntry(section) && !taken("entry", section)) {
        used.add(item);
        add(item, {
          type: "entry",
          how: "press",
          label: "Keep this entry",
          required: false,
          options: ["keep", "remove"],
        });
      } else if (ADD.test(label) && list && !isEntry(list) && !taken("add", list)) {
        used.add(item);
        add(item, {
          type: "add",
          how: "press",
          label: "How many more to add",
          section: list,
          required: false,
        });
      }
    }
  const order = new Map(scope.map((item, index) => [item, index]));
  const at = (field: RawField) => order.get(places[fields.indexOf(field)] as Element) ?? 0;
  const inOrder = [...fields].sort((a, b) => at(a) - at(b));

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
    const twin = buttons.find((other) => other.label === label);
    if (twin) twin.times += 1;
    if (twin && !sends) continue;
    buttons.push({ ref: mark([item]), label, sends, times: 1 });
  }

  const shown = (over ?? document.body) as HTMLElement | null;
  return {
    fields: inOrder,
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

/**
 * The rows a list offers right now. Many are not marked as options at all, so what counts then is
 * what turned up by the box since it was touched: call it with `mark` before touching it. Each row
 * gets its number as `data-herald-row`, to press it. Runs in the page, like `readForm`.
 */
export function readRows({ ref, mark }: { ref: string; mark: boolean }): string[] {
  const everything = (root: ParentNode): Element[] =>
    [...root.querySelectorAll("*")].flatMap((item) =>
      item.shadowRoot ? [item, ...everything(item.shadowRoot)] : [item],
    );
  const squeeze = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
  const all = everything(document);
  const memory = window as unknown as { heraldRows?: WeakSet<Element> };
  const visible = (item: Element) => {
    const box = item.getBoundingClientRect();
    return (
      box.width > 2 &&
      box.height > 2 &&
      item.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  const ROWS = 'li,a,button,[role=option],[role=menuitem],[class*="item" i],[class*="option" i],[class*="result" i],[class*="suggestion" i]'; // prettier-ignore
  // What was picked before stays in the box, and is not on offer.
  const TAKEN = '[role=listbox][aria-label*="selected" i],[class*="multiValue" i],[class*="multi-value" i]'; // prettier-ignore
  const rows = all.filter((item) => item.matches(ROWS) && !item.closest(TAKEN));
  if (mark) {
    memory.heraldRows = new WeakSet(rows.filter(visible));
    return [];
  }
  const control = all.find((item) => item.getAttribute("data-herald") === ref);
  if (!control) return [];
  for (const item of all) item.removeAttribute("data-herald-row");
  const isNew = (item: Element) => !memory.heraldRows?.has(item);
  const off = (item: Element) => item.getAttribute("aria-disabled") === "true";
  const usable = (some: Element[]) => some.filter((item) => visible(item) && !off(item));

  // The box itself says which list is its own.
  const frame = control.closest("[role=combobox]") ?? control;
  const ids = [control, frame].flatMap(
    (item) =>
    `${item.getAttribute("aria-controls") ?? ""} ${item.getAttribute("aria-owns") ?? ""}`.split(/\s+/), // prettier-ignore
  );
  const own = all.filter((item) => item.id && ids.includes(item.id));
  const inOwn = usable(rows.filter((item) => own.some((list) => list.contains(item))));
  const options = (some: Element[]) => some.filter((item) => item.getAttribute("role") === "option"); // prettier-ignore

  // Otherwise the rows of a popup that opened close to it.
  const near = () => {
    const box = control.getBoundingClientRect();
    const POPUP = /auto-?complete|type-?ahead|suggest|dropdown|drop-down|result|listbox|pac-container|menu|options|predictions/i; // prettier-ignore
    return usable(rows).filter((item) => {
      if (!isNew(item) || item === control || item.contains(control)) return false;
      const at = item.getBoundingClientRect();
      if (at.right < box.left || at.left > box.right) return false;
      if (at.top > box.bottom + 500 || at.bottom < box.top - 500) return false;
      for (
        let up: Element | null = item, step = 0;
        up && step < 5;
        up = up.parentElement, step += 1
      )
        if (up !== document.body && POPUP.test(`${up.id} ${up.getAttribute("class") ?? ""}`))
          return true;
      return false;
    });
  };
  const found = [
    options(inOwn),
    usable(options(rows)).filter(isNew),
    inOwn.filter(isNew),
    near(),
  ].find((some) => some.length);
  // The rows, and neither the box around them nor the parts each is drawn from.
  const kindOf = (item: Element) => `${item.tagName}.${item.classList[0] ?? ""}`;
  const holdsRows = (item: Element) => {
    const inside = (found ?? []).filter((other) => other !== item && item.contains(other));
    return inside.some((one) =>
      inside.some(
        (two) =>
          one !== two && one.parentElement === two.parentElement && kindOf(one) === kindOf(two),
      ),
    );
  };
  const each = (found ?? []).filter((item) => !holdsRows(item));
  const outer = each.filter(
    (item) => !each.some((other) => other !== item && other.contains(item)),
  );
  // Where only the box around the rows was found, the rows are what is stacked inside it.
  const stacked = (box: Element): Element[] => {
    if (box.matches("li,a,button,[role=option],[role=menuitem]")) return [box];
    const parts = [...box.children].filter(visible);
    const [first] = parts;
    if (!first) return [box];
    if (parts.length === 1)
      return squeeze((first as HTMLElement).innerText) === squeeze((box as HTMLElement).innerText)
        ? stacked(first)
        : [box];
    const below = parts.every((part, index) => {
      const above = parts[index - 1];
      return !above || part.getBoundingClientRect().top >= above.getBoundingClientRect().bottom - 2;
    });
    return below && parts.every((part) => kindOf(part) === kindOf(first)) ? parts : [box];
  };
  const NOT_ROWS = /^(no (results?|options?|matches|locations?)|not found|loading|searching|start typing|type (to|at least)|keep typing|nenhum|sem resultado|carregando|buscando|digite|powered by)/i; // prettier-ignore
  const shown = (outer.length === 1 ? outer.flatMap(stacked) : outer)
    .map((item) => ({ item, text: squeeze((item as HTMLElement).innerText || item.textContent) }))
    .filter(({ text }) => text && text.length < 300 && !NOT_ROWS.test(text))
    .slice(0, 300);
  shown.forEach(({ item }, index) => item.setAttribute("data-herald-row", String(index)));
  return shown.map(({ text }) => text);
}

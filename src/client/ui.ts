/**
 * The shell's UI components. Each builds its nodes with the element helper; none parses HTML.
 * States: hover, active and focus-visible come from CSS; disabled and loading are attributes (`disabled`, `data-loading`; tables use `aria-busy` on the skeleton body).
 */
import { clear, el, icon, prefersReducedMotion } from "./dom.js";
import type { Child } from "./el.js";

// ---------- Buttons ----------

export type ButtonVariant = "primary" | "secondary" | "ghost";
export type Size = "sm" | "md";

export interface ButtonOptions {
  label: string;
  variant?: ButtonVariant;
  size?: Size;
  icon?: string;
  /** Icon-only button: `label` becomes the accessible name. */
  iconOnly?: boolean;
  disabled?: boolean;
  loading?: boolean;
  type?: "button" | "submit";
  /** Extra classes, such as the sheet's forced-state classes. */
  className?: string;
  onClick?: (e: MouseEvent) => void;
}

export function button(o: ButtonOptions): HTMLButtonElement {
  const classes = ["btn", `btn-${o.variant ?? "secondary"}`];
  if ((o.size ?? "md") === "sm") classes.push("btn-sm");
  if (o.iconOnly === true) classes.push("btn-icon");
  if (o.className) classes.push(o.className);
  const content = o.iconOnly === true ? [icon(o.icon ?? "plus", o.size === "sm" ? "ico-sm" : "")] : [o.icon ? icon(o.icon, "ico-sm") : null, o.label];
  const b = el(
    "button",
    {
      type: o.type ?? "button",
      class: classes.join(" "),
      disabled: o.disabled === true,
      "aria-label": o.iconOnly === true ? o.label : undefined,
      title: o.iconOnly === true ? o.label : undefined,
      on: o.onClick
        ? {
            click: (e) => {
              if ((e.currentTarget as HTMLElement).getAttribute("aria-disabled") === "true") return;
              o.onClick?.(e as MouseEvent);
            },
          }
        : undefined,
    },
    el("span", { class: "btn-label" }, content),
  );
  setLoading(b, o.loading === true);
  return b;
}

/**
 * Loading keeps the button's width (the label stays in the layout, invisible, so it is still the accessible name) and blocks
 * clicks through `aria-disabled`. `aria-busy` is not used on the button: it would hide the label from assistive technology.
 */
export function setLoading(b: HTMLButtonElement, on: boolean): void {
  if (on) {
    b.setAttribute("data-loading", "true");
    b.setAttribute("aria-disabled", "true");
  } else {
    b.removeAttribute("data-loading");
    b.removeAttribute("aria-disabled");
  }
}

// ---------- Inputs and selects ----------

export interface FieldOptions {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
}

function fieldShell(o: FieldOptions, control: Child): HTMLDivElement {
  return el("div", { class: "field" }, [
    el("label", { class: "field-label", for: o.id }, [o.label, o.required === true ? el("span", { class: "req" }, "required") : null]),
    control,
    o.error ? el("div", { class: "field-error", id: `${o.id}-error` }, o.error) : o.hint ? el("div", { class: "field-hint", id: `${o.id}-hint` }, o.hint) : null,
  ]);
}

export interface InputOptions extends FieldOptions {
  type?: "text" | "number" | "date" | "search" | "file";
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  step?: string;
  className?: string;
  multiline?: boolean;
}

export function input(o: InputOptions): HTMLDivElement {
  const describedBy = o.error ? `${o.id}-error` : o.hint ? `${o.id}-hint` : undefined;
  const common = {
    id: o.id,
    class: `input${o.className ? ` ${o.className}` : ""}`,
    placeholder: o.placeholder,
    disabled: o.disabled === true,
    required: o.required === true,
    "aria-invalid": o.error ? "true" : undefined,
    "aria-describedby": describedBy,
  };
  const control =
    o.multiline === true
      ? el("textarea", { ...common, rows: 3 }, o.value ?? "")
      : el("input", { ...common, type: o.type ?? "text", value: o.value, step: o.step, inputmode: o.type === "number" ? "decimal" : undefined });
  return fieldShell(o, el("span", { class: "input-wrap", "data-loading": o.loading === true ? "true" : undefined }, control));
}

export interface SelectOptions extends FieldOptions {
  options: { value: string; label: string }[];
  value?: string;
  disabled?: boolean;
  className?: string;
}

export function select(o: SelectOptions): HTMLDivElement {
  const control = el(
    "select",
    { id: o.id, class: `select${o.className ? ` ${o.className}` : ""}`, disabled: o.disabled === true, "aria-invalid": o.error ? "true" : undefined },
    o.options.map((opt) => el("option", { value: opt.value, selected: opt.value === o.value }, opt.label)),
  );
  return fieldShell(o, el("span", { class: "select-wrap" }, [control, icon("chevronDown", "ico-sm")]));
}

export function toggle(o: { id: string; label: string; checked?: boolean; disabled?: boolean; className?: string; onChange?: (on: boolean) => void }): HTMLLabelElement {
  const box = el("input", {
    id: o.id,
    type: "checkbox",
    role: "switch",
    checked: o.checked === true,
    disabled: o.disabled === true,
    on: o.onChange ? { change: (e) => o.onChange?.((e.target as HTMLInputElement).checked) } : undefined,
  });
  return el("label", { class: `check${o.className ? ` ${o.className}` : ""}`, for: o.id }, [box, el("span", { class: "switch-track", "aria-hidden": "true" }), o.label]);
}

// ---------- Cards ----------

export function card(o: { title?: string; sub?: string; actions?: Child; children?: Child; className?: string }): HTMLElement {
  const head = o.title !== undefined ? el("div", { class: "card-head" }, [el("div", {}, [el("h2", {}, o.title), o.sub ? el("div", { class: "card-sub" }, o.sub) : null]), o.actions ? el("div", { class: "actions" }, o.actions) : null]) : null;
  return el("section", { class: `card${o.className ? ` ${o.className}` : ""}` }, [head, o.children]);
}

export function stat(value: string, label: string, tone?: BadgeTone): HTMLElement {
  return el("div", { class: "stat" }, [el("div", { class: "stat-value" }, value), el("div", { class: "stat-label" }, tone ? badge(label, tone) : label)]);
}

// ---------- Badges ----------

export type BadgeTone = "ok" | "warn" | "bad" | "info" | "accent" | "neutral";

/** The badge tone of a call outcome: ok, or anything else as bad. */
export function outcomeTone(outcome: string): BadgeTone {
  return outcome === "ok" ? "ok" : "bad";
}

export function badge(text: string, tone: BadgeTone = "neutral"): HTMLSpanElement {
  return el("span", { class: tone === "neutral" ? "badge" : `badge badge-${tone}` }, text);
}

// ---------- Tables ----------

export interface Column {
  key: string;
  label: string;
  numeric?: boolean;
  sortable?: boolean;
}

export type SortDir = "asc" | "desc";

export interface TableOptions {
  columns: Column[];
  rows: Record<string, string>[];
  caption: string;
  sort?: { key: string; dir: SortDir } | null;
  onSort?: (key: string) => void;
  onOpen?: (index: number) => void;
  selected?: number | null;
  loading?: boolean;
  /** Shown when there are no rows and nothing is loading. */
  empty?: HTMLElement;
  /** The sheet's forced states per row index. */
  rowClass?: (index: number) => string | undefined;
  /** A cell drawn as nodes (a badge, a link) instead of its text; undefined keeps the text. */
  cell?: (row: Record<string, string>, key: string, index: number) => Child | undefined;
  /** Leave out the `title` attribute of the cells (addon tables put no answer value in an attribute). */
  noCellTitle?: boolean;
}

/** A table with a sticky header and row hover. Rows are reachable with Tab once, then the arrow keys; Enter opens a row. */
export function table(o: TableOptions): HTMLDivElement {
  const head = el(
    "tr",
    {},
    o.columns.map((c) => {
      const sorted = o.sort?.key === c.key ? o.sort.dir : null;
      const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : c.sortable === true ? "none" : undefined;
      const label =
        c.sortable === true
          ? el("button", { type: "button", class: "sort", "data-focus-key": `sort:${c.key}`, on: o.onSort ? { click: () => o.onSort?.(c.key) } : undefined }, [
              c.label,
              icon(sorted === "asc" ? "arrowUp" : sorted === "desc" ? "arrowDown" : "sort", "ico-sm"),
            ])
          : c.label;
      return el("th", { scope: "col", class: c.numeric === true ? "num" : undefined, "aria-sort": ariaSort }, label);
    }),
  );

  let body: HTMLTableSectionElement;
  if (o.loading === true) {
    body = el("tbody", { "aria-busy": "true" }, skeletonRows(5, o.columns.length));
  } else if (o.rows.length === 0) {
    body = el("tbody", {}, el("tr", {}, el("td", { colspan: o.columns.length }, o.empty ?? emptyState({ icon: "inbox", title: "Nothing here", text: "No records match." }))));
  } else {
    body = el(
      "tbody",
      {},
      o.rows.map((row, i) =>
        el(
          "tr",
          {
            tabindex: o.onOpen ? (i === (o.selected ?? 0) ? 0 : -1) : undefined,
            "aria-selected": o.selected === i ? "true" : undefined,
            class: o.rowClass?.(i),
            "data-row": i,
            on: o.onOpen ? { click: () => o.onOpen?.(i), keydown: (e) => rowKeys(e as KeyboardEvent, i, o.onOpen) } : undefined,
          },
          o.columns.map((c) => el("td", { class: c.numeric === true ? "num" : undefined, title: o.noCellTitle === true ? undefined : row[c.key] }, o.cell?.(row, c.key, i) ?? row[c.key] ?? "")),
        ),
      ),
    );
  }
  return el("div", { class: "table-wrap" }, el("table", { class: "table" }, [el("caption", { class: "sr-only" }, o.caption), el("thead", {}, head), body]));
}

function rowKeys(e: KeyboardEvent, index: number, open: ((i: number) => void) | undefined): void {
  const row = e.currentTarget as HTMLTableRowElement;
  const rows = Array.from(row.parentElement?.querySelectorAll<HTMLTableRowElement>("tr[data-row]") ?? []);
  let next: number | null = null;
  if (e.key === "ArrowDown") next = Math.min(index + 1, rows.length - 1);
  else if (e.key === "ArrowUp") next = Math.max(index - 1, 0);
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = rows.length - 1;
  else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    open?.(index);
    return;
  }
  if (next === null) return;
  e.preventDefault();
  for (const r of rows) r.tabIndex = -1;
  const target = rows[next];
  if (target !== undefined) {
    target.tabIndex = 0;
    target.focus();
  }
}

// ---------- Skeleton rows and empty states ----------

const SKELETON_WIDTHS = ["w-70", "w-50", "w-90", "w-30", "w-50"];

export function skeletonRows(rows: number, cols: number): HTMLTableRowElement[] {
  const out: HTMLTableRowElement[] = [];
  for (let r = 0; r < rows; r++) {
    const cells: HTMLTableCellElement[] = [];
    for (let c = 0; c < cols; c++) cells.push(el("td", {}, el("span", { class: `skeleton ${SKELETON_WIDTHS[(r + c) % SKELETON_WIDTHS.length]}` })));
    out.push(el("tr", { class: "skeleton-row", "aria-hidden": "true" }, cells));
  }
  return out;
}

export function emptyState(o: { icon: string; title: string; text?: string; action?: HTMLElement }): HTMLDivElement {
  return el("div", { class: "empty" }, [
    el("span", { class: "empty-icon" }, icon(o.icon, "ico-lg")),
    el("div", { class: "empty-title" }, o.title),
    o.text ? el("p", { class: "empty-text" }, o.text) : null,
    o.action ?? null,
  ]);
}

// ---------- Tabs ----------

export interface TabItem {
  id: string;
  label: string;
  count?: string;
  disabled?: boolean;
}

/** WAI-ARIA tabs: one tab stop, arrow keys move and select. */
export function tabs(o: { label: string; items: TabItem[]; selected: string; onSelect: (id: string) => void; tabClass?: (id: string) => string | undefined }): HTMLDivElement {
  const list = el(
    "div",
    { class: "tabs", role: "tablist", "aria-label": o.label },
    o.items.map((t) =>
      el(
        "button",
        {
          type: "button",
          role: "tab",
          class: `tab${o.tabClass?.(t.id) ? ` ${o.tabClass(t.id)}` : ""}`,
          id: `tab-${t.id}`,
          "aria-selected": t.id === o.selected ? "true" : "false",
          tabindex: t.id === o.selected ? 0 : -1,
          disabled: t.disabled === true,
          on: { click: () => o.onSelect(t.id) },
        },
        [t.label, t.count !== undefined ? el("span", { class: "badge badge-plain" }, t.count) : null],
      ),
    ),
  );
  list.addEventListener("keydown", (e) => {
    const enabled = o.items.filter((t) => t.disabled !== true);
    const at = enabled.findIndex((t) => t.id === o.selected);
    let next: TabItem | undefined;
    if (e.key === "ArrowRight") next = enabled[(at + 1) % enabled.length];
    else if (e.key === "ArrowLeft") next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    o.onSelect(next.id);
    list.querySelector<HTMLButtonElement>(`#tab-${next.id}`)?.focus();
  });
  return list;
}

// ---------- Side panel ----------

export interface SidePanel {
  root: HTMLElement[];
  /** `onClose` runs when this content is closed (by the user or by the next page). */
  open(content: { title: string; sub?: string; body: Child; foot?: Child }, opener?: HTMLElement | null, onClose?: () => void): void;
  close(): void;
}

/** A dialog panel from the right: Escape and the backdrop close it, focus moves in and returns to the opener. */
export function sidePanel(): SidePanel {
  const backdrop = el("div", { class: "backdrop", "aria-hidden": "true" });
  const title = el("h2", { id: "panel-title" });
  const sub = el("div", { class: "panel-sub" });
  const closeBtn = button({ label: "Close panel", icon: "x", iconOnly: true, variant: "ghost" });
  const body = el("div", { class: "panel-body" });
  const foot = el("div", { class: "panel-foot" });
  const panel = el("aside", { class: "panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "panel-title", tabindex: -1 }, [
    el("div", { class: "panel-head" }, [el("div", {}, [title, sub]), closeBtn]),
    body,
    foot,
  ]);
  let returnTo: HTMLElement | null = null;
  let closed: (() => void) | null = null;

  function close(): void {
    if (!panel.classList.contains("open")) return;
    panel.classList.remove("open");
    backdrop.classList.remove("open");
    if (returnTo !== null && returnTo.isConnected) returnTo.focus();
    returnTo = null;
    const cb = closed;
    closed = null;
    cb?.();
  }
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    // Keep Tab inside the open panel.
    const focusables = Array.from(panel.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex='0']"));
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  return {
    root: [backdrop, panel],
    open(content, opener, onClose) {
      const previous = closed;
      closed = null;
      previous?.();
      closed = onClose ?? null;
      if (!panel.classList.contains("open")) returnTo = opener ?? (document.activeElement as HTMLElement | null);
      title.textContent = content.title;
      sub.textContent = content.sub ?? "";
      clear(body);
      clear(foot);
      const bodyNodes = el("div", { class: "stack" }, content.body);
      body.appendChild(bodyNodes);
      if (content.foot) foot.appendChild(el("div", { class: "row" }, content.foot));
      foot.hidden = content.foot === undefined;
      panel.classList.add("open");
      backdrop.classList.add("open");
      closeBtn.focus();
    },
    close,
  };
}

// ---------- Toast ----------

export type ToastTone = "info" | "ok" | "warn" | "bad";

export interface Toaster {
  root: HTMLElement;
  show(message: string, tone?: ToastTone): void;
}

const TOAST_MS = 4000;

/** Toasts in an `aria-live="polite"` region; each stays 4 s, paused while hovered or focused. */
export function toaster(): Toaster {
  const root = el("div", { class: "toasts", role: "status", "aria-live": "polite", "aria-relevant": "additions" });
  return {
    root,
    show(message, tone = "info") {
      const closeBtn = button({ label: "Dismiss", icon: "x", iconOnly: true, variant: "ghost", size: "sm" });
      const node = el("div", { class: `toast toast-${tone}` }, [el("div", { class: "toast-msg" }, message), closeBtn, el("span", { class: "toast-bar", "aria-hidden": "true" })]);
      root.appendChild(node);
      requestAnimationFrame(() => node.classList.add("shown"));

      let remaining = TOAST_MS;
      let startedAt = performance.now();
      let handle: number | null = window.setTimeout(dismiss, remaining);
      let paused = 0;
      function pause(): void {
        paused++;
        if (handle === null) return;
        window.clearTimeout(handle);
        handle = null;
        remaining -= performance.now() - startedAt;
        node.classList.add("paused");
      }
      function resume(): void {
        paused = Math.max(0, paused - 1);
        if (paused > 0 || handle !== null) return;
        startedAt = performance.now();
        handle = window.setTimeout(dismiss, Math.max(remaining, 0));
        node.classList.remove("paused");
      }
      function dismiss(): void {
        if (handle !== null) window.clearTimeout(handle);
        handle = null;
        node.classList.add("leaving");
        window.setTimeout(() => node.remove(), prefersReducedMotion() ? 100 : 150);
      }
      node.addEventListener("mouseenter", pause);
      node.addEventListener("mouseleave", resume);
      node.addEventListener("focusin", pause);
      node.addEventListener("focusout", resume);
      closeBtn.addEventListener("click", dismiss);
    },
  };
}

// ---------- Banner ----------

export function banner(o: { tone: "warn" | "info"; title: string; text?: string; action?: HTMLElement }): HTMLDivElement {
  return el("div", { class: o.tone === "info" ? "banner banner-info" : "banner", role: o.tone === "warn" ? "alert" : "status" }, [
    icon(o.tone === "info" ? "info" : "alert"),
    el("div", { class: "banner-text" }, [el("strong", {}, o.title), o.text ? [" ", o.text] : null]),
    o.action ?? null,
  ]);
}

// ---------- Links, chips, progress, definition lists, pager ----------

/** An in-app link (hash links only; the element helper refuses any other href). */
export function link(text: Child, hash: string, className?: string): HTMLAnchorElement {
  return el("a", { href: hash, class: className }, text);
}

/** A filter chip; with `onRemove` it carries a remove button named after the chip. */
export function chip(text: string, o: { onRemove?: () => void; tone?: "fixed" | "default"; title?: string } = {}): HTMLSpanElement {
  const remove =
    o.onRemove !== undefined
      ? el("button", { type: "button", class: "chip-x", "aria-label": `Remove filter ${text}`, title: "Remove", on: { click: () => o.onRemove?.() } }, icon("x", "ico-xs"))
      : null;
  return el("span", { class: o.tone === "fixed" ? "chip chip-fixed" : "chip", title: o.title }, [el("span", { class: "chip-text" }, text), remove]);
}

/** A bar for "used of limit". The fill is a transform (motion spec), set through the CSSOM (the CSP allows no style attribute). */
export function progress(value: number, max: number, label: string, tone: "ok" | "warn" = "ok"): HTMLDivElement {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const fill = el("span", { class: "progress-fill" });
  fill.style.setProperty("--fill", ratio.toFixed(4));
  return el("div", { class: `progress progress-${tone}`, role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": value }, fill);
}

/** A definition list of label/value rows. */
export function dl(rows: { term: Child; value: Child }[], className = "dl"): HTMLDListElement {
  return el(
    "dl",
    { class: className },
    rows.map((r) => [el("dt", {}, r.term), el("dd", {}, r.value)]),
  );
}

/** "1–50 of 123" with previous and next buttons. */
export function pager(o: { from: number; to: number; total: number; onPrev: (() => void) | null; onNext: (() => void) | null; unit?: string }): HTMLDivElement {
  const text = o.total === 0 ? `No ${o.unit ?? "records"}` : `${o.from}–${o.to} of ${o.total}`;
  const prev = button({ label: "Previous page", icon: "chevronLeft", iconOnly: true, size: "sm", variant: "secondary", disabled: o.onPrev === null, onClick: () => o.onPrev?.() });
  const next = button({ label: "Next page", icon: "chevronRight", iconOnly: true, size: "sm", variant: "secondary", disabled: o.onNext === null, onClick: () => o.onNext?.() });
  // Stable keys: after the page is drawn again, focus returns to the same button (src/client/focusKeep.ts).
  prev.setAttribute("data-focus-key", "pager:prev");
  next.setAttribute("data-focus-key", "pager:next");
  return el("div", { class: "table-foot" }, [
    el("span", { "aria-live": "polite" }, text),
    el("div", { class: "actions" }, [prev, next]),
  ]);
}

/** A small inline notice inside a card or panel (same look as the banner, no live region). */
export function note(text: Child, tone: "info" | "warn" = "info"): HTMLDivElement {
  return el("div", { class: tone === "info" ? "note note-info" : "note note-warn" }, [icon(tone === "info" ? "info" : "alert", "ico-sm"), el("div", {}, text)]);
}

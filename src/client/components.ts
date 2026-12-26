/**
 * The component sheet: every component in every state, in the dark and the light theme side by side.
 * Served only under `--components`, without a token or Conduit. All sample data is synthetic.
 * Forced states use the classes `is-hover`, `is-active` and `is-focus`, which the stylesheet treats like the real states.
 */
import { displayNodes, displaySkeleton } from "./addonDisplay.js";
import { displayModel } from "./addons.js";
import { el, icon } from "./dom.js";
import type { Child } from "./el.js";
import { CHANGED_IMAGE, jobImage } from "./jobs.js";
import type { AddonJob, JobsView } from "./types.js";
import { themeSwitch } from "./themeSwitch.js";
import { uploadField } from "./viewAddon.js";
import { jobCard, jobConfirmation } from "./viewJobs.js";
import {
  badge,
  banner,
  button,
  card,
  emptyState,
  input,
  note,
  select,
  sidePanel,
  skeletonRows,
  stat,
  table,
  tabs,
  toaster,
  toggle,
  type BadgeTone,
  type ButtonVariant,
  type Column,
  type SortDir,
} from "./ui.js";

type Theme = "dark" | "light";

const STATES = ["rest", "hover", "active", "focus-visible", "disabled", "loading"] as const;
type State = (typeof STATES)[number];

function forced(state: State): string | undefined {
  return state === "hover" ? "is-hover" : state === "active" ? "is-active" : state === "focus-visible" ? "is-focus" : undefined;
}

function stateCell(label: string, node: Child): HTMLElement {
  return el("div", { class: "state" }, [node, el("span", { class: "state-label" }, label)]);
}

function section(title: string, ...children: Child[]): HTMLElement {
  return el("section", { class: "sheet-section" }, [el("h2", {}, title), ...children]);
}

function sub(text: string): HTMLElement {
  return el("h3", { class: "muted" }, text);
}

// ---------- Synthetic sample data ----------

const COLUMNS: Column[] = [
  { key: "id", label: "id", sortable: true },
  { key: "title", label: "title", sortable: true },
  { key: "status", label: "status", sortable: true },
  { key: "due", label: "due", sortable: true },
  { key: "points", label: "points", numeric: true, sortable: true },
];

const ROWS: Record<string, string>[] = [
  { id: "tsk-0001", title: "Draft the weekly summary", status: "open", due: "14.12.2026", points: "3" },
  { id: "tsk-0002", title: "Review the sample deadlines", status: "done", due: "09.12.2026", points: "1" },
  { id: "tsk-0003", title: "Tidy the example notes", status: "open", due: "18.12.2026", points: "5" },
  { id: "tsk-0004", title: "Check the <script>alert(1)</script> text is shown as text", status: "blocked", due: "21.12.2026", points: "2" },
  { id: "tsk-0005", title: "Plan the next review & retro", status: "open", due: "04.01.2027", points: "8" },
  { id: "tsk-0006", title: "Archive the old fixtures", status: "done", due: "02.12.2026", points: "1" },
  { id: "tsk-0007", title: "Sketch the menu items", status: "open", due: "11.01.2027", points: "3" },
];

// ---------- Sections ----------

function buttons(): HTMLElement {
  const variants: ButtonVariant[] = ["primary", "secondary", "ghost"];
  const groups: HTMLElement[] = [];
  for (const variant of variants) {
    for (const size of ["md", "sm"] as const) {
      groups.push(sub(`${variant}, ${size === "md" ? "36" : "32"} px`));
      groups.push(
        el(
          "div",
          { class: "states" },
          STATES.map((s) =>
            stateCell(s, button({ label: variant === "primary" ? "Save" : variant === "secondary" ? "Filter" : "Cancel", variant, size, icon: variant === "primary" ? "check" : undefined, className: forced(s), disabled: s === "disabled", loading: s === "loading" })),
          ),
        ),
      );
    }
  }
  groups.push(sub("icon, ghost and secondary, 36 and 32 px"));
  groups.push(
    el(
      "div",
      { class: "states" },
      STATES.map((s) =>
        stateCell(
          s,
          el("div", { class: "row" }, [
            button({ label: "Refresh", icon: "refresh", iconOnly: true, variant: "ghost", className: forced(s), disabled: s === "disabled", loading: s === "loading" }),
            button({ label: "Edit", icon: "edit", iconOnly: true, variant: "secondary", className: forced(s), disabled: s === "disabled", loading: s === "loading" }),
            button({ label: "Close", icon: "x", iconOnly: true, variant: "ghost", size: "sm", className: forced(s), disabled: s === "disabled", loading: s === "loading" }),
          ]),
        ),
      ),
    ),
  );
  return section("Buttons", ...groups);
}

function inputs(theme: Theme): HTMLElement {
  const id = (s: string) => `${theme}-${s}`;
  const textStates = el("div", { class: "states states-wide" }, [
    stateCell("rest", input({ id: id("in-rest"), label: "Title", placeholder: "Short title" })),
    stateCell("hover", input({ id: id("in-hover"), label: "Title", value: "Weekly summary", className: "is-hover" })),
    stateCell("focus-visible", input({ id: id("in-focus"), label: "Title", value: "Weekly summary", className: "is-focus" })),
    stateCell("disabled", input({ id: id("in-disabled"), label: "Title", value: "Read only", disabled: true })),
    stateCell("loading", input({ id: id("in-loading"), label: "Linked record", value: "tsk-00", loading: true })),
    stateCell("invalid", input({ id: id("in-invalid"), label: "Points", type: "number", value: "-2", required: true, error: "must be at least 0" })),
  ]);
  const selectStates = el("div", { class: "states states-wide" }, [
    stateCell("rest", select({ id: id("sel-rest"), label: "Status", options: statusOptions(), value: "open" })),
    stateCell("hover", select({ id: id("sel-hover"), label: "Status", options: statusOptions(), value: "open", className: "is-hover" })),
    stateCell("focus-visible", select({ id: id("sel-focus"), label: "Status", options: statusOptions(), value: "done", className: "is-focus" })),
    stateCell("disabled", select({ id: id("sel-disabled"), label: "Status", options: statusOptions(), value: "open", disabled: true })),
    stateCell("invalid", select({ id: id("sel-invalid"), label: "Status", options: statusOptions(), value: "", required: true, error: "choose a value" })),
  ]);
  const types = el("div", { class: "grid grid-3" }, [
    input({ id: id("in-date"), label: "Due", type: "date", value: "2026-12-14", hint: "dd.mm.yyyy in tables" }),
    input({ id: id("in-number"), label: "Estimate", type: "number", step: "any", value: "2.5", hint: "number, sent as JSON" }),
    input({ id: id("in-search"), label: "Find by id", type: "search", placeholder: "tsk-0001" }),
  ]);
  const area = input({ id: id("in-area"), label: "Notes", multiline: true, value: "Plain text only. <b>Markup</b> stays text.", hint: "multi-line text" });
  const toggles = el("div", { class: "states" }, [
    stateCell("off", toggle({ id: id("tg-off"), label: "None" })),
    stateCell("on", toggle({ id: id("tg-on"), label: "None", checked: true })),
    stateCell("hover", toggle({ id: id("tg-hover"), label: "None", className: "is-hover" })),
    stateCell("focus-visible", toggle({ id: id("tg-focus"), label: "None", checked: true, className: "is-focus" })),
    stateCell("disabled", toggle({ id: id("tg-disabled"), label: "None", disabled: true })),
  ]);
  return section("Inputs and selects", sub("text input"), textStates, sub("select"), selectStates, sub("date, number, search, text area"), types, area, sub("switch (the “none” toggle of nullable fields)"), toggles);
}

function statusOptions(): { value: string; label: string }[] {
  return [
    { value: "", label: "Any status" },
    { value: "open", label: "open" },
    { value: "done", label: "done" },
    { value: "blocked", label: "blocked" },
  ];
}

function cards(): HTMLElement {
  const interactive = el(
    "div",
    { class: "states" },
    (["rest", "hover", "active", "focus-visible", "disabled"] as const).map((s) =>
      stateCell(
        s,
        el(
          "a",
          { class: `card card-link${forced(s) ? ` ${forced(s)}` : ""}`, href: "#cards", "aria-disabled": s === "disabled" ? "true" : undefined, tabindex: s === "disabled" ? -1 : undefined },
          stat("12", "due today"),
        ),
      ),
    ),
  );
  const loading = card({ title: "Loading", children: el("div", { class: "stack", "aria-busy": "true" }, [el("span", { class: "skeleton w-50" }), el("span", { class: "skeleton w-90" }), el("span", { class: "skeleton w-70" })]) });
  return section(
    "Cards",
    el("div", { class: "grid grid-3" }, [
      card({ children: stat("128", "records") }),
      card({ children: stat("7", "kinds") }),
      card({ children: stat("OK", "server state", "ok") }),
    ]),
    card({ title: "Card with a head", sub: "Header, actions and content", actions: [button({ label: "Refresh", icon: "refresh", iconOnly: true, variant: "ghost", size: "sm" })], children: el("p", { class: "muted" }, "Cards hold groups of content. The border is decorative; the surface sets the card apart.") }),
    sub("interactive card"),
    interactive,
    sub("loading"),
    loading,
  );
}

function tables(theme: Theme): HTMLElement {
  let sort: { key: string; dir: SortDir } | null = { key: "due", dir: "asc" };
  let selected: number | null = 1;
  const holder = el("div", {});
  const panel = sidePanel();
  const parseDue = (d: string) => d.split(".").reverse().join("");

  function render(): void {
    const rows = [...ROWS];
    if (sort !== null) {
      const { key, dir } = sort;
      rows.sort((a, b) => {
        const va = a[key] ?? "";
        const vb = b[key] ?? "";
        const cmp = key === "points" ? Number(va) - Number(vb) : key === "due" ? parseDue(va).localeCompare(parseDue(vb)) : va.localeCompare(vb);
        return dir === "asc" ? cmp : -cmp;
      });
    }
    const t = table({
      columns: COLUMNS,
      rows,
      caption: "Sample records",
      sort,
      selected,
      onSort: (key) => {
        sort = sort?.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" };
        render();
      },
      onOpen: (i) => {
        selected = i;
        const row = rows[i];
        render();
        // The table was rebuilt: the panel returns focus to the new row.
        const opener = holder.querySelector<HTMLElement>(`tr[data-row="${i}"]`);
        opener?.focus();
        if (row !== undefined) panel.open(detail(row), opener);
      },
      rowClass: (i) => (i === 3 ? "is-hover" : undefined),
    });
    holder.replaceChildren(t);
  }
  render();

  const stateRows = table({
    columns: COLUMNS.slice(0, 3),
    rows: ROWS.slice(0, 4),
    caption: "Row states",
    onOpen: () => undefined,
    selected: 1,
    rowClass: (i) => (i === 2 ? "is-hover" : i === 3 ? "is-focus" : undefined),
  });
  const loading = table({ columns: COLUMNS, rows: [], caption: "Loading", loading: true });
  const empty = table({
    columns: COLUMNS,
    rows: [],
    caption: "Empty",
    empty: emptyState({ icon: "inbox", title: "No records match", text: "Change a filter or clear them all.", action: button({ label: "Clear filters", size: "sm" }) }),
  });
  const foot = el("div", { class: "table-foot" }, [
    `1–${ROWS.length} of 128`,
    el("div", { class: "actions" }, [button({ label: "Previous", icon: "chevronLeft", size: "sm", disabled: true }), button({ label: "Next", size: "sm", icon: "chevronRight" })]),
  ]);
  const node = section(
    "Tables",
    el("p", { class: "muted" }, "Click a header to sort. Tab into the table, then use the arrow keys, Home and End; Enter opens the row in the side panel."),
    holder,
    foot,
    sub("rows: rest, selected, hover, focus-visible"),
    stateRows,
    sub("loading (skeleton rows)"),
    loading,
    sub("empty"),
    empty,
  );
  node.setAttribute("id", `${theme}-tables`);
  for (const n of panel.root) node.appendChild(n);
  return node;
}

function detail(row: Record<string, string>): { title: string; sub: string; body: Child; foot: Child } {
  return {
    title: row.id ?? "record",
    sub: "task",
    body: [
      el("dl", { class: "dl" }, [
        el("dt", {}, "title"),
        el("dd", {}, row.title ?? ""),
        el("dt", {}, "status"),
        el("dd", {}, badge(row.status ?? "", statusTone(row.status))),
        el("dt", {}, "due"),
        el("dd", {}, row.due ?? ""),
        el("dt", {}, "points"),
        el("dd", {}, row.points ?? ""),
        el("dt", {}, "parent"),
        el("dd", {}, el("a", { href: "#tables" }, [icon("link", "ico-sm"), " goal-0002"])),
        el("dt", {}, "hash"),
        el("dd", { class: "mono" }, "sha256:3f9a…c21e"),
      ]),
      el("h3", {}, "tags (array)"),
      el("pre", { class: "pre" }, JSON.stringify(["weekly", "sample"], null, 2)),
    ],
    foot: [button({ label: "Close record", variant: "ghost" }), button({ label: "Edit", icon: "edit", variant: "primary" })],
  };
}

function statusTone(status: string | undefined): BadgeTone {
  return status === "done" ? "ok" : status === "blocked" ? "bad" : status === "open" ? "info" : "neutral";
}

function badges(): HTMLElement {
  const tones: [BadgeTone, string][] = [
    ["ok", "ok"],
    ["warn", "due"],
    ["bad", "blocked"],
    ["info", "open"],
    ["accent", "external"],
    ["neutral", "no session"],
  ];
  return section(
    "Badges",
    el("p", { class: "muted" }, "Text is always --fg; the status colour is the dot and the tint."),
    el("div", { class: "row" }, tones.map(([tone, label]) => badge(label, tone))),
    el("div", { class: "row" }, [el("span", { class: "badge badge-plain" }, "12 records"), el("span", { class: "badge badge-ok badge-plain" }, "changed since the call")]),
  );
}

function tabsSection(theme: Theme): HTMLElement {
  const items = [
    { id: `${theme}-t-records`, label: "Records", count: "128" },
    { id: `${theme}-t-calls`, label: "Calls" },
    { id: `${theme}-t-package`, label: "Package" },
    { id: `${theme}-t-off`, label: "Proposals", disabled: true },
  ];
  let selected = items[0]?.id ?? "";
  const holder = el("div", {});
  function render(): void {
    holder.replaceChildren(
      tabs({ label: "Sample tabs", items, selected, onSelect: (id) => ((selected = id), render()) }),
      el("div", { class: "tab-panel muted", role: "tabpanel", "aria-labelledby": `tab-${selected}` }, `Panel of ${items.find((t) => t.id === selected)?.label ?? ""}. Arrow keys move between tabs.`),
    );
  }
  render();
  const forcedTabs = tabs({
    label: "Tab states",
    items: [
      { id: `${theme}-f-sel`, label: "selected" },
      { id: `${theme}-f-hover`, label: "hover" },
      { id: `${theme}-f-active`, label: "active" },
      { id: `${theme}-f-focus`, label: "focus-visible" },
      { id: `${theme}-f-dis`, label: "disabled", disabled: true },
    ],
    selected: `${theme}-f-sel`,
    onSelect: () => undefined,
    tabClass: (id) => (id.endsWith("hover") ? "is-hover" : id.endsWith("active") ? "is-active" : id.endsWith("focus") ? "is-focus" : undefined),
  });
  return section("Tabs", holder, sub("states"), forcedTabs);
}

function panelSection(): HTMLElement {
  const sample = ROWS[0] ?? {};
  const d = detail(sample);
  const inline = el("aside", { class: "panel panel-inline", "aria-label": "Side panel sample" }, [
    el("div", { class: "panel-head" }, [el("div", {}, [el("h2", {}, d.title), el("div", { class: "panel-sub" }, d.sub)]), button({ label: "Close panel", icon: "x", iconOnly: true, variant: "ghost" })]),
    el("div", { class: "panel-body" }, el("div", { class: "stack" }, d.body)),
    el("div", { class: "panel-foot" }, el("div", { class: "row" }, d.foot)),
  ]);
  return section("Side panel", el("p", { class: "muted" }, "Opens from a table row (above). Escape or the backdrop closes it; focus returns to the row."), inline);
}

function toastSection(): HTMLElement {
  const t = toaster();
  const tones = [
    ["info", "Connection checked"],
    ["ok", "Record tsk-0003 saved"],
    ["warn", "Server config changed"],
    ["bad", "HASH_CONFLICT: reload the record"],
  ] as const;
  const statics = el(
    "div",
    { class: "stack" },
    tones.map(([tone, msg]) => el("div", { class: `toast toast-${tone} static` }, [el("div", { class: "toast-msg" }, msg), button({ label: "Dismiss", icon: "x", iconOnly: true, variant: "ghost", size: "sm" }), el("span", { class: "toast-bar", "aria-hidden": "true" })])),
  );
  const demo = el(
    "div",
    { class: "row" },
    tones.map(([tone, msg]) => button({ label: `Show ${tone} toast`, size: "sm", onClick: () => t.show(msg, tone) })),
  );
  return section("Toast", el("p", { class: "muted" }, "Announced politely, 4 s each, paused while hovered or focused. The bar shows the time left."), statics, demo, t.root);
}

function bannerSection(): HTMLElement {
  return section(
    "Banner",
    banner({ tone: "warn", title: "Conduit is not available.", text: "The dashboard keeps trying.", action: button({ label: "Retry", icon: "refresh", size: "sm" }) }),
    banner({ tone: "warn", title: "Conduit is not available.", text: "Retrying now…", action: button({ label: "Retry", icon: "refresh", size: "sm", loading: true }) }),
    banner({ tone: "info", title: "Server config changed:", text: "reload the page.", action: button({ label: "Reload", size: "sm" }) }),
  );
}

function skeletonSection(): HTMLElement {
  return section(
    "Skeleton rows",
    el("div", { class: "table-wrap" }, el("table", { class: "table" }, [el("caption", { class: "sr-only" }, "Loading"), el("tbody", { "aria-busy": "true" }, skeletonRows(3, 4))])),
    el("div", { class: "stack" }, [el("span", { class: "skeleton w-90" }), el("span", { class: "skeleton w-70" }), el("span", { class: "skeleton w-30" })]),
  );
}

function emptySection(): HTMLElement {
  return section(
    "Empty states",
    el("div", { class: "grid grid-2" }, [
      card({ children: emptyState({ icon: "clock", title: "No calls on this date", text: "Pick another date, or start a session in a model client." }) }),
      card({ children: emptyState({ icon: "plus", title: "No records yet", text: "Records of this kind appear here.", action: button({ label: "Add record", icon: "plus", variant: "primary", size: "sm" }) }) }),
    ]),
  );
}

function navSection(): HTMLElement {
  const item = (label: string, ic: string, cls?: string, current = false) =>
    el("a", { class: `nav-item${cls ? ` ${cls}` : ""}`, href: "#nav", "aria-current": current ? "page" : undefined }, [icon(ic), label]);
  return section(
    "Navigation, theme switch, links",
    el("div", { class: "states" }, [
      stateCell("rest", item("Records", "table")),
      stateCell("hover", item("Records", "table", "is-hover")),
      stateCell("current", item("Home", "home", undefined, true)),
      stateCell("focus-visible", item("Overview", "layers", "is-focus")),
    ]),
    el("div", { class: "states" }, [
      stateCell("rest", forcedSegmented()),
      stateCell("hover", forcedSegmented("is-hover")),
      stateCell("active", forcedSegmented("is-active")),
      stateCell("focus-visible", forcedSegmented("is-focus")),
      stateCell("disabled", forcedSegmented(undefined, true)),
    ]),
    el("div", { class: "row" }, [el("a", { href: "#nav" }, "goal-0002"), el("a", { href: "#nav", class: "is-hover" }, "hover"), el("a", { href: "#nav", class: "is-focus" }, "focus-visible")]),
  );
}

/** A static copy of the theme switch for the state samples (the live one is in the sheet header). */
function forcedSegmented(cls?: string, disabled = false): HTMLElement {
  const items: [string, string, boolean][] = [
    ["monitor", "System", false],
    ["moon", "Dark", true],
    ["sun", "Light", false],
  ];
  return el(
    "div",
    { class: "segmented", role: "radiogroup", "aria-label": "Theme sample" },
    items.map(([ic, label, checked], i) =>
      el("button", { type: "button", role: "radio", class: `segmented-item${i === 2 && cls ? ` ${cls}` : ""}`, "aria-checked": checked ? "true" : "false", "aria-label": label, tabindex: -1, disabled }, icon(ic, "ico-sm")),
    ),
  );
}

// ---------- Addons: sidebar group, report form, result displays and states, About panel ----------

const LONG = "a-very-long-synthetic-value-".repeat(6);

function addonsSection(theme: Theme): HTMLElement {
  const about = (cls?: string) => {
    const b = button({ label: "About", icon: "info", iconOnly: true, size: "sm", variant: "ghost", className: `nav-about${cls ? ` ${cls}` : ""}` });
    b.tabIndex = -1;
    return b;
  };
  const group = (cls?: string, current = false) =>
    el("div", { class: "nav-addon" }, [
      el("div", { class: "nav-addon-head" }, [el("span", { class: "nav-addon-title" }, "Synthetic test addon"), about(cls)]),
      el("div", { class: "nav" }, [
        el("a", { class: "nav-item", href: "#nav", "aria-current": current ? "page" : undefined, tabindex: -1 }, [icon("layers"), el("span", { class: "nav-text" }, "Overview")]),
        el("a", { class: "nav-item", href: "#nav", tabindex: -1 }, [icon("layers"), el("span", { class: "nav-text" }, "Sample files")]),
      ]),
    ]);
  const cards = displayModel(
    { type: "cards", cards: [{ label: "Date", pointer: "/date", format: "date" }, { label: "Notes", pointer: "/noteCount", format: "number" }, { label: "Time", pointer: "/ms", format: "h:mm" }, { label: "Bad time", pointer: "/neg", format: "h:mm" }, { label: "Missing", pointer: "/nope", format: "text" }, { label: "Long text", pointer: "/long", format: "text" }] },
    { date: "2026-12-08", noteCount: 1234, ms: 5_400_000, neg: -1, long: LONG },
  );
  const tableView = { type: "table" as const, pointer: "/findings", columns: [{ label: "Rule", pointer: "/rule" }, { label: "File", pointer: "/file" }, { label: "Path", pointer: "/path" }, { label: "Count", pointer: "/n", format: "number" as const }] };
  const tableModel = displayModel(tableView, {
    findings: [
      { rule: "timezone", file: "intake.json", path: "/settings/timezone", n: 1 },
      { rule: "placeholder-missing", file: "<script>alert(1)</script>.json", path: "/requiredPlaceholders/0", n: "two" },
      { rule: "value-not-placeholder", path: LONG, n: 3 },
    ],
  });
  const listModel = displayModel({ type: "list", pointer: "/files" }, { files: ["sample-a.txt", "sample-b.txt", 42] });
  const runBtn = (state?: "loading" | "disabled") => button({ label: "Run", icon: "refresh", variant: "primary", loading: state === "loading", disabled: state === "disabled" });
  const form = el("div", { class: "form-fields addon-fields" }, [
    input({ id: `${theme}-ad-date`, label: "Date", required: true, type: "date", value: "2026-12-08" }),
    select({ id: `${theme}-ad-sel`, label: "Status (optional)", value: "", options: [{ value: "", label: "—" }, { value: "open", label: "open" }, { value: "done", label: "done" }] }),
    input({ id: `${theme}-ad-num`, label: "Limit", type: "number", step: "1", value: "500", hint: "A whole number from 1 to 100.", error: "Enter a value from 1 to 100." }),
    input({ id: `${theme}-ad-text`, label: "Build", required: true, value: "k18", error: "must match pattern \"^[A-Z][0-9]{3}$\"" }),
  ]);
  return section(
    "Addons: sidebar group, report view and About panel",
    el("p", { class: "muted small" }, "Shown only when an enabled addon has views. Every value of an answer is text; tables carry no title attribute; invalid and missing values are marked, never guessed."),
    sub("sidebar group (About: rest, hover, active, focus-visible; a view current)"),
    el("div", { class: "states states-wide" }, [stateCell("rest", group()), stateCell("hover", group("is-hover")), stateCell("active", group("is-active")), stateCell("focus-visible, current view", group("is-focus", true))]),
    sub("form: controls with inline errors, a form-level message, Run"),
    card({ className: "card-addon-form", children: el("div", { class: "stack" }, [form, note("The arguments were refused: must NOT have additional properties.", "warn"), el("div", { class: "form-actions" }, [runBtn(), el("span", { class: "muted small" }, "Reads only. Nothing is sent until you press Run.")])]) }),
    el("div", { class: "states" }, [stateCell("Run: rest", runBtn()), stateCell("loading", runBtn("loading")), stateCell("disabled", runBtn("disabled"))]),
    sub("result: loading, cards (value, invalid, missing, long), table with a row count, list"),
    el("div", { class: "addon-result stack-lg" }, [
      displaySkeleton("cards"),
      displaySkeleton("table"),
      displayNodes(cards, "Overview"),
      displayNodes(tableModel, "Export check"),
      displayNodes(listModel, "Sample files"),
    ]),
    sub("result states"),
    el("div", { class: "grid grid-2" }, [
      displayNodes(displayModel(tableView, {}), "No data"),
      displayNodes(displayModel(tableView, { findings: [] }), "No items"),
      displayNodes(displayModel(tableView, { findings: "x" }), "Invalid"),
      card({ children: emptyState({ icon: "layers", title: "No result yet", text: "Choose the values and press Run." }) }),
      card({ children: emptyState({ icon: "plug", title: "This view is not available", text: "The addon may be disabled, or Conduit was restarted with other addons. Reload the page to see the addons Conduit has now." }) }),
      card({ children: emptyState({ icon: "alert", title: "A service the addon called did not answer as expected", text: "the service did not answer in time" }) }),
      card({ children: emptyState({ icon: "alert", title: "The action failed", text: "Conduit could not run this action. Its server log has the reason." }) }),
      card({ children: note("No answer within 10 s; the action may still be running.", "warn") }),
    ]),
    sub("About panel body (loading, content)"),
    el("div", { class: "grid grid-2" }, [
      card({ children: el("div", { class: "stack", "aria-hidden": "true" }, [el("span", { class: "skeleton w-90" }), el("span", { class: "skeleton w-70" }), el("span", { class: "skeleton w-50" })]) }),
      card({
        children: el("div", { class: "stack" }, [
          el("p", { class: "addon-about" }, "A synthetic addon for tests and for the live check. It holds no real data."),
          el("h3", { class: "panel-h" }, "Actions on the dashboard"),
          el("ul", { class: "addon-actions" }, [el("li", {}, [el("span", { class: "mono" }, "overview"), el("span", { class: "muted" }, "Counts the notes and lists the sample files of a date (synthetic, dashboard).")])]),
        ]),
      }),
    ]),
  );
}

function uploadSection(theme: Theme): HTMLElement {
  const examples = [
    { state: "No file" },
    { state: "File chosen", size: 5 },
    { state: "Too large", size: 262145, error: "The file is larger than 256 KiB" },
    { state: "Sending", size: 5, sending: true },
    { state: "Result", result: true },
    { state: "Error under the input", size: 5, error: "not base64" },
  ];
  const result = displayModel({ type: "cards", cards: [{ label: "Impressions", pointer: "/impressions", format: "number" }] }, { impressions: 1234 });
  return section("Upload view", examples.map((example, i) => {
    const id = `${theme}-upload-${i}`;
    const file = uploadField(`${id}-file`, [".xlsx"], { error: example.error, disabled: example.sending });
    if (example.size !== undefined) {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(example.size)], "synthetic.xlsx"));
      file.control.files = transfer.files;
    }
    const output = example.sending ? displaySkeleton("cards") : example.result ? displayNodes(result, "Import post analytics") :
      card({ children: emptyState({ icon: "layers", title: "No result yet", text: "Choose a file and press Import." }) });
    return el("div", { class: "stack" }, [
      sub(example.state),
      card({ title: "Import post analytics", className: "card-addon-form", children: el("div", { class: "stack" }, [
        el("div", { class: "form-fields addon-fields" }, [
          input({ id: `${id}-post`, label: "Post id (optional)", value: "p0001", hint: "At most 64 characters." }),
          select({ id: `${id}-window`, label: "Window (optional)", options: [{ value: "", label: "—" }, { value: "impressions-24h", label: "impressions-24h" }, { value: "impressions-7d", label: "impressions-7d" }] }),
        ]),
        file.shell,
        el("div", { class: "form-actions" }, button({ label: "Import", icon: "refresh", variant: "primary", disabled: example.size === undefined, loading: example.sending })),
      ]) }),
      output,
    ]);
  }));
}

// A synthetic landscape drawn with four indexed PNG colours for the draft preview example.
const SHEET_JOB_IMAGE = "iVBORw0KGgoAAAANSUhEUgAAAGAAAAA2CAMAAAAPkWzgAAAADFBMVEVzn7v/4astXFtKhonHMA8wAAAAiUlEQVR4nO3UQQ6AIAxE0Rbuf2cTSYhRlEJnVs4/wLxFk5oppRB5izxPI9zJAhtwJwsCBKAFwj4foP8i/jdVSv26Mog6jkO+1vNIYD1BRNc3jbX5sFFbG+tndZal5gOEJeenhKXnJ8bOaZcIGPBGAIExAQVGBhp4EHjgZlCAq8ECukEEGkIGSjkASykOALFg+TQAAAAASUVORK5CYII=";

function jobsSection(theme: Theme): HTMLElement {
  const serviceResponse = [{ label: "Service response", pointer: "/detail", format: "text" }] as const;
  const view: JobsView = {
    id: "jobs", title: "Jobs", type: "jobs", action: "start_job", draftAction: "draft_job", checkAction: "check_job",
    cost: "/cost", input: "image", draft: [{ label: "Prompt", pointer: "/prompt", format: "text" }, { label: "Audio", pointer: "/audio", format: "boolean" }],
    answers: { accepted: [...serviceResponse], rejected: [...serviceResponse], notSent: [...serviceResponse], done: [...serviceResponse],
      failed: [...serviceResponse], running: [{ label: "Current progress", pointer: "/detail", format: "text" }] },
  };
  const job: AddonJob = {
    addon: "synthetic", action: view.draftAction, requestKey: "synthetic-sheet", state: "draft",
    t: Date.UTC(2026, 11, 10, 9), tChanged: Date.UTC(2026, 11, 10, 9, 15),
    draft: { prompt: "Drifting clouds over a quiet field", audio: false, cost: 0.12349 }, answer: null, answerWithheld: false, inputSha256: "0".repeat(64),
  };
  const image = jobImage({ matches: true, base64: SHEET_JOB_IMAGE });
  const preview = el("div", { class: "job-preview" });
  if (image.kind === "image") {
    const url = URL.createObjectURL(image.blob);
    const release = () => URL.revokeObjectURL(url);
    const img = el("img", { alt: "Synthetic draft input", on: { load: release, error: release } });
    img.src = url;
    preview.append(img);
  }
  const draftControls = (hasPreview: boolean) => el("div", { class: "form-actions" }, [
    button({ label: "Show image", disabled: hasPreview }), button({ label: "Generate", variant: "primary" }), button({ label: "Discard" }),
  ]);
  const examples: { title: string; fields: Partial<AddonJob>; controls?: Child; running?: AddonJob["answer"] }[] = [
    { title: "Draft without preview", fields: {}, controls: draftControls(false) },
    { title: "Draft with preview", fields: {}, controls: [draftControls(true), preview] },
    { title: "Image changed", fields: {}, controls: [el("div", { class: "form-actions" }, button({ label: "Discard" })), note(CHANGED_IMAGE, "warn")] },
    { title: "Pending", fields: { state: "pending", tStart: job.tChanged } },
    { title: "Submitted", fields: { state: "submitted", answerOf: "accepted", answer: { detail: "Accepted by the service." } }, controls: button({ label: "Check" }) },
    { title: "Running check answer", fields: { state: "submitted" }, running: { detail: "Still rendering." }, controls: button({ label: "Check" }) },
    { title: "Done with file", fields: { state: "done", answerOf: "done", answer: { detail: "Video saved." }, file: { output: "videos", name: "synthetic-video.mp4", bytes: 2048 } } },
    { title: "Failed", fields: { state: "failed", answerOf: "failed", answer: { detail: "Rendering failed." } } },
    { title: "Rejected", fields: { state: "rejected", answerOf: "rejected", answer: { detail: "The service rejected this job." } } },
    { title: "Refused by addon", fields: { state: "refused", answerOf: "notSent", answer: { detail: "The estimate expired." } } },
    { title: "Refused by Conduit", fields: { state: "refused", answerOf: "core", answer: { reason: "input-unreadable" } } },
    { title: "Uncertain", fields: { state: "uncertain" } },
    { title: "Discarded", fields: { state: "discarded" } },
    { title: "Withheld answer", fields: { state: "rejected", answerOf: "rejected", answerWithheld: true } },
  ];
  const confirmations = [
    { id: "confirmation", label: "Generate confirmation", draft: job.draft },
    { id: "unknown-cost", label: "Confirmation with unknown cost", draft: { prompt: job.draft.prompt, audio: job.draft.audio } },
  ];
  return section("Job cards",
    examples.map(({ title, fields, controls, running }) => el("div", { class: "stack" }, [sub(title), jobCard(view, { ...job, ...fields }, controls, running)])),
    confirmations.map(({ id, label, draft }) => {
      const confirmation = jobConfirmation("Synthetic video jobs", view, { ...job, draft }, () => {}, () => {});
      const dialogTitle = `${theme}-job-${id}`;
      return el("div", { class: "stack" }, [
        sub(label),
        el("aside", { class: "panel panel-inline", role: "dialog", "aria-labelledby": dialogTitle }, [
          el("div", { class: "panel-head" }, [el("h2", { id: dialogTitle }, confirmation.title), button({ label: "Close panel", icon: "x", iconOnly: true, variant: "ghost" })]),
          el("div", { class: "panel-body" }, confirmation.body),
          el("div", { class: "panel-foot" }, el("div", { class: "row" }, confirmation.foot)),
        ]),
      ]);
    }),
  );
}

function column(theme: Theme): HTMLElement {
  return el("div", { class: `sheet-col theme-${theme}`, "data-theme-scope": theme }, [
    el("div", { class: "sheet-col-head" }, [el("h1", {}, theme === "dark" ? "Dark" : "Light"), el("span", { class: "muted" }, theme === "dark" ? ":root, color-scheme: dark" : "data-theme=\"light\" or the system's light setting")]),
    buttons(),
    inputs(theme),
    cards(),
    tables(theme),
    badges(),
    tabsSection(theme),
    panelSection(),
    toastSection(),
    bannerSection(),
    skeletonSection(),
    emptySection(),
    navSection(),
    addonsSection(theme),
    uploadSection(theme),
    jobsSection(theme),
  ]);
}

const app = document.getElementById("app");
if (app !== null) {
  app.appendChild(
    el("div", { class: "sheet" }, [
      el("header", { class: "sheet-head" }, [
        el("span", { class: "brand-mark" }, icon("conduit", "ico-sm")),
        el("div", {}, [el("h1", {}, "Component sheet"), el("div", { class: "muted" }, "Conduit Dashboard. Every component in every state, in both themes.")]),
        el("div", { class: "actions" }, [el("span", { class: "muted" }, "Page theme"), themeSwitch(false)]),
      ]),
      el("main", { class: "sheet-cols" }, [column("dark"), column("light")]),
    ]),
  );
}

/**
 * The drawing of an addon display: cards, a table or a list from a `DisplayModel` of `addons.ts`. Safe by
 * construction: every value of an answer reaches the DOM as a text node through the element helper. No value becomes an attribute,
 * a link or markup; addon tables leave out the cells' `title` attribute (`noCellTitle`). Labels from `dash_meta` are text only.
 */
import { cellText, countText, type CellModel, type DisplayModel } from "./addons.js";
import { el } from "./dom.js";
import type { Child } from "./el.js";
import { badge, card, emptyState, table, type Column } from "./ui.js";

/** One value: its text, an "invalid" marker, or the empty marker of a missing value (never 0 or a guess). */
export function cellNode(c: CellModel | undefined): Child {
  if (c === undefined || c.kind === "missing") return [el("span", { class: "muted", "aria-hidden": "true" }, "—"), el("span", { class: "sr-only" }, "no value")];
  if (c.kind === "invalid") return badge("invalid", "warn");
  return c.text;
}

const NO_DATA = { icon: "inbox", title: "No data", text: "The answer has no value where this view looks." };
const NO_ITEMS = { icon: "inbox", title: "No items", text: "The answer holds an empty list." };
const INVALID = { icon: "alert", title: "The answer does not fit this view", text: "Where this view expects a list, the answer holds something else." };

function stateCard(state: "no-data" | "invalid" | "empty"): HTMLElement {
  return card({ children: emptyState(state === "no-data" ? NO_DATA : state === "empty" ? NO_ITEMS : INVALID) });
}

/** The nodes of a display for one answer. `caption` names the table for screen readers (the view title). */
export function displayNodes(m: DisplayModel, caption: string): HTMLElement {
  if (m.type === "cards") {
    return el(
      "div",
      { class: "grid addon-cards" },
      m.cards.map((c) => card({ className: "card-stat", children: el("div", { class: "stat" }, [el("div", { class: "stat-value addon-value" }, cellNode(c.cell)), el("div", { class: "stat-label" }, c.label)]) })),
    );
  }
  if (m.state !== "rows" && m.state !== "items") return stateCard(m.state);
  if (m.type === "list") {
    return card({
      children: el("div", { class: "stack" }, [
        el("ul", { class: "addon-list" }, m.items.map((it) => el("li", {}, cellNode(it)))),
        el("p", { class: "muted small" }, countText(m.items.length, "item", "items")),
      ]),
    });
  }
  const columns: Column[] = m.columns.map((c) => ({ key: c.key, label: c.label, numeric: c.numeric }));
  // The row texts are only used by `table()` when no `cell` node is given; the cells below draw every value as a text node.
  const rows = m.rows.map((r) => Object.fromEntries(m.columns.map((c) => [c.key, cellText(r.get(c.key) ?? { kind: "missing" })])));
  return card({
    className: "card-table",
    children: el("div", { class: "stack" }, [
      table({ columns, rows, caption, noCellTitle: true, cell: (_row, key, i) => cellNode(m.rows[i]?.get(key)) }),
      el("p", { class: "muted small addon-count" }, countText(m.rows.length, "row", "rows")),
    ]),
  });
}

/** The loading skeleton of a display, shaped like the display it stands for. */
export function displaySkeleton(type: DisplayModel["type"]): HTMLElement {
  const lines = (...w: string[]) => el("div", { class: "stack", "aria-hidden": "true" }, w.map((x) => el("span", { class: `skeleton ${x}` })));
  if (type === "cards") return el("div", { class: "grid addon-cards", "aria-hidden": "true" }, [0, 1, 2].map(() => card({ className: "card-stat", children: lines("w-30", "w-70") })));
  return card({ children: lines("w-90", "w-70", "w-90", "w-50") });
}

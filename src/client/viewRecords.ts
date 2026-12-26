/**
 * Records: one kind's table with typed filters, sort on scalar columns, paging of 50, and the detail panel.
 * Generic: columns, filters and labels come from `dash_meta` (the kind's schema) and from a plugin's template, never from code.
 *
 * Presets, three states:
 * - no preset: the columns and order of the kind's default template when a visible plugin gives one, otherwise the default columns
 *   and no order; no fixed filter;
 * - a resolved preset: its template (crumb, label, columns, order, fixed `where`);
 * - an unresolved preset (no visible plugin knows it, or it shows another kind): no `dash_records` and no `get`, no detail panel; a
 *   note with a link to the kind's records without the preset. The address stays as it is.
 */
import type { AppContext } from "./context.js";
import type { ViewContext } from "./pluginTypes.js";
import { clear, el, icon } from "./dom.js";
import type { Child } from "./el.js";
import { formatJson, formatValue, plural } from "./format.js";
import { formatHash, recordsHash, type Filter, type Route } from "./hash.js";
import { toolName } from "./forms.js";
import { columnsOf, describeWhere, filterableFields, filtersToWhere, kindOf, pageInfo, recordsQuery, sortableFields } from "./records.js";
import { fieldsOf, parseTyped, type FieldInfo } from "./schema.js";
import type { GetAnswer, MetaKind, RecordsAnswer, RecordValue } from "./types.js";
import { badge, button, card, chip, emptyState, link, note, pager, table, type Column } from "./ui.js";

type RecordsRoute = Extract<Route, { view: "records" }>;

/** Offsets of the pages before the current one, per query, so "Previous" returns to the exact start after a cut page. */
const pageStarts = new Map<string, number[]>();

export async function renderRecords(ctx: AppContext, content: HTMLElement, route: RecordsRoute): Promise<void> {
  const meta = ctx.meta;
  const kind = kindOf(meta, route.kind);
  if (kind === undefined) {
    ctx.header("Records", route.kind);
    content.appendChild(card({ children: emptyState({ icon: "inbox", title: "This kind is not configured", text: "Pick a kind in the sidebar.", action: link("Go to Home", "#/home", "btn btn-secondary") }) }));
    return;
  }
  const answer = ctx.preset(kind.name, route.preset);
  const addTool = toolName(kind, "add");
  const defaultCrumb = kind.part === "external" ? "Records · external" : "Records";
  const addButton = addTool !== null ? button({ label: `New ${kind.write?.noun ?? "record"}`, icon: "plus", variant: "primary", size: "sm", onClick: () => ctx.go(formatHash({ view: "form", tool: addTool, id: null })) }) : undefined;
  if (answer === "unresolved") {
    // Nothing is read: the fixed filters of this preset are not known, so no unfiltered rows are shown in its place.
    ctx.header(defaultCrumb, kind.name, addButton);
    content.appendChild(
      card({
        children: emptyState({
          icon: "filter",
          title: "This view is not available",
          text: "Its filters come from a part of the dashboard that is not active now, so no records were loaded.",
          action: link(`Show all ${kind.name} records`, recordsHash(kind.name), "btn btn-secondary"),
        }),
      }),
    );
    return;
  }
  // A template: the preset's, or (no preset) the kind's default template, whose fixed filters are never applied.
  const template = answer;
  const presetTemplate = route.preset !== null ? template : null;
  const label = presetTemplate?.label;
  ctx.header(presetTemplate?.crumb ?? defaultCrumb, label ?? kind.name, addButton);

  const columns = columnsOf(kind, template?.columns);
  const fields = new Map(fieldsOf(kind.schema).map((f) => [f.name, f]));
  const sortable = sortableFields(kind);
  const order = template?.order ?? [];
  const base = presetTemplate?.where ?? [];
  const checked = filtersToWhere(kind, route.filters);
  const activeSort = route.sort ?? (order[0] !== undefined ? { field: order[0].field, dir: order[0].dir } : null);

  const navigate = (patch: Partial<RecordsRoute>): void => ctx.go(formatHash({ ...route, open: null, ...patch }));

  // Filters.
  const filterBar = filterControls(kind, route, navigate);
  const chips = el("div", { class: "chips", "aria-label": "Active filters" }, [
    ...base.map((w) => chip(describeWhere(w), { tone: "fixed", title: "A fixed filter of this view" })),
    ...route.filters.map((f, i) =>
      chip(`${f.field} = ${f.value}`, { onRemove: () => navigate({ filters: route.filters.filter((_, j) => j !== i), offset: 0 }) }),
    ),
    route.filters.length > 0 ? button({ label: "Clear filters", variant: "ghost", size: "sm", onClick: () => navigate({ filters: [], offset: 0 }) }) : null,
  ]);

  const noticeSlot = el("div", {});
  const tableSlot = el("div", {}, table({ caption: `${kind.name} records`, columns: columns.map((c) => ({ key: c, label: c })), rows: [], loading: true }));
  const footSlot = el("div", {});
  content.appendChild(
    card({
      className: "card-table",
      children: [el("div", { class: "toolbar" }, [filterBar]), base.length + route.filters.length > 0 ? chips : null, noticeSlot, tableSlot, footSlot],
    }),
  );

  if (!checked.ok) {
    tableSlot.replaceChildren(
      emptyState({ icon: "filter", title: "A filter does not fit this kind", text: checked.problems.map((p) => `${p.filter.field} = ${p.filter.value}: ${p.message}`).join("; ") }),
    );
    return;
  }

  const query = recordsQuery({ kind: kind.name, base, filters: checked.where, sort: route.sort, baseOrder: order, offset: route.offset });
  const res = await ctx.call<RecordsAnswer>("dash_records", { ...query });
  if (!ctx.current()) return;
  if (!res.ok) {
    const e = res.error;
    const text =
      e.code === "BLOCKED"
        ? `The kind is blocked or was not loaded.${blockedErrors(e.details)}`
        : e.code === "INVALID_REQUEST"
          ? `Conduit refused the query: ${issueText(e.details) || e.message}`
          : e.code === "UNAVAILABLE"
            ? "No answer from Conduit. The table loads again once it answers."
            : `${e.code}: ${e.message}`;
    tableSlot.replaceChildren(emptyState({ icon: e.code === "BLOCKED" ? "alert" : "inbox", title: e.code === "BLOCKED" ? "Blocked kind" : "The records could not be read", text }));
    return;
  }

  const a = res.value;
  if (a.notice !== undefined) noticeSlot.appendChild(note(a.notice));
  const items = a.items;
  const cols: Column[] = columns.map((c) => {
    const f = fields.get(c);
    return { key: c, label: c, numeric: f?.type === "integer" || f?.type === "number", sortable: sortable.has(c) };
  });
  const rows = items.map((it) => Object.fromEntries(columns.map((c) => [c, formatValue(it.record[c], fields.get(c)?.format)])));
  let selected: number | null = null;
  const draw = (): void => {
    tableSlot.replaceChildren(
      table({
        caption: `${kind.name} records${label !== undefined ? `, ${label}` : ""}`,
        columns: cols,
        rows,
        sort: activeSort !== null ? { key: activeSort.field, dir: activeSort.dir } : null,
        onSort: (key) => navigate({ sort: { field: key, dir: activeSort?.field === key && activeSort.dir === "asc" ? "desc" : "asc" }, offset: 0 }),
        selected,
        onOpen: (i) => {
          const it = items[i];
          if (it === undefined) return;
          selected = i;
          for (const r of tableSlot.querySelectorAll<HTMLElement>("tr[data-row]")) {
            if (r.getAttribute("data-row") === String(i)) r.setAttribute("aria-selected", "true");
            else r.removeAttribute("aria-selected");
          }
          const opener = tableSlot.querySelector<HTMLElement>(`tr[data-row="${i}"]`);
          ctx.replace(formatHash({ ...route, open: String(it.record.id) }));
          openDetail(ctx, kind, it.record, it.hash, a.notice ?? null, opener, () => {
            if (ctx.current()) ctx.replace(formatHash({ ...route, open: null }));
          });
        },
        cell: (row, key, i) => {
          const f = fields.get(key);
          const v = items[i]?.record[key];
          if (key === "id") return el("span", { class: "mono" }, row[key] ?? "");
          if (v === undefined) return el("span", { class: "muted" }, "—");
          if (v === null) return el("span", { class: "muted" }, "none");
          if (kind.write?.lifecycle?.field === key && typeof v === "string") return badge(v, v === kind.write.lifecycle.closed ? "neutral" : "info");
          if (f?.type === "enum" && typeof v === "string" && f.enumValues.length <= 6) return el("span", { class: "tag" }, v);
          return undefined;
        },
        empty: emptyState({ icon: "inbox", title: "No records match", text: route.filters.length > 0 ? "Remove a filter to see more." : `${kind.name} has no records.` }),
      }),
    );
  };
  draw();

  // Paging.
  const key = JSON.stringify(query.where ?? []) + JSON.stringify(query.order ?? []) + kind.name;
  const starts = pageStarts.get(key) ?? [];
  const info = pageInfo(route.offset, items.length, a.total, a.truncated);
  footSlot.appendChild(
    pager({
      ...info,
      onPrev:
        route.offset > 0
          ? () => {
              const prev = starts.pop() ?? Math.max(0, route.offset - query.limit);
              pageStarts.set(key, starts);
              navigate({ offset: prev });
            }
          : null,
      onNext:
        info.next !== null
          ? () => {
              pageStarts.set(key, [...starts, route.offset]);
              navigate({ offset: info.next as number });
            }
          : null,
    }),
  );
  if (a.truncated) footSlot.appendChild(el("p", { class: "muted small" }, "This page was cut at the answer size limit; Next continues after the last row."));

  // A record named in the address (a link from another page, or Find).
  if (route.open !== null) {
    const idx = items.findIndex((it) => it.record.id === route.open);
    if (idx >= 0) {
      selected = idx;
      draw();
      const it = items[idx] as (typeof items)[number];
      openDetail(ctx, kind, it.record, it.hash, a.notice ?? null, null, () => {
        if (ctx.current()) ctx.replace(formatHash({ ...route, open: null }));
      });
    } else {
      const got = await ctx.call<GetAnswer>("get", { kind: kind.name, ids: [route.open] });
      if (!ctx.current()) return;
      const found = got.ok ? got.value.items[0] : undefined;
      if (found !== undefined) {
        openDetail(ctx, kind, found.record, found.hash, found.notice ?? null, null, () => {
          if (ctx.current()) ctx.replace(formatHash({ ...route, open: null }));
        });
      } else {
        ctx.toasts.show(got.ok ? `No record ${route.open} in ${kind.name}` : `The record could not be read: ${got.error.code}`, "warn");
        ctx.replace(formatHash({ ...route, open: null }));
      }
    }
  }
}

function issueText(details: unknown): string {
  return Array.isArray(details)
    ? details
        .filter((d): d is { path: string; message: string } => typeof d === "object" && d !== null && typeof (d as { path?: unknown }).path === "string")
        .map((d) => `${d.path} ${d.message}`)
        .join("; ")
    : "";
}

function blockedErrors(details: unknown): string {
  const errors = typeof details === "object" && details !== null ? (details as { errors?: unknown }).errors : undefined;
  return Array.isArray(errors) && errors.length > 0 ? ` ${errors.filter((x) => typeof x === "string").join("; ")}` : "";
}

// ---------- Filter controls ----------

let filterSeq = 0;

function filterControls(kind: MetaKind, route: RecordsRoute, navigate: (p: Partial<RecordsRoute>) => void): HTMLElement {
  const fields = filterableFields(kind);
  if (fields.length === 0) return el("span", { class: "muted small" }, "No field of this kind can be filtered.");
  const n = ++filterSeq;
  const fieldSel = el(
    "select",
    { class: "select select-sm", id: `filter-field-${n}`, "aria-label": "Filter field" },
    fields.map((f) => el("option", { value: f.name }, f.name)),
  );
  const valueSlot = el("span", { class: "filter-value" });
  const error = el("span", { class: "field-error filter-error", id: `filter-error-${n}`, hidden: true });
  let control: HTMLInputElement | HTMLSelectElement = el("input", { class: "input input-sm" });

  const build = (): void => {
    const f = fields.find((x) => x.name === fieldSel.value) as FieldInfo;
    control = valueControl(f, n);
    clear(valueSlot);
    valueSlot.appendChild(control.tagName === "SELECT" ? el("span", { class: "select-wrap" }, [control, icon("chevronDown", "ico-sm")]) : control);
    error.hidden = true;
  };
  fieldSel.addEventListener("change", build);
  build();

  const form = el("form", { class: "filter-form", "aria-label": "Add a filter" }, [
    el("span", { class: "filter-icon", "aria-hidden": "true" }, icon("filter", "ico-sm")),
    el("span", { class: "select-wrap" }, [fieldSel, icon("chevronDown", "ico-sm")]),
    el("span", { class: "filter-eq", "aria-hidden": "true" }, "="),
    valueSlot,
    button({ label: "Add filter", size: "sm", variant: "secondary", type: "submit" }),
    error,
  ]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = fields.find((x) => x.name === fieldSel.value) as FieldInfo;
    const text = control.value;
    if (text.trim() === "") {
      showError("Enter a value");
      return;
    }
    const parsed = parseTyped(f, text);
    if (!parsed.ok) {
      showError(parsed.message);
      return;
    }
    const filters: Filter[] = [...route.filters.filter((x) => x.field !== f.name), { field: f.name, value: String(parsed.value) }];
    navigate({ filters, offset: 0 });
  });
  function showError(msg: string): void {
    error.textContent = msg;
    error.hidden = false;
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", error.id);
    control.focus();
  }
  return form;
}

function valueControl(f: FieldInfo, n: number): HTMLInputElement | HTMLSelectElement {
  const id = `filter-value-${n}`;
  const label = `Value of ${f.name}`;
  if (f.type === "enum" || f.type === "boolean") {
    const values = f.type === "boolean" ? ["true", "false"] : f.enumValues.map(String);
    return el("select", { class: "select select-sm", id, "aria-label": label }, values.map((v) => el("option", { value: v }, v)));
  }
  if (f.type === "date") return el("input", { class: "input input-sm", id, type: "date", "aria-label": label });
  if (f.type === "integer" || f.type === "number") {
    return el("input", { class: "input input-sm", id, type: "number", step: f.type === "integer" ? "1" : "any", inputmode: f.type === "integer" ? "numeric" : "decimal", "aria-label": label });
  }
  return el("input", { class: "input input-sm", id, type: "text", "aria-label": label, autocomplete: "off", maxlength: 500 });
}

// ---------- Detail panel ----------

/** The detail panel of one record: every field, the hash, provenance and lifecycle fields named, links, edit and close. */
export function openDetail(ctx: Pick<ViewContext, "panel" | "go">, kind: MetaKind, record: RecordValue, hash: string, notice: string | null, opener: HTMLElement | null, onClose?: () => void): void {
  const w = kind.write;
  const fields = fieldsOf(kind.schema);
  const known = new Set(fields.map((f) => f.name));
  const names = [...fields.map((f) => f.name), ...Object.keys(record).filter((k) => !known.has(k))].filter((n) => record[n] !== undefined);
  const roles = new Map<string, string>();
  if (w?.lifecycle) {
    roles.set(w.lifecycle.field, "lifecycle");
    if (w.lifecycle.closedOnField !== undefined) roles.set(w.lifecycle.closedOnField, "lifecycle: closed on");
    if (w.lifecycle.reasonField !== undefined) roles.set(w.lifecycle.reasonField, "lifecycle: reason");
  }
  if (w?.provenance?.created !== undefined) roles.set(w.provenance.created, "provenance: created");
  if (w?.provenance?.changed !== undefined) roles.set(w.provenance.changed, "provenance: changed");

  const rows: Child[] = [];
  for (const name of names) {
    const v = record[name];
    const f = fields.find((x) => x.name === name);
    const target = kind.links[name];
    const role = roles.get(name) ?? (target !== undefined ? `link to ${target}` : undefined);
    let value: Child;
    if (target !== undefined && typeof v === "string") value = link([icon("link", "ico-xs"), v], recordsHash(target, v), "rec-link");
    else if (v !== null && typeof v === "object") value = el("pre", { class: "pre" }, formatJson(v));
    else if (v === null) value = el("span", { class: "muted" }, "none");
    else value = formatValue(v, f?.format);
    rows.push(el("div", { class: "detail-row" }, [el("div", { class: "detail-term" }, [el("span", { class: "mono" }, name), role !== undefined ? el("span", { class: "detail-role" }, role) : null]), el("div", { class: "detail-value" }, value)]));
  }

  const closedNow = w?.lifecycle !== null && w?.lifecycle !== undefined && record[w.lifecycle.field] === w.lifecycle.closed;
  const editTool = toolName(kind, "edit");
  const closeTool = toolName(kind, "close");
  const id = String(record.id);
  const foot: Child[] = [];
  if (editTool !== null) foot.push(button({ label: "Edit", icon: "edit", variant: "secondary", disabled: closedNow, onClick: () => ctx.go(formatHash({ view: "form", tool: editTool, id })) }));
  if (closeTool !== null) foot.push(button({ label: w?.lifecycle ? `Close as ${w.lifecycle.closed}` : "Close", icon: "check", variant: "primary", disabled: closedNow, onClick: () => ctx.go(formatHash({ view: "form", tool: closeTool, id })) }));

  ctx.panel.open(
    {
      title: id,
      sub: `${kind.name} · ${kind.part === "external" ? "external" : "state"}${closedNow ? ` · ${w?.lifecycle?.closed}` : ""}`,
      body: [
        notice !== null ? note(notice) : null,
        closedNow ? note(`This record is ${w?.lifecycle?.closed}; closed records cannot be changed.`) : null,
        el("div", { class: "detail" }, rows),
        el("div", { class: "detail-hash" }, [el("span", { class: "muted" }, "hash"), el("code", {}, hash)]),
        el("p", { class: "muted small" }, `${plural(names.length, "field")}. Links open the linked record.`),
      ],
      foot: foot.length > 0 ? foot : undefined,
    },
    opener,
    onClose,
  );
}


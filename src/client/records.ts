/**
 * The Records view model. Pure: columns, typed filters, sort, the `dash_records` arguments and paging.
 * Columns, order and fixed filters come from a plugin's template; without one the default columns
 * are `id` plus the top-level scalar properties in schema order, without `kind`, `schemaVersion`, objects and arrays, at most
 * MAX_DEFAULT_COLUMNS in all: the table shows what fits and scrolls sideways for the rest.
 */
import type { Filter } from "./hash.js";
import { fieldsOf, isScalar, parseTyped, type FieldInfo } from "./schema.js";
import type { Meta, MetaKind, Order, Where } from "./types.js";

export const PAGE_SIZE = 50;
/** The most default columns, `id` included: the same limit as a configured `columns` list (1 to 12). */
export const MAX_DEFAULT_COLUMNS = 12;
const ENVELOPE = new Set(["id", "kind", "schemaVersion"]);

export function kindOf(meta: Meta, name: string): MetaKind | undefined {
  return meta.kinds.find((k) => k.name === name);
}

export function defaultColumns(kind: MetaKind): string[] {
  const scalars = fieldsOf(kind.schema).filter((f) => !ENVELOPE.has(f.name) && isScalar(f));
  return ["id", ...scalars.slice(0, MAX_DEFAULT_COLUMNS - 1).map((f) => f.name)];
}

/** The columns of a template, or the default columns when it gives none. */
export function columnsOf(kind: MetaKind, columns: readonly string[] | undefined): string[] {
  return columns !== undefined && columns.length > 0 ? [...columns] : defaultColumns(kind);
}

/** Fields that can be filtered (no filter on arrays and objects; fixed envelope fields are left out). */
export function filterableFields(kind: MetaKind): FieldInfo[] {
  return fieldsOf(kind.schema).filter((f) => isScalar(f) && !f.fixed && f.type !== "date-time");
}

/** Fields that can be sorted: scalar columns. */
export function sortableFields(kind: MetaKind): Set<string> {
  return new Set(fieldsOf(kind.schema).filter((f) => isScalar(f) || f.name === "id").map((f) => f.name));
}

export type FilterCheck = { ok: true; where: Where[] } | { ok: false; problems: { filter: Filter; message: string }[] };

/** The `where` list of the user's filters, each value as its typed JSON (`eq` on every type). */
export function filtersToWhere(kind: MetaKind, filters: readonly Filter[]): FilterCheck {
  const fields = new Map(filterableFields(kind).map((f) => [f.name, f]));
  const where: Where[] = [];
  const problems: { filter: Filter; message: string }[] = [];
  for (const filter of filters) {
    const f = fields.get(filter.field);
    if (f === undefined) {
      problems.push({ filter, message: "This field cannot be filtered" });
      continue;
    }
    const parsed = parseTyped(f, filter.value);
    if (!parsed.ok) problems.push({ filter, message: parsed.message });
    else where.push({ field: f.name, op: "eq", value: { const: parsed.value } });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, where };
}

export interface RecordsQuery {
  kind: string;
  where?: Where[];
  order?: Order[];
  offset: number;
  limit: number;
}

/** The `dash_records` arguments: the template's `where` first, then the user's filters; the clicked sort replaces the base order. */
export function recordsQuery(o: { kind: string; base: readonly Where[]; filters: readonly Where[]; sort: Order | null; baseOrder: readonly Order[]; offset: number }): RecordsQuery {
  const where = [...o.base, ...o.filters];
  const order = o.sort !== null ? [o.sort] : [...o.baseOrder];
  return { kind: o.kind, ...(where.length > 0 ? { where } : {}), ...(order.length > 0 ? { order } : {}), offset: o.offset, limit: PAGE_SIZE };
}

export interface PageInfo {
  from: number;
  to: number;
  total: number;
  next: number | null;
}

/** Paging: with `truncated`, the next page starts at `offset + items.length`. */
export function pageInfo(offset: number, itemCount: number, total: number, truncated: boolean): PageInfo {
  // A full page ends at offset + limit; a cut page ends earlier. Either way the next page starts where this one ended.
  const end = offset + itemCount;
  const more = itemCount > 0 && (truncated || end < total) && end < total;
  return { from: itemCount === 0 ? 0 : offset + 1, to: end, total, next: more ? end : null };
}

/** How a `where` entry reads in a chip: "status = open", "due ≤ today + 7". */
export function describeWhere(w: Where): string {
  const op = { eq: "=", in: "in", contains: "contains", exists: "exists", lte: "≤", gte: "≥" }[w.op];
  if ("today" in w.value) {
    const n = w.value.today;
    return `${w.field} ${op} ${n === 0 ? "today" : n > 0 ? `today + ${n}` : `today − ${-n}`}`;
  }
  const c = w.value.const;
  return `${w.field} ${op} ${Array.isArray(c) ? c.join(", ") : String(c)}`;
}

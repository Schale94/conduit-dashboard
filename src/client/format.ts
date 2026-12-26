/**
 * Formatting and calendar dates (dates dd.mm.yyyy, times HH:MM local). Pure: no DOM, testable in Node.
 * Calendar dates (YYYY-MM-DD) are handled as plain dates with UTC arithmetic, so no time zone can shift them.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = DATE.exec(s);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function toUtc(date: string): Date {
  const m = DATE.exec(date);
  if (m === null) throw new Error("not a date");
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCFullYear(Number(m[1]));
  return dt;
}

function fromUtc(dt: Date): string {
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  return `${y}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** The date `days` after `date` (negative: before). */
export function addDays(date: string, days: number): string {
  const dt = toUtc(date);
  dt.setUTCDate(dt.getUTCDate() + days);
  return fromUtc(dt);
}

/** ISO weekday: Monday 1 to Sunday 7. */
export function isoWeekday(date: string): number {
  const d = toUtc(date).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Monday and Sunday of the ISO week that holds `date`. */
export function isoWeek(date: string): { monday: string; sunday: string } {
  const monday = addDays(date, 1 - isoWeekday(date));
  return { monday, sunday: addDays(monday, 6) };
}

/** dd.mm.yyyy for a calendar date; anything else is returned as it is. */
export function formatDate(s: string): string {
  const m = DATE.exec(s);
  return m === null ? s : `${m[3]}.${m[2]}.${m[1]}`;
}

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** HH:MM in local time for an ISO 8601 timestamp; the input itself when it does not parse. */
export function formatTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** dd.mm.yyyy HH:MM in local time for an ISO 8601 timestamp. */
export function formatDateTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const d = new Date(t);
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${formatTime(iso)}`;
}

/** The local calendar date of a timestamp, YYYY-MM-DD. */
export function localDateOf(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The text of one value in a table cell or a detail line. `format` is the field's JSON Schema format, when it has one. */
export function formatValue(v: unknown, format?: string): string {
  if (v === undefined) return "";
  if (v === null) return "none";
  if (typeof v === "string") {
    if (format === "date") return formatDate(v);
    if (format === "date-time") return formatDateTime(v);
    return v;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean")) return v.join(", ");
  return JSON.stringify(v);
}

/** Indented JSON text for objects and arrays in the detail panel. */
export function formatJson(v: unknown): string {
  return JSON.stringify(v, null, 2);
}

/** "1 234" style counts are not used; plain numbers with a unit word. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** H:MM of milliseconds, rounded to the minute (never a sum of rounded parts). */
export function formatHM(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60_000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

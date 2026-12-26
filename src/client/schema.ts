/**
 * Fields of a JSON Schema object, as the generic views and forms need them. Pure: no DOM.
 * Only the keywords Conduit's kind schemas and tool input schemas use are read: `type` (one or a list with "null"), `enum`, `const`,
 * `format`, `items`, `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`, `required`, `properties`.
 */
import type { JsonSchema } from "./types.js";

export type FieldType = "string" | "enum" | "date" | "date-time" | "integer" | "number" | "boolean" | "array" | "object" | "unknown";

export interface FieldInfo {
  name: string;
  type: FieldType;
  /** `null` is an allowed value. */
  nullable: boolean;
  /** Allowed values of an enum (without null). */
  enumValues: (string | number | boolean)[];
  /** For arrays: the item field (without a name). */
  items: FieldInfo | null;
  /** A `const` value: the field is fixed (such as `kind` and `schemaVersion`). */
  fixed: boolean;
  format: string | undefined;
  minimum: number | undefined;
  maximum: number | undefined;
  minLength: number | undefined;
  maxLength: number | undefined;
  minItems: number | undefined;
  maxItems: number | undefined;
  pattern: string | undefined;
  required: boolean;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** The field model of one property schema. */
export function fieldOf(name: string, schema: unknown, required = false): FieldInfo {
  const s = isObject(schema) ? schema : {};
  const types = Array.isArray(s.type) ? s.type.filter((t): t is string => typeof t === "string") : typeof s.type === "string" ? [s.type] : [];
  const rawEnum = Array.isArray(s.enum) ? s.enum : null;
  const nullable = types.includes("null") || (rawEnum !== null && rawEnum.includes(null));
  const main = types.filter((t) => t !== "null");
  const format = typeof s.format === "string" ? s.format : undefined;
  let type: FieldType = "unknown";
  const enumValues = rawEnum === null ? [] : rawEnum.filter((v): v is string | number | boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean");
  if (rawEnum !== null && enumValues.length > 0) type = "enum";
  else if (main.length === 1) {
    const t = main[0];
    if (t === "string") type = format === "date" ? "date" : format === "date-time" ? "date-time" : "string";
    else if (t === "integer" || t === "number" || t === "boolean" || t === "array" || t === "object") type = t;
  } else if (main.length === 0 && "const" in s) {
    const c = s.const;
    type = typeof c === "string" ? "string" : typeof c === "number" ? (Number.isInteger(c) ? "integer" : "number") : typeof c === "boolean" ? "boolean" : "unknown";
  }
  return {
    name,
    type,
    nullable,
    enumValues,
    items: type === "array" ? fieldOf("", s.items) : null,
    fixed: "const" in s,
    format,
    minimum: num(s.minimum),
    maximum: num(s.maximum),
    minLength: num(s.minLength),
    maxLength: num(s.maxLength),
    minItems: num(s.minItems),
    maxItems: num(s.maxItems),
    pattern: typeof s.pattern === "string" ? s.pattern : undefined,
    required,
  };
}

/** The top-level properties of an object schema, in schema order. */
export function fieldsOf(schema: JsonSchema | undefined): FieldInfo[] {
  if (schema === undefined || !isObject(schema.properties)) return [];
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === "string") : []);
  return Object.entries(schema.properties).map(([name, p]) => fieldOf(name, p, required.has(name)));
}

/** A scalar field: a string, enum, date, number, integer or boolean (also when nullable). */
export function isScalar(f: FieldInfo): boolean {
  return f.type !== "array" && f.type !== "object" && f.type !== "unknown";
}

/** The schema object of one property (or undefined). */
export function propertySchema(schema: JsonSchema | undefined, name: string): JsonSchema | undefined {
  if (schema === undefined || !isObject(schema.properties)) return undefined;
  const p = schema.properties[name];
  return isObject(p) ? p : undefined;
}

export type Parsed = { ok: true; value: string | number | boolean } | { ok: false; message: string };

/**
 * A typed value from the text of a filter or form control: values are sent as their typed JSON, never as
 * strings for numbers. Empty text is not a value; the caller decides what empty means.
 */
export function parseTyped(f: FieldInfo, text: string): Parsed {
  const t = text.trim();
  switch (f.type) {
    case "integer":
      if (!/^-?\d+$/.test(t)) return { ok: false, message: "Enter a whole number" };
      return range(f, Number(t));
    case "number": {
      if (!/^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(t)) return { ok: false, message: "Enter a number" };
      const n = Number(t);
      return Number.isFinite(n) ? range(f, n) : { ok: false, message: "Enter a number" };
    }
    case "boolean":
      if (t === "true") return { ok: true, value: true };
      if (t === "false") return { ok: true, value: false };
      return { ok: false, message: "Choose true or false" };
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(t) && realDate(t) ? { ok: true, value: t } : { ok: false, message: "Enter a date" };
    case "enum": {
      const hit = f.enumValues.find((v) => String(v) === t);
      return hit === undefined ? { ok: false, message: "Choose one of the listed values" } : { ok: true, value: hit };
    }
    case "string":
    case "date-time":
      return { ok: true, value: text };
    default:
      return { ok: false, message: "This field cannot be entered here" };
  }
}

function range(f: FieldInfo, n: number): Parsed {
  if (f.minimum !== undefined && n < f.minimum) return { ok: false, message: `At least ${f.minimum}` };
  if (f.maximum !== undefined && n > f.maximum) return { ok: false, message: `At most ${f.maximum}` };
  return { ok: true, value: n };
}

function realDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(2000, m - 1, d));
  return y >= 1 && m >= 1 && m <= 12 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && (m !== 2 || d !== 29 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)));
}

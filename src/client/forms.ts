/**
 * Forms for the write tools. Pure: the form model from `dash_meta.kinds[].write.inputSchemas`,
 * the tool arguments from the entered values, the request key, and the mapping of write errors to fields.
 *
 * The tool contract names (`requestKey`, `id`, `expectedHash`, `data`, `changes`, `remove`) are Conduit's generated tool shape, not
 * names of an instance. Every other top-level property of a tool schema (such as a close reason) becomes a field of its own.
 */
import { fieldOf, fieldsOf, parseTyped, propertySchema, type FieldInfo } from "./schema.js";
import type { JsonSchema, Meta, MetaKind, RecordValue, WriteResult, WriteVerb } from "./types.js";

export type Control = "text" | "textarea" | "select" | "date" | "number" | "boolean" | "list" | "link" | "unsupported";

export interface FormField {
  /** Unique within the form: `body:<name>` for a property of `data`/`changes`, `top:<name>` for a top-level argument. */
  key: string;
  group: "body" | "top";
  name: string;
  info: FieldInfo;
  required: boolean;
  /** The target kind of an `x-link` field (from `dash_meta.kinds[].links`). */
  link: string | null;
  control: Control;
  /** Edit forms: the field can be removed (it is listed in the tool's `remove` items). */
  removable: boolean;
}

export interface FormSpec {
  tool: string;
  verb: WriteVerb;
  kind: MetaKind;
  /** Edit and close forms load the record and send its hash as `expectedHash`. */
  needsRecord: boolean;
  bodyKey: "data" | "changes" | null;
  fields: FormField[];
}

const CONTRACT = new Set(["requestKey", "id", "expectedHash", "data", "changes", "remove"]);
const LONG_TEXT = 200;

/** A one-line input drops line breaks, so a text that has one needs a multi-line control. */
export const hasLineBreak = (s: string): boolean => /[\r\n]/.test(s);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The kind and verb of a write tool listed in `dash_meta`; null for anything else (`propose` included). */
export function writeToolOf(meta: Meta, tool: string): { kind: MetaKind; verb: WriteVerb } | null {
  for (const kind of meta.kinds) {
    const w = kind.write;
    if (w === null) continue;
    for (const verb of w.tools) if (`${verb}_${w.noun}` === tool && w.inputSchemas[verb] !== undefined) return { kind, verb };
  }
  return null;
}

export function toolName(kind: MetaKind, verb: WriteVerb): string | null {
  return kind.write !== null && kind.write.tools.includes(verb) && kind.write.inputSchemas[verb] !== undefined ? `${verb}_${kind.write.noun}` : null;
}

function controlOf(info: FieldInfo, link: string | null): Control {
  if (link !== null && info.type === "string") return "link";
  switch (info.type) {
    case "enum":
      return "select";
    case "date":
      return "date";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array":
      return info.items !== null && ["string", "enum", "date", "integer", "number"].includes(info.items.type) ? "list" : "unsupported";
    case "string":
    case "date-time":
      return info.maxLength !== undefined && info.maxLength > LONG_TEXT ? "textarea" : "text";
    default:
      return "unsupported";
  }
}

/** The form of one write tool; null when the tool is not a write tool of `dash_meta` (no form for `propose`). */
export function formFor(meta: Meta, tool: string): FormSpec | null {
  const w = writeToolOf(meta, tool);
  if (w === null) return null;
  const schema = w.kind.write?.inputSchemas[w.verb] as JsonSchema;
  const topRequired = new Set(Array.isArray(schema.required) ? schema.required : []);
  const bodyKey = w.verb === "add" ? "data" : w.verb === "edit" ? "changes" : null;
  const removeSchema = propertySchema(schema, "remove");
  const removeItems = removeSchema !== undefined && isObject(removeSchema.items) ? removeSchema.items : undefined;
  const removable = new Set(Array.isArray(removeItems?.enum) ? removeItems.enum.filter((x): x is string => typeof x === "string") : []);
  const fields: FormField[] = [];
  if (bodyKey !== null) {
    for (const info of fieldsOf(propertySchema(schema, bodyKey))) {
      const link = w.kind.links[info.name] ?? null;
      fields.push({ key: `body:${info.name}`, group: "body", name: info.name, info, required: w.verb === "add" && info.required, link, control: controlOf(info, link), removable: removable.has(info.name) });
    }
  }
  const props = isObject(schema.properties) ? schema.properties : {};
  for (const [name, p] of Object.entries(props)) {
    if (CONTRACT.has(name)) continue;
    const info = fieldOf(name, p, topRequired.has(name));
    fields.push({ key: `top:${name}`, group: "top", name, info, required: info.required, link: null, control: controlOf(info, null), removable: false });
  }
  return { tool, verb: w.verb, kind: w.kind, needsRecord: w.verb !== "add", bodyKey, fields };
}

// ---------- Values ----------

export interface FieldState {
  text: string;
  list: string[];
  /** The "none" toggle of a nullable field: send `null`. */
  none: boolean;
  /** Edit forms: remove the field. */
  remove: boolean;
}

export type FormState = Record<string, FieldState>;

function textOf(v: unknown): string {
  return v === undefined || v === null ? "" : typeof v === "string" ? v : String(v);
}

/** The starting values: empty for an add form, the record's values for an edit form. */
export function initialState(spec: FormSpec, record?: RecordValue): FormState {
  const state: FormState = {};
  for (const f of spec.fields) {
    const v = spec.verb === "edit" && f.group === "body" && record !== undefined ? record[f.name] : undefined;
    state[f.key] = { text: Array.isArray(v) ? "" : textOf(v), list: Array.isArray(v) ? v.map(textOf) : [], none: v === null, remove: false };
  }
  return state;
}

export type BuildResult = { ok: true; args: Record<string, unknown> } | { ok: false; fields: Record<string, string>; form: string[] };

type FieldValue = { kind: "value"; value: unknown } | { kind: "empty" } | { kind: "error"; message: string };

type ListItem = { kept: true; value: unknown } | { kept: false; text: string };

/**
 * The items to send for a list. A row that still has the text of a loaded item is that item, unchanged (spaces, "" and null included);
 * other rows are trimmed and empty ones dropped. Rows that are all empty mean no items.
 */
function listItems(rows: readonly string[], before: unknown): ListItem[] {
  if (rows.every((row) => row.trim() === "")) return [];
  const rest = Array.isArray(before) ? before.map((value: unknown) => ({ text: textOf(value), value })) : [];
  const out: ListItem[] = [];
  for (const row of rows) {
    const i = rest.findIndex((item) => item.text === row);
    if (i >= 0) out.push({ kept: true, value: rest.splice(i, 1)[0]?.value });
    else if (row.trim() !== "") out.push({ kept: false, text: row.trim() });
  }
  return out;
}

/** The value of one field. `before`: the loaded value of an edited field, so that list rows nobody touched stay as they are. */
function valueOf(f: FormField, s: FieldState, before?: unknown): FieldValue {
  if (s.none && f.info.nullable) return { kind: "value", value: null };
  if (f.control === "list") {
    const items = listItems(s.list, before);
    if (items.length === 0) return { kind: "empty" };
    const item = f.info.items as FieldInfo;
    const out: unknown[] = [];
    for (const x of items) {
      if (x.kept) {
        out.push(x.value);
        continue;
      }
      const p = parseTyped(item, x.text);
      if (!p.ok) return { kind: "error", message: `${x.text}: ${p.message}` };
      out.push(p.value);
    }
    if (f.info.maxItems !== undefined && out.length > f.info.maxItems) return { kind: "error", message: `At most ${f.info.maxItems} items` };
    if (f.info.minItems !== undefined && out.length < f.info.minItems) return { kind: "error", message: `At least ${f.info.minItems} item${f.info.minItems === 1 ? "" : "s"}` };
    return { kind: "value", value: out };
  }
  if (f.control === "unsupported") return { kind: "empty" };
  if (s.text.trim() === "" && f.info.type !== "string") return { kind: "empty" };
  if (s.text === "") return { kind: "empty" };
  const p = parseTyped(f.info, s.text);
  return p.ok ? { kind: "value", value: p.value } : { kind: "error", message: p.message };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The list editor adds one empty row to an empty list, so rows that are all empty count as no items. */
const rowsOf = (s: FieldState): string[] => (s.list.every((x) => x === "") ? [] : s.list);

/** True while the user has not changed the field: such a field is never sent and never an error. */
function untouched(s: FieldState, start: FieldState): boolean {
  return s.text === start.text && s.none === start.none && s.remove === start.remove && same(rowsOf(s), rowsOf(start));
}

/**
 * The tool arguments without `requestKey` (the caller adds it, so the key can follow the data). Add: `data` with every entered field.
 * Edit: `changes` with the fields the user changed and that differ from the record, and `remove` for removable fields the user chose to remove.
 * Close: `id`, `expectedHash` and the top-level fields (such as a reason).
 */
export function buildArgs(spec: FormSpec, state: FormState, loaded?: { id: string; hash: string; record: RecordValue }): BuildResult {
  const fieldErrors: Record<string, string> = {};
  const formErrors: string[] = [];
  const body: Record<string, unknown> = {};
  const top: Record<string, unknown> = {};
  const remove: string[] = [];
  const start = spec.verb === "edit" && loaded !== undefined ? initialState(spec, loaded.record) : null;
  for (const f of spec.fields) {
    const s = state[f.key] ?? { text: "", list: [], none: false, remove: false };
    if (f.group === "body" && spec.verb === "edit" && s.remove && f.removable) {
      if (loaded !== undefined && loaded.record[f.name] !== undefined) remove.push(f.name);
      continue;
    }
    if (start !== null && f.group === "body" && untouched(s, start[f.key] as FieldState)) continue;
    const mustExist = f.group === "body" && spec.verb === "edit" ? !f.removable : f.required;
    let v = valueOf(f, s, start !== null && f.group === "body" ? loaded?.record[f.name] : undefined);
    // A list that must exist and has no `minItems` may be empty; an optional one is cleared with Remove.
    if (v.kind === "empty" && f.control === "list" && mustExist && (f.info.minItems ?? 0) === 0) v = { kind: "value", value: [] };
    if (v.kind === "error") {
      fieldErrors[f.key] = v.message;
      continue;
    }
    if (f.group === "top") {
      if (v.kind === "value") top[f.name] = v.value;
      else if (f.required) fieldErrors[f.key] = "Required";
      continue;
    }
    if (spec.verb === "add") {
      if (v.kind === "value") body[f.name] = v.value;
      else if (f.required) fieldErrors[f.key] = f.control === "unsupported" ? "This field cannot be entered in a form" : "Required";
      continue;
    }
    // Edit: compare with the loaded record.
    const before = loaded?.record[f.name];
    if (v.kind === "empty") {
      if (before !== undefined && before !== null && !(Array.isArray(before) && before.length === 0)) {
        fieldErrors[f.key] = f.removable ? "Empty: use Remove to clear this field" : "This field cannot be cleared";
      }
      continue;
    }
    if (!same(v.value, before)) body[f.name] = v.value;
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fields: fieldErrors, form: formErrors };

  const args: Record<string, unknown> = { ...top };
  if (spec.needsRecord) {
    if (loaded === undefined) return { ok: false, fields: {}, form: ["The record is not loaded"] };
    args.id = loaded.id;
    args.expectedHash = loaded.hash;
  }
  if (spec.verb === "add") args.data = body;
  if (spec.verb === "edit") {
    if (Object.keys(body).length === 0 && remove.length === 0) return { ok: false, fields: {}, form: ["Nothing to change: no field differs from the record"] };
    args.changes = body;
    if (remove.length > 0) args.remove = remove;
  }
  return { ok: true, args };
}

// ---------- Request key ----------

export const REQUEST_KEY_PREFIX = "dash-";
export const REQUEST_KEY_PATTERN = /^dash-[a-z]{16}$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Random bytes, injected (the browser passes crypto.getRandomValues; tests a fixed source). */
export type RandomBytes = (n: number) => Uint8Array;

/** `dash-` plus 16 random lowercase letters: no digits, so Conduit's secret patterns never match it. Unbiased (rejection sampling). */
export function newRequestKey(random: RandomBytes): string {
  let out = REQUEST_KEY_PREFIX;
  while (out.length < REQUEST_KEY_PREFIX.length + 16) {
    for (const b of random(32)) {
      if (b >= 234) continue; // 234 = 9 * 26: keeps every letter equally likely
      out += LETTERS[b % 26];
      if (out.length === REQUEST_KEY_PREFIX.length + 16) break;
    }
  }
  return out;
}

/**
 * One form's request key: kept for retries of the same data, replaced when the data changes, after KEY_MISMATCH and after a
 * successful write (the next submit is a new intended change).
 */
export class RequestKeys {
  private key: string | null = null;
  private signature: string | null = null;
  constructor(private readonly random: RandomBytes) {}

  keyFor(args: Record<string, unknown>): string {
    const sig = JSON.stringify(args);
    if (this.key === null || sig !== this.signature) {
      this.key = newRequestKey(this.random);
      this.signature = sig;
    }
    return this.key;
  }

  replace(): void {
    this.key = null;
    this.signature = null;
  }

  get current(): string | null {
    return this.key;
  }
}

// ---------- Errors ----------

export interface MappedError {
  code: string;
  fields: Record<string, string>;
  form: string[];
  /** HASH_CONFLICT: offer "reload the record". */
  reload: boolean;
  /** KEY_MISMATCH: the key was replaced. */
  newKey: boolean;
}

interface Issue {
  path: string;
  message: string;
  kind?: string;
  ref?: string;
}

function issuesOf(details: unknown): Issue[] {
  // Conduit sends the list itself as `details` (src/store.ts, src/toolRunner.ts); an older shape is `details.issues`. Both are read.
  const list = Array.isArray(details) ? details : isObject(details) && Array.isArray(details.issues) ? details.issues : [];
  return list.filter((i): i is Issue => isObject(i) && typeof i.path === "string" && typeof i.message === "string");
}

/**
 * The field a JSON pointer names: `/data/<f>` or `/changes/<f>` (tool arguments), `/<top>` (a top-level argument), or `/<f>` for an
 * INVALID issue of the record itself (the store validates the record, so its paths start at the record).
 */
export function fieldForPath(spec: FormSpec, path: string, recordLevel = false): string | null {
  if (!path.startsWith("/")) return null;
  const segs = path.slice(1).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  const [a, b] = segs;
  if (a === undefined) return null;
  if (spec.bodyKey !== null && a === spec.bodyKey && b !== undefined && spec.fields.some((f) => f.key === `body:${b}`)) return `body:${b}`;
  if (spec.fields.some((f) => f.key === `top:${a}`)) return `top:${a}`;
  if (recordLevel && spec.fields.some((f) => f.key === `body:${a}`)) return `body:${a}`;
  return null;
}

export function mapWriteError(spec: FormSpec, error: { code: string; message: string; details?: unknown }): MappedError {
  const out: MappedError = { code: error.code, fields: {}, form: [], reload: false, newKey: false };
  const put = (key: string | null, message: string, path: string): void => {
    if (key !== null && out.fields[key] === undefined) out.fields[key] = message;
    else if (key !== null) out.fields[key] += `; ${message}`;
    else out.form.push(path === "" || path === "(root)" ? message : `${path}: ${message}`);
  };
  switch (error.code) {
    case "INVALID":
      for (const i of issuesOf(error.details)) {
        const own = i.ref === undefined && (i.kind === undefined || i.kind === spec.kind.name);
        put(own ? fieldForPath(spec, i.path, i.kind !== undefined) : null, i.message, i.ref !== undefined || i.path.startsWith("derived/") ? `derived record ${i.path}` : i.path);
      }
      if (out.form.length === 0 && Object.keys(out.fields).length === 0) out.form.push(error.message);
      break;
    case "INVALID_REQUEST":
      for (const i of issuesOf(error.details)) put(fieldForPath(spec, i.path), i.message, i.path);
      if (out.form.length === 0 && Object.keys(out.fields).length === 0) out.form.push(error.message);
      break;
    case "SECRET": {
      const d = isObject(error.details) ? error.details : {};
      const path = typeof d.path === "string" ? d.path : "";
      const pattern = typeof d.patternId === "string" ? d.patternId : "unknown";
      // The value is never shown: only where, and which pattern.
      put(fieldForPath(spec, path), `This looks like a secret (pattern ${pattern}); nothing was written`, path);
      break;
    }
    case "HASH_CONFLICT":
      out.reload = true;
      out.form.push("The record changed since it was loaded. Reload the record and enter the change again.");
      break;
    case "KEY_MISMATCH":
      out.newKey = true;
      out.form.push("The request key was already used for other data. A new key was made: submit again.");
      break;
    case "INVALID_STATE":
      out.form.push(error.message);
      break;
    default:
      out.form.push(`${error.code}: ${error.message}`);
  }
  return out;
}

/** Every record a successful write touched, for the result view (`derived` and `closed` with links). */
export function resultRecords(r: WriteResult): { role: "written" | "derived" | "closed"; kind: string; id: string; hash: string; by: string | null }[] {
  return [
    { role: "written" as const, kind: r.kind, id: r.id, hash: r.hash, by: null },
    ...r.derived.map((d) => ({ role: "derived" as const, kind: d.kind, id: d.id, hash: d.hash, by: d.derivation })),
    ...r.closed.map((c) => ({ role: "closed" as const, kind: c.kind, id: c.id, hash: c.hash, by: c.effect })),
  ];
}

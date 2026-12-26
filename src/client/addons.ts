/**
 * Addon views: the pure part. No DOM: the addon set from `dash_meta`, the controls of a view
 * checked against the action's args schema from `task_help`, the hash values, the `task` arguments, the error cases of `task`, the
 * RFC 6901 pointers into an answer and the formats of a display. `viewAddon.ts` draws what these functions return.
 *
 * Nothing here builds an object keyed by a name from an answer or the hash: names are kept in `Map`s and arrays.
 */
import type { ApiError } from "./api.js";
import { LOCAL_TIMEOUT, MAX_BODY_BYTES } from "./api.js";
import { formatDate, formatHM, isDate } from "./format.js";
import { UNPAIRED, UNPAIRED_MESSAGE } from "./pairing.js";
import { isJobsView, isSupportedViewType } from "./types.js";
import type { AddonView, JsonSchema, Meta, MetaAddon, TaskHelpAddon, TaskHelpAction, UploadRules, ViewControl, ViewDisplay, ViewFormat } from "./types.js";

// ---------- 1, 2: the addon set ----------

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The sidebar model: only supported views and addons with at least one such view. */
export function addonSet(meta: Pick<Meta, "addons"> | null): MetaAddon[] {
  const list = meta?.addons;
  if (!Array.isArray(list)) return [];
  const addons: MetaAddon[] = [];
  for (const addon of list) {
    if (!isObject(addon) || typeof addon.id !== "string" || typeof addon.title !== "string" || !Array.isArray(addon.views)) continue;
    const views = addon.views.filter((view) =>
      isObject(view) && isSupportedViewType(view.type) && (view.type !== "jobs" || isJobsView(view)));
    if (views.length > 0) addons.push({ ...addon, views });
  }
  return addons;
}

/** The addon and view a route names, or null when either is not in the addon set (a not-found state, never a call). */
export function findView(meta: Pick<Meta, "addons"> | null, addonId: string, viewId: string): { addon: MetaAddon; view: MetaAddon["views"][number] } | null {
  const addon = addonSet(meta).find((a) => a.id === addonId);
  const view = addon?.views.find((v) => isObject(v) && v.id === viewId);
  return addon === undefined || view === undefined ? null : { addon, view };
}

// ---------- 3: controls ----------

export type ControlSpec =
  | { kind: "date"; name: string; label: string; required: boolean }
  | { kind: "select"; name: string; label: string; required: boolean; options: string[] }
  | { kind: "number"; name: string; label: string; required: boolean; integer: boolean; min: number; max: number }
  | { kind: "text"; name: string; label: string; required: boolean; maxLength: number; pattern: RegExp | null };

export type ControlsModel = { ok: true; controls: ControlSpec[] } | { ok: false; message: string };

const MISMATCH = "The view does not match the arguments of its action.";

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * The controls of a view, narrowed by the args schema of its action (`task_help({ addon, action }).args`): `required`, and per property
 * `type`, `maxLength`, `pattern`, `enum`, `minimum`, `maximum`. The view's own `min`, `max` and `options` narrow further.
 * A control whose property the schema does not have, or has with another type, makes the whole view an error (Conduit checks this at start,
 * so it means the answer and `dash_meta` disagree).
 */
export function controlsModel(view: Pick<AddonView, "controls">, args: unknown): ControlsModel {
  if (!isObject(args)) return { ok: false, message: MISMATCH };
  const props = isObject(args.properties) ? args.properties : {};
  const required = new Set(Array.isArray(args.required) ? args.required.filter((r): r is string => typeof r === "string") : []);
  const out: ControlSpec[] = [];
  for (const c of view.controls ?? []) {
    const p = Object.hasOwn(props, c.name) ? props[c.name] : undefined;
    if (!isObject(p)) return { ok: false, message: MISMATCH };
    const spec = controlSpec(c, p, required.has(c.name));
    if (spec === null) return { ok: false, message: MISMATCH };
    out.push(spec);
  }
  return { ok: true, controls: out };
}

function controlSpec(c: ViewControl, p: JsonSchema, required: boolean): ControlSpec | null {
  const base = { name: c.name, label: c.label, required };
  switch (c.type) {
    case "date":
      return p.type === "string" ? { kind: "date", ...base } : null;
    case "select": {
      if (p.type !== "string") return null;
      const allowed = Array.isArray(p.enum) ? p.enum : null;
      const options = c.options.filter((o) => typeof o === "string" && (allowed === null || allowed.includes(o)));
      return { kind: "select", ...base, options };
    }
    case "number": {
      if (p.type !== "number" && p.type !== "integer") return null;
      const min = Math.max(finite(c.min) ?? -Infinity, finite(p.minimum) ?? -Infinity);
      const max = Math.min(finite(c.max) ?? Infinity, finite(p.maximum) ?? Infinity);
      return { kind: "number", ...base, integer: p.type === "integer" || c.integer === true, min, max };
    }
    case "text": {
      if (p.type !== "string") return null;
      const maxLength = finite(p.maxLength);
      if (maxLength === null || maxLength < 1) return null;
      let pattern: RegExp | null = null;
      if (typeof p.pattern === "string" && p.pattern !== "") {
        try {
          pattern = new RegExp(p.pattern, "u");
        } catch {
          // A pattern this browser cannot compile is left to Conduit's own check (its error comes back on the control).
          pattern = null;
        }
      }
      return { kind: "text", ...base, maxLength, pattern };
    }
  }
}

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export type ValueCheck = { ok: true; value: string | number } | { ok: false; message: string };

/** One non-empty control value against its control's rules: the value `args` gets, or the inline message. */
export function checkValue(c: ControlSpec, raw: string): ValueCheck {
  switch (c.kind) {
    case "date":
      return isDate(raw) ? { ok: true, value: raw } : { ok: false, message: "Enter a date." };
    case "select":
      return c.options.includes(raw) ? { ok: true, value: raw } : { ok: false, message: "Choose one of the options." };
    case "number": {
      const t = raw.trim();
      if (!NUMBER.test(t)) return { ok: false, message: c.integer ? "Enter a whole number." : "Enter a number." };
      const n = Number(t);
      if (!Number.isFinite(n)) return { ok: false, message: "Enter a number." };
      if (c.integer && !Number.isInteger(n)) return { ok: false, message: "Enter a whole number." };
      if (n < c.min || n > c.max) return { ok: false, message: rangeText(c.min, c.max) };
      return { ok: true, value: n };
    }
    case "text": {
      if ([...raw].length > c.maxLength) return { ok: false, message: `At most ${c.maxLength} characters.` };
      if (c.pattern !== null && !c.pattern.test(raw)) return { ok: false, message: "This value does not have the expected form." };
      return { ok: true, value: raw };
    }
  }
}

function rangeText(min: number, max: number): string {
  if (Number.isFinite(min) && Number.isFinite(max)) return `Enter a value from ${min} to ${max}.`;
  if (Number.isFinite(min)) return `Enter a value of at least ${min}.`;
  return `Enter a value of at most ${max}.`;
}

/**
 * The starting value of each control, by name: a hash value only when it names a control and passes its rules (anything else is dropped
 * silently); otherwise a date control starts at the server's local date and the others empty.
 */
export function initialValues(controls: readonly ControlSpec[], hashValues: readonly (readonly [string, string])[], today: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of controls) {
    const hit = hashValues.find(([k]) => k === c.name);
    if (hit !== undefined && hit[1] !== "" && checkValue(c, hit[1]).ok) out.set(c.name, hit[1]);
    else out.set(c.name, c.kind === "date" ? today : "");
  }
  return out;
}

export type ArgsResult = { ok: true; args: Record<string, unknown>; hashValues: [string, string][] } | { ok: false; errors: Map<string, string> };

/**
 * The `task` arguments, built only from the view's controls (on Run): an empty optional control is left out; an empty required one or a
 * value that fails its rules is an inline error, and nothing is sent. `hashValues` are what Run writes to the hash.
 */
export function buildArgs(controls: readonly ControlSpec[], values: ReadonlyMap<string, string>): ArgsResult {
  const errors = new Map<string, string>();
  const entries: [string, string | number][] = [];
  const hashValues: [string, string][] = [];
  for (const c of controls) {
    // A text value is sent as typed; the other kinds ignore surrounding spaces.
    const typed = values.get(c.name) ?? "";
    const raw = c.kind === "text" ? typed : typed.trim();
    if (raw === "") {
      if (c.required) errors.set(c.name, "Required.");
      continue;
    }
    const r = checkValue(c, raw);
    if (!r.ok) {
      errors.set(c.name, r.message);
      continue;
    }
    entries.push([c.name, r.value]);
    hashValues.push([c.name, raw]);
  }
  // `Object.fromEntries` defines own data properties, so a control named like a prototype member stays a plain key.
  return errors.size > 0 ? { ok: false, errors } : { ok: true, args: Object.fromEntries(entries), hashValues };
}

// ---------- 3, 5: errors of task and task_help ----------

export const NOT_ALLOWED_MESSAGE = "unknown or not allowed action";
export const INTERNAL_TEXT = "Conduit could not run this action. Its server log has the reason.";

export type TaskErrorModel =
  /** Case (a): the view's action is not (or no longer) allowed. */
  | { kind: "not-available" }
  /** Cases (b) and (c): messages on controls (by name) and at form level. */
  | { kind: "form"; fields: Map<string, string>; form: string | null }
  /** UPSTREAM, NOT_FOUND, INVALID_STATE (the server's message) and INTERNAL_ERROR (a fixed text). */
  | { kind: "state"; title: string; text: string }
  /** No answer within the client timeout: a local message, not a connection failure. */
  | { kind: "timeout" }
  /** The connection is down: the banner says so. */
  | { kind: "unavailable" };

const ARG_PATH = /^\/args\/([^/]+)$/;

/** The message of an `INTERNAL_ERROR` that comes after the write. */
const WRITTEN_MESSAGE = "the write is done; the answer could not be built";
/** Codes with which Conduit refuses a write. The text shows its reason and claims nothing about other records. */
const REFUSED_WRITE = new Set(["INVALID", "SECRET", "DEGRADED", "BLOCKED", "HASH_CONFLICT", "LINK", "FORBIDDEN_FIELD", "KEY_MISMATCH"]);

/** Where a write was refused: up to three places as ` (<path>: <message>; ...)`; for a secret its place and pattern, never a value. */
function refusedAt(e: ApiError): string {
  const d = e.details;
  if (e.code === "SECRET") return isObject(d) && typeof d.path === "string" && typeof d.patternId === "string" ? ` (${d.path}, pattern ${d.patternId})` : "";
  const list: unknown[] = Array.isArray(d) ? d : isObject(d) && Array.isArray(d.issues) ? d.issues : [];
  const places = list.flatMap((i) => (isObject(i) && typeof i.path === "string" && typeof i.message === "string" ? [`${i.path}: ${i.message}`] : []));
  return places.length > 0 ? ` (${places.slice(0, 3).join("; ")})` : "";
}

/** What an error means for an action that writes (an import), or null when it says nothing about the write. */
function writeError(e: ApiError): TaskErrorModel | null {
  const answered = `Conduit answered: ${textOf(e.message)}.`;
  const text = `${answered} Check the records before you import again.`;
  // Conduit completes such a write at its next start.
  if (e.code === "COMMIT_PENDING") return { kind: "state", title: "The write is not finished", text: `${answered} Restart Conduit, then check the records before you import again.` };
  if (e.code === "INTERNAL_ERROR") {
    if (e.message === WRITTEN_MESSAGE) return { kind: "state", title: "The data was written", text };
    return { kind: "state", title: "The action failed", text: "The data may have been written. Check the records before you import again." };
  }
  if (e.code === "IO_ERROR") return { kind: "state", title: "The write did not finish", text };
  if (REFUSED_WRITE.has(e.code)) return { kind: "state", title: "Conduit refused the write", text: `${e.code}: ${textOf(e.message)}${refusedAt(e)}` };
  return null;
}

/**
 * What a `task` error means for the view. `names` are the view's control names; `writes`: the action
 * writes records (an import), so the user must learn whether that happened.
 */
export function taskError(e: ApiError, names: ReadonlySet<string>, writes = false): TaskErrorModel {
  if (e.code === LOCAL_TIMEOUT) return { kind: "timeout" };
  if (e.code === "UNAVAILABLE") return { kind: "unavailable" };
  if (e.code === "INVALID_REQUEST") {
    if (e.message === NOT_ALLOWED_MESSAGE && e.details === undefined) return { kind: "not-available" };
    if (!Array.isArray(e.details)) return { kind: "form", fields: new Map(), form: textOf(e.message) };
    const fields = new Map<string, string>();
    const form: string[] = [];
    for (const d of e.details) {
      const path = isObject(d) && typeof d.path === "string" ? d.path : "";
      const message = isObject(d) && typeof d.message === "string" && d.message !== "" ? d.message : "invalid value";
      const m = ARG_PATH.exec(path);
      const name = m?.[1];
      if (name !== undefined && names.has(name)) fields.set(name, fields.has(name) ? `${fields.get(name)}; ${message}` : message);
      // `/args`, `/args/(key)` and any other path: one form-level message, without the path.
      else if (!form.includes(message)) form.push(message);
    }
    return { kind: "form", fields, form: form.length > 0 ? `The arguments were refused: ${form.join("; ")}.` : null };
  }
  if (e.code === UNPAIRED) return { kind: "state", title: "This browser is not paired", text: UNPAIRED_MESSAGE };
  const write = writes ? writeError(e) : null;
  if (write !== null) return write;
  switch (e.code) {
    case "UPSTREAM":
      return { kind: "state", title: "A service the addon called did not answer as expected", text: textOf(e.message) };
    case "NOT_FOUND":
      return { kind: "state", title: "Not found", text: textOf(e.message) };
    case "INVALID_STATE":
      return { kind: "state", title: "The action cannot run now", text: textOf(e.message) };
    default:
      return { kind: "state", title: "The action failed", text: INTERNAL_TEXT };
  }
}

function textOf(message: unknown): string {
  return typeof message === "string" && message !== "" ? message : "No message.";
}

/** The args schema of a `task_help({ addon, action })` answer, or null when the answer is not in the documented shape. */
export function helpArgs(value: unknown): JsonSchema | null {
  const v = value as Partial<TaskHelpAction> | null;
  return isObject(v) && isObject(v.args) ? v.args : null;
}

function helpUpload(value: unknown): UploadRules | null {
  if (!isObject(value) || !isObject(value.upload)) return null;
  const { argument, maxBytes } = value.upload;
  if (typeof argument !== "string" || !/^[a-z][a-z0-9_]{0,30}$/.test(argument)) return null;
  if (typeof maxBytes !== "number" || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return null;
  return { argument, maxBytes };
}

/** A `task_help({ addon })` answer in the documented shape, or null. Only what Conduit lists is shown (it answers by role). */
export function helpAddon(value: unknown): TaskHelpAddon | null {
  if (!isObject(value) || typeof value.title !== "string" || typeof value.description !== "string" || !Array.isArray(value.actions)) return null;
  const actions = value.actions.filter((a): a is { name: string; summary: string } => isObject(a) && typeof a.name === "string" && typeof a.summary === "string");
  if (actions.length !== value.actions.length) return null;
  return { addon: typeof value.addon === "string" ? value.addon : "", title: value.title, description: value.description, actions };
}

// ---------- 4: pointers ----------

const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const INDEX = /^(0|[1-9][0-9]*)$/;

/** The segments of an RFC 6901 pointer, or null: `""` is the root, any other starts with `/`; `~1` then `~0` are decoded; any other `~` is refused. */
export function parsePointer(p: string): string[] | null {
  if (p === "") return [];
  if (!p.startsWith("/")) return null;
  const out: string[] = [];
  for (const raw of p.slice(1).split("/")) {
    if (/~(?![01])/.test(raw)) return null;
    const s = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (FORBIDDEN_SEGMENTS.has(s)) return null;
    out.push(s);
  }
  return out;
}

/** An object as `JSON.parse` makes it: not an array, prototype `Object.prototype` (or none). */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!isObject(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export type Resolved = { found: true; value: unknown } | { found: false };

/**
 * The value at a pointer, or "missing": on an array only an index segment inside its length is followed (never `length`); on a plain
 * object only an own property. A refused pointer is missing too.
 */
export function resolvePointer(doc: unknown, pointer: string): Resolved {
  const segs = parsePointer(pointer);
  if (segs === null) return { found: false };
  let cur: unknown = doc;
  for (const s of segs) {
    if (Array.isArray(cur)) {
      if (!INDEX.test(s)) return { found: false };
      const i = Number(s);
      if (i >= cur.length) return { found: false };
      cur = cur[i];
    } else if (isPlainObject(cur)) {
      if (!Object.hasOwn(cur, s)) return { found: false };
      cur = cur[s];
    } else return { found: false };
  }
  return { found: true, value: cur };
}

// ---------- 4: formats ----------

export type CellModel = { kind: "value"; text: string } | { kind: "invalid" } | { kind: "missing" };

const NUMBER_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 20 });
const USD_FORMAT = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4, roundingMode: "trunc" });

/** A value in a format, with the type check of Conduit's views.ts; a value that fails is "invalid", a missing one "missing"; never a guess. */
export function formatCell(r: Resolved, format: ViewFormat = "text"): CellModel {
  if (!r.found) return { kind: "missing" };
  const v = r.value;
  switch (format) {
    case "text":
      if (typeof v === "string") return { kind: "value", text: v };
      if (typeof v === "number" && Number.isFinite(v)) return { kind: "value", text: String(v) };
      if (typeof v === "boolean") return { kind: "value", text: v ? "true" : "false" };
      return { kind: "invalid" };
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? { kind: "value", text: NUMBER_FORMAT.format(v) } : { kind: "invalid" };
    case "usd":
      if (typeof v !== "number" || !Number.isFinite(v)) return { kind: "invalid" };
      return { kind: "value", text: v > 0 && v < 0.0001 ? "<$0.0001" : USD_FORMAT.format(v) };
    case "boolean":
      return typeof v === "boolean" ? { kind: "value", text: v ? "Yes" : "No" } : { kind: "invalid" };
    case "h:mm":
      return typeof v === "number" && Number.isFinite(v) && v >= 0 ? { kind: "value", text: formatHM(v) } : { kind: "invalid" };
    case "date":
      return isDate(v) ? { kind: "value", text: formatDate(v) } : { kind: "invalid" };
  }
}

/** Text of a cell for a screen reader or a sheet: a value, "invalid" or "no value". */
export function cellText(c: CellModel): string {
  return c.kind === "value" ? c.text : c.kind === "invalid" ? "invalid" : "no value";
}

// ---------- 4: displays ----------

export type DisplayModel =
  | { type: "cards"; cards: { label: string; cell: CellModel }[] }
  | { type: "table"; state: "no-data" | "invalid" | "empty" }
  | { type: "table"; state: "rows"; columns: { key: string; label: string; numeric: boolean }[]; rows: Map<string, CellModel>[] }
  | { type: "list"; state: "no-data" | "invalid" | "empty" }
  | { type: "list"; state: "items"; items: CellModel[] };

/** The model of a display for one `task` answer. Table columns get synthetic keys (`c0`, `c1`, ...), never a name from the answer. */
export function displayModel(d: ViewDisplay, answer: unknown): DisplayModel {
  if (d.type === "cards") return { type: "cards", cards: d.cards.map((c) => ({ label: c.label, cell: formatCell(resolvePointer(answer, c.pointer), c.format) })) };
  const at = resolvePointer(answer, d.pointer);
  if (!at.found) return { type: d.type, state: "no-data" };
  if (!Array.isArray(at.value)) return { type: d.type, state: "invalid" };
  const arr = at.value as unknown[];
  if (arr.length === 0) return { type: d.type, state: "empty" };
  if (d.type === "list") return { type: "list", state: "items", items: arr.map((v) => (typeof v === "string" ? { kind: "value", text: v } : { kind: "invalid" })) };
  const columns = d.columns.map((c, i) => ({ key: `c${i}`, label: c.label, numeric: c.format === "number" || c.format === "h:mm" || c.format === "usd" }));
  const rows = arr.map((item) => new Map(d.columns.map((c, i): [string, CellModel] => [`c${i}`, formatCell(resolvePointer(item, c.pointer), c.format ?? "text")])));
  return { type: "table", state: "rows", columns, rows };
}

/** "1 row", "3 rows", "1 item", "3 items". */
export function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ---------- 3, 5: opening and running a view (the calls, injected so tests run them against the fake Conduit) ----------

/** The API call a view uses (`AppContext.call` with `localTimeout`). */
export type CallFn = (tool: string, args: Record<string, unknown>) => Promise<{ ok: true; value: unknown } | { ok: false; error: ApiError }>;

export type Prepared =
  | { kind: "not-found" }
  | { kind: "error"; error: TaskErrorModel }
  | { kind: "mismatch"; message: string }
  | { kind: "ready"; addon: MetaAddon; view: AddonView; controls: ControlSpec[]; values: Map<string, string>; upload: UploadRules | null };

/**
 * Opening a view: a route outside the addon set is not found (no call); otherwise exactly one `task_help({ addon, action })` for the
 * args schema. The hash values only fill controls. `task` is never sent here, also when the hash holds values.
 */
export async function prepareView(meta: Pick<Meta, "addons" | "localDate">, route: { addon: string; viewId: string; values: readonly (readonly [string, string])[] }, call: CallFn): Promise<Prepared> {
  const found = findView(meta, route.addon, route.viewId);
  if (found === null || found.view.type === "jobs") return { kind: "not-found" };
  const help = await call("task_help", { addon: found.addon.id, action: found.view.action });
  if (!help.ok) return { kind: "error", error: taskError(help.error, new Set()) };
  const model = controlsModel(found.view, helpArgs(help.value));
  if (!model.ok) return { kind: "mismatch", message: model.message };
  const upload = found.view.type === "upload" ? helpUpload(help.value) : null;
  if (found.view.type === "upload" && (upload === null || model.controls.some((c) => c.name === upload.argument))) {
    return { kind: "mismatch", message: "The action does not describe the file for this view." };
  }
  return { kind: "ready", addon: found.addon, view: found.view, controls: model.controls, values: initialValues(model.controls, route.values, meta.localDate), upload };
}

export type RunOutcome =
  | { kind: "invalid"; errors: Map<string, string> }
  | { kind: "invalid-file"; message: string }
  | { kind: "result"; model: DisplayModel; hashValues: [string, string][] }
  | { kind: "error"; error: TaskErrorModel; hashValues: [string, string][] };

/** Encode in multiples of three bytes so only the end can carry padding. */
export function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 3 * 8192;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))));
  }
  return parts.join("");
}

type SelectedUpload = { rules: UploadRules; file: Pick<File, "size" | "arrayBuffer"> };

/** Validate the controls and any chosen file before sending a single task. */
export async function runView(addonId: string, view: Pick<AddonView, "action" | "display">, controls: readonly ControlSpec[], values: ReadonlyMap<string, string>, call: CallFn, upload?: SelectedUpload): Promise<RunOutcome> {
  const built = buildArgs(controls, values);
  if (!built.ok) return { kind: "invalid", errors: built.errors };
  const body = { addon: addonId, action: view.action, args: built.args };
  const names = new Set(controls.map((c) => c.name));
  if (upload !== undefined) {
    const { file, rules } = upload;
    if (file.size > rules.maxBytes) return { kind: "invalid-file", message: `The file is larger than ${rules.maxBytes / 1024} KiB` };
    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      return { kind: "invalid-file", message: "The file could not be read" };
    }
    body.args = { ...built.args, [rules.argument]: encodeBase64(new Uint8Array(bytes)) };
    if (new TextEncoder().encode(JSON.stringify(body)).length > MAX_BODY_BYTES) {
      return { kind: "invalid-file", message: "The file is too large to send" };
    }
    names.add(rules.argument);
  }
  const r = await call("task", body);
  if (!r.ok) return { kind: "error", error: taskError(r.error, names, upload !== undefined), hashValues: built.hashValues };
  return { kind: "result", model: displayModel(view.display, r.value), hashValues: built.hashValues };
}

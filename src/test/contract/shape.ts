/**
 * The shape check of `npm run test:contract`: compares a live answer with the examples copied from Conduit's docs/DASHBOARD_API.md.
 * Kept apart from the contract test so `npm test` can check the check itself (D1R 6).
 */
import assert from "node:assert/strict";
import { JOB_ANSWER_BRANCHES, JOB_STATES } from "../../client/types.js";
import { DASH_META_EXAMPLE, JOBS_LIST_EXAMPLE, JOB_INPUT_EXAMPLE } from "../apiExamples.js";

/** Keys that the contract marks optional (`?`), or that an example may lack. */
export const OPTIONAL = new Set(["notice", "callId", "effects", "proposal", "closedOnField", "reasonField", "created", "changed", "startPersona", "kind", "fields", "add", "edit", "close", "where", "order", "columns", "every", "doneWhen", "tool"]);

function typeOf(v: unknown): string {
  return v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
}

/**
 * The one place that lists where Conduit's `DASHBOARD_API.md` allows `null`, with the type of the value when it is not null.
 * Indices are written `*`. Everywhere else `null` is a problem, and an example's `null` is not a free pass (D2R 9).
 */
export const NULLABLE_PATHS: readonly (readonly [RegExp, "string" | "object"])[] = [
  [/^dash_meta\/kinds\/\*\/write$/, "object"],
  [/^dash_meta\/kinds\/\*\/write\/(lifecycle|provenance)$/, "object"],
  [/^dash_meta\/rules\/\*\/expires$/, "string"],
  [/^dash_calls\/items\/\*\/(client|session|persona|category)$/, "string"],
  [/^dash_contexts\/items\/\*\/(client|session|persona)$/, "string"],
  [/^dash_contexts\/items\/\*\/(params|budget)$/, "object"],
  [/^dash_contexts\/items\/\*\/budget\/cutAt$/, "object"],
  [/^dash_hours\/(total|(byCategory|bySession|byClient)\/\*)\/(name|first|last)$/, "string"],
  [/^dash_addon_jobs\/items\/\*\/answer$/, "object"],
];

function nullableType(path: string): "string" | "object" | undefined {
  const norm = path.replace(/\/\d+(?=\/|$)/g, "/*");
  return NULLABLE_PATHS.find(([re]) => re.test(norm))?.[1];
}

/** The union list of the contract: the `sources` of a `dash_contexts` line (not `dash_meta` personas' `sources`). */
const SOURCE_LIST = /\/items\/\d+\/sources$/;

/** The variant keys of a context-log source: `{ trace, ruleIds }` or `{ trace, included, omitted }` (Conduit src/context/types.ts). */
const SOURCE_VARIANTS = ["ruleIds", "included"] as const;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeOf(v) === "object";
}

/** Each source is compared with the first example source of the same variant; a source with neither or both variant keys is a problem. */
function sourceListProblems(example: unknown[], actual: unknown[], path: string, out: string[]): void {
  actual.slice(0, 50).forEach((item, i) => {
    const p = `${path}/${i}`;
    if (!isObject(item)) {
      if (example[0] !== undefined) shapeProblems(example[0], item, p, out);
      return;
    }
    const keys = SOURCE_VARIANTS.filter((k) => item[k] !== undefined);
    const key = keys[0];
    if (key === undefined || keys.length > 1) {
      out.push(`${p}: ${key === undefined ? "neither ruleIds nor included" : "both ruleIds and included"}`);
      return;
    }
    const match = example.find((e) => isObject(e) && e[key] !== undefined);
    if (match === undefined) {
      out.push(`${p}: no example source with ${key}`);
      return;
    }
    shapeProblems(match, item, p, out);
  });
}

/** The `declared` union of a `dash_hours` answer (Conduit docs/DASHBOARD_API.md): its fields depend on `state`. */
const DECLARED = /^dash_hours\/declared$/;

function declaredProblems(actual: unknown, path: string, out: string[]): void {
  if (!isObject(actual)) {
    out.push(`${path}: ${typeOf(actual)}, expected object`);
    return;
  }
  const state = actual.state;
  if (state !== "not-configured" && state !== "none" && state !== "blocked" && state !== "unavailable" && state !== "found") {
    out.push(`${path}/state: not one of the documented states`);
    return;
  }
  if (state === "not-configured") return;
  if (typeof actual.kind !== "string") out.push(`${path}/kind: missing or not a string`);
  if (state !== "found") return;
  if (typeof actual.more !== "number") out.push(`${path}/more: missing or not a number`);
  if (!Array.isArray(actual.items)) {
    out.push(`${path}/items: missing or not an array`);
    return;
  }
  actual.items.slice(0, 50).forEach((it, i) => {
    const p = `${path}/items/${i}`;
    if (!isObject(it)) out.push(`${p}: ${typeOf(it)}, expected object`);
    else {
      if (typeof it.id !== "string") out.push(`${p}/id: missing or not a string`);
      if (it.hours !== null && typeof it.hours !== "number") out.push(`${p}/hours: not a number or null`);
    }
  });
}

/**
 * Differences between the shape of `actual` and the example: every non-optional key of an example object is present with the same
 * JSON type (null is allowed only at the paths of `NULLABLE_PATHS`); arrays are compared item by item against the example's
 * first item, except a `dash_contexts` line's `sources`, whose items are compared with the example item of the same variant, and the
 * `declared` union of `dash_hours`, checked by its `state`.
 * Free-form objects (schemas, traces, records, params) are only checked to be objects.
 */
export function shapeProblems(example: unknown, actual: unknown, path: string, out: string[]): void {
  if (DECLARED.test(path)) {
    declaredProblems(actual, path, out);
    return;
  }
  const et = typeOf(example);
  const at = typeOf(actual);
  const nullable = nullableType(path);
  if (at === "null") {
    if (nullable === undefined) out.push(`${path}: null, expected ${et === "null" ? "a value" : et}; the contract allows null only at the paths of NULLABLE_PATHS`);
    return;
  }
  if (et === "null") {
    // The example shows null here: the contract's type for the value is the one in NULLABLE_PATHS.
    if (nullable === undefined) out.push(`${path}: the example has null at a path that NULLABLE_PATHS does not list`);
    else if (at !== nullable) out.push(`${path}: ${at}, expected ${nullable} or null`);
    return;
  }
  if (et !== at) {
    out.push(`${path}: ${at}, expected ${et}`);
    return;
  }
  if (et === "array") {
    if (SOURCE_LIST.test(path)) {
      sourceListProblems(example as unknown[], actual as unknown[], path, out);
      return;
    }
    const first = (example as unknown[])[0];
    if (first === undefined) return;
    (actual as unknown[]).slice(0, 50).forEach((item, i) => shapeProblems(first, item, `${path}/${i}`, out));
    return;
  }
  if (et !== "object") return;
  const leaf = /\/(schema|trace|record|params|inputSchemas\/(add|edit|close)|links|properties)$/.test(path);
  if (leaf) return;
  for (const [k, v] of Object.entries(example as Record<string, unknown>)) {
    const a = (actual as Record<string, unknown>)[k];
    if (a === undefined) {
      if (!OPTIONAL.has(k)) out.push(`${path}/${k}: missing`);
      continue;
    }
    shapeProblems(v, a, `${path}/${k}`, out);
  }
}

export function assertShape(name: string, example: unknown, actual: unknown): void {
  const problems: string[] = [];
  shapeProblems(example, actual, name, problems);
  assert.deepEqual(problems, [], `${name} answers in the documented shape`);
}

/** The example's `write` of a kind that has one (with a lifecycle), so `kinds[].write` is checked although `kinds[0].write` is null. */
export const EXAMPLE_WRITE: unknown = (DASH_META_EXAMPLE.kinds as { write: { lifecycle: unknown } | null }[]).find((k) => k.write !== null && k.write.lifecycle !== null)?.write;

/** Shape problems of every non-null `kinds[].write` of a `dash_meta` answer, against `EXAMPLE_WRITE`. */
export function writeShapeProblems(meta: unknown): string[] {
  const out: string[] = [];
  const kinds = (meta as { kinds?: unknown } | null)?.kinds;
  if (!Array.isArray(kinds)) return ["dash_meta/kinds: not an array"];
  kinds.forEach((k, i) => {
    const w = (k as { write?: unknown } | null)?.write;
    if (w !== null && w !== undefined) shapeProblems(EXAMPLE_WRITE, w, `dash_meta/kinds/${i}/write`, out);
  });
  return out;
}

// Addon contract: Conduit docs/DASHBOARD_API.md, jobs and uploads.

const VIEW_DISPLAYS = new Set(["cards", "table", "list"]);
const CONTROL_TYPES = new Set(["date", "select", "number", "text"]);

/** Problems of a `dash_meta.addons` value, including each view's variant. */
export function addonsShapeProblems(addons: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(addons)) return ["dash_meta/addons: not an array"];
  addons.forEach((a, i) => {
    const p = `dash_meta/addons/${i}`;
    if (!isObject(a)) return void out.push(`${p}: not an object`);
    for (const k of ["id", "title", "version"]) if (typeof a[k] !== "string") out.push(`${p}/${k}: missing or not a string`);
    if (!Array.isArray(a.views)) return void out.push(`${p}/views: missing or not an array`);
    a.views.forEach((v, j) => {
      const q = `${p}/views/${j}`;
      if (!isObject(v)) return void out.push(`${q}: not an object`);
      for (const k of ["id", "title", "action"]) if (typeof v[k] !== "string") out.push(`${q}/${k}: missing or not a string`);
      if (v.type === "jobs") {
        for (const k of ["cost", "draftAction", "checkAction"]) if (typeof v[k] !== "string") out.push(`${q}/${k}: missing or not a string`);
        if (!Array.isArray(v.draft) || !v.draft.every((c) => isObject(c) && typeof c.label === "string" && typeof c.pointer === "string" && typeof c.format === "string")) out.push(`${q}/draft: not a list of cards`);
        return;
      }
      if (v.type === "upload") {
        if (!Array.isArray(v.accept) || v.accept.length < 1 || v.accept.length > 5 || !v.accept.every((ext) => typeof ext === "string")) out.push(`${q}/accept: expected 1 to 5 strings`);
      } else if (v.type !== "report") out.push(`${q}/type: not "report"`);
      if (v.controls !== undefined && (!Array.isArray(v.controls) || !v.controls.every((c) => isObject(c) && CONTROL_TYPES.has(c.type as string) && typeof c.name === "string" && typeof c.label === "string"))) out.push(`${q}/controls: not a list of controls`);
      if (!isObject(v.display) || !VIEW_DISPLAYS.has(v.display.type as string)) out.push(`${q}/display: not cards, table or list`);
    });
  });
  return out;
}

/** Uses only shape and enum checks. Diagnostics name paths and types, never values from a job or input. */
export function jobsShapeProblems(value: unknown): string[] {
  const out: string[] = [];
  const name = "dash_addon_jobs";
  const draft = JOBS_LIST_EXAMPLE.items[0]!;
  shapeProblems({ truncated: false, items: [{ ...draft, draft: {}, answer: null }] }, value, name, out);
  if (!isObject(value) || !Array.isArray(value.items)) return out;
  value.items.forEach((job, i) => {
    if (!isObject(job)) return;
    const path = `${name}/items/${i}`;
    if (!JOB_STATES.some((state) => state === job.state)) out.push(`${path}/state: not one of the documented states`);
    if (job.answerOf !== undefined && job.answerOf !== "core" && !JOB_ANSWER_BRANCHES.some((branch) => branch === job.answerOf)) {
      out.push(`${path}/answerOf: not one of the documented branches`);
    }
    if (job.tStart !== undefined) shapeProblems(0, job.tStart, `${path}/tStart`, out);
    if (job.ref !== undefined) shapeProblems("", job.ref, `${path}/ref`, out);
    if (job.file !== undefined) shapeProblems({ output: "", name: "", bytes: 0 }, job.file, `${path}/file`, out);
  });
  return out;
}

export function jobInputShapeProblems(value: unknown): string[] {
  const out: string[] = [];
  shapeProblems(JOB_INPUT_EXAMPLE, value, "dash_addon_input", out);
  return out;
}

/** Problems of a `task_help` answer, with or without an action. */
export function taskHelpShapeProblems(answer: unknown, withAction: boolean): string[] {
  const out: string[] = [];
  if (!isObject(answer)) return ["task_help: not an object"];
  const strings = withAction ? ["addon", "action", "summary", "effect"] : ["addon", "title", "description"];
  for (const k of strings) if (typeof answer[k] !== "string") out.push(`task_help/${k}: missing or not a string`);
  if (withAction) {
    const hasResultBranches = answer.effect === "external-start" || answer.effect === "external-check";
    if (!isObject(answer.args)) out.push("task_help/args: missing or not an object (a JSON Schema)");
    if ((!hasResultBranches || answer.result !== undefined) && !isObject(answer.result)) out.push("task_help/result: missing or not an object (a JSON Schema)");
    if (answer.upload !== null) {
      if (!isObject(answer.upload)) out.push("task_help/upload: expected an object or null");
      else {
        if (typeof answer.upload.argument !== "string") out.push("task_help/upload/argument: missing or not a string");
        if (typeof answer.upload.maxBytes !== "number") out.push("task_help/upload/maxBytes: missing or not a number");
      }
    }
    for (const k of ["starts", "checks", "requestKey", "note"]) if (answer[k] !== undefined && typeof answer[k] !== "string") out.push(`task_help/${k}: not a string`);
    for (const k of ["results", "outputs", "caps", "writes"]) if (answer[k] !== undefined && !isObject(answer[k])) out.push(`task_help/${k}: not an object`);
  } else if (!Array.isArray(answer.actions) || !answer.actions.every((x) => isObject(x) && typeof x.name === "string" && typeof x.summary === "string")) out.push("task_help/actions: not a list of { name, summary }");
  return out;
}

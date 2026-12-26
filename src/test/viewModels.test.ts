/**
 * Pure view models: calendar helpers, the hash parser, forms, and the records view model. The browser modules are pure where tested here: no DOM is needed.
 * The hash tests register the screens of the shell's synthetic test plugin.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeToolsOf } from "../api.js";
import { addDays, formatDate, isoWeek } from "../client/format.js";
import {
  buildArgs,
  fieldForPath,
  formFor,
  initialState,
  mapWriteError,
  newRequestKey,
  REQUEST_KEY_PATTERN,
  RequestKeys,
  resultRecords,
  writeToolOf,
  type FieldState,
  type FormSpec,
} from "../client/forms.js";
import { formatHash, MAX_HASH_LENGTH, parseHash, registerScreens, type Route } from "../client/hash.js";
import { defaultColumns, filtersToWhere, MAX_DEFAULT_COLUMNS, pageInfo, recordsQuery } from "../client/records.js";
import type { Meta } from "../client/types.js";
import { DASH_META_EXAMPLE } from "./apiExamples.js";
import { register } from "./shellPlugin.js";
import { WRITE_RESULT } from "./fixtures.js";

registerScreens(register().screens);

function meta(patch: Partial<Meta> = {}): Meta {
  return { ...(JSON.parse(JSON.stringify(DASH_META_EXAMPLE)) as Meta), ...patch };
}

// ---------- Calendar helpers of the shell (format.ts) ----------

test("F6 13.9 calendar helpers: isoWeek is Monday to Sunday, across the year and a leap day; addDays and formatDate", () => {
  for (const [today, monday, sunday] of [
    ["2026-12-07", "2026-12-07", "2026-12-13"], // a Monday
    ["2026-12-09", "2026-12-07", "2026-12-13"], // a Wednesday
    ["2026-12-13", "2026-12-07", "2026-12-13"], // a Sunday stays in its week
    ["2026-12-14", "2026-12-14", "2026-12-20"], // the next Monday starts a new week
    ["2027-01-01", "2026-12-28", "2027-01-03"], // across the year
    ["2028-02-29", "2028-02-28", "2028-03-05"], // leap day
  ] as const) {
    assert.deepEqual(isoWeek(today), { monday, sunday }, today);
  }
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(formatDate("2026-12-08"), "08.12.2026");
});

// ---------- 13.10 hash parser ----------

test("F6 13.10 hash parser: valid routes round-trip", () => {
  const routes: Route[] = [
    { view: "home" },
    { view: "records", kind: "deadlines", preset: null, filters: [], sort: null, offset: 0, open: null },
    { view: "records", kind: "deadlines", preset: "daily-log", filters: [{ field: "status", value: "open" }, { field: "what", value: "a:b & c=d #e %" }], sort: { field: "due", dir: "desc" }, offset: 50, open: "d0001" },
    { view: "ext", screen: "day", args: { date: null } },
    { view: "ext", screen: "day", args: { date: "2026-12-08" } },
    { view: "ext", screen: "pair", args: { date: "2026-12-08", id: "80e54aaf1479" } },
    { view: "form", tool: "add_task", id: null },
    { view: "form", tool: "edit_deadline", id: "d0001" },
    { view: "ext", screen: "item", args: { id: "new-task" } },
  ];
  for (const r of routes) assert.deepEqual(parseHash(formatHash(r)), r, formatHash(r));
  assert.deepEqual(parseHash(""), { view: "home" });
  assert.deepEqual(parseHash("#"), { view: "home" });
  assert.deepEqual(parseHash("#/"), { view: "home" });
});

test("F6 13.10 hash parser: hostile input gives a safe route or not found, never throws", () => {
  const nf = { view: "notfound" };
  const hostile: unknown[] = [
    null,
    undefined,
    42,
    {},
    ["#/home"],
    "#/%E0%A4%A", // broken percent-encoding
    "#/records/%E0%A4%A",
    "#/records/<script>alert(1)</script>",
    "#/records/..%2F..%2Fpackage.json",
    "#/records/../etc",
    "#/records/a/b",
    "#/records/__proto__x/",
    "#javascript:alert(1)",
    "javascript:alert(1)",
    "#/form/propose%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E",
    "#/form/add_task?id=%3Cscript%3E",
    "#/pair?date=2026-12-08&id=%3Cscript%3E",
    "#/pair?date=<b>&id=80e54aaf1479",
    "#/item/%3Cscript%3E",
    "#/day/extra",
    "#/unknown",
    `#/records/${"a".repeat(65)}`,
    `#/home?${"x".repeat(MAX_HASH_LENGTH)}`,
  ];
  for (const h of hostile) {
    const r = parseHash(h);
    assert.ok(r.view === "notfound" || r.view === "home" || r.view === "records" || r.view === "form" || (r.view === "ext" && r.screen === "pair"), String(h));
    if (typeof h !== "string" || h.includes("<") || h.includes("%3C") || h.includes("..") || h.includes("%E0") || h.length > MAX_HASH_LENGTH) {
      if (r.view === "records" || r.view === "form" || r.view === "ext") {
        // A route that parses carries only checked values.
        assert.doesNotMatch(JSON.stringify(r), /<|>|\.\.|script/i, String(h));
      }
    }
  }
  assert.deepEqual(parseHash("#/records/<script>"), nf);
  assert.deepEqual(parseHash("#/form/add_task?id=%3Cscript%3E"), nf);
  assert.deepEqual(parseHash("#/pair?date=2026-12-08&id=zzz"), nf);
  assert.deepEqual(parseHash("#/item/%3Cscript%3E"), nf);
  assert.deepEqual(parseHash("#/day/extra"), nf, "a second segment the screen does not take");

  // Bad arguments are dropped, the route stays: filters with bad names, bad sort, bad offset, bad open id.
  const r = parseHash("#/records/tasks?f=__proto__%3Ax&f=%3Cb%3E%3A1&f=status%3Aopen&f=nocolon&sort=due%3Aup&offset=-5&open=%3Cx%3E&menu=%3Cm%3E&f=" + "s%3A" + "v".repeat(600));
  assert.deepEqual(r, { view: "records", kind: "tasks", preset: null, filters: [{ field: "status", value: "open" }], sort: null, offset: 0, open: null });
  // No object is keyed by input: the route is a plain object.
  assert.equal(Object.getPrototypeOf(r), Object.prototype);
  // At most 8 filters.
  const many = parseHash(`#/records/tasks?${Array.from({ length: 20 }, (_, i) => `f=f${i}%3Av`).join("&")}`);
  assert.equal(many.view === "records" ? many.filters.length : -1, 8);
  // A filter value is text: whatever it holds stays a string argument.
  const v = parseHash("#/records/tasks?f=what%3A%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E");
  assert.deepEqual(v.view === "records" ? v.filters : null, [{ field: "what", value: "<img src=x onerror=alert(1)>" }]);
});

// ---------- 13.12 forms ----------

const ALL_TOOLS = ["add_deadline", "edit_deadline", "close_deadline", "add_decision", "edit_decision", "close_decision", "add_task", "edit_task", "close_task", "add_daily", "add_post", "edit_post", "close_post", "add_metrics", "add_handoff"];

function spec(tool: string): FormSpec {
  const s = formFor(meta(), tool);
  assert.ok(s !== null, tool);
  return s;
}

const fixedRandom = (seed = 7) => {
  let x = seed;
  return (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      out[i] = x & 0xff;
    }
    return out;
  };
};

test("F6 13.12 forms: a form from each example write tool's input schema; no form for propose or anything else", () => {
  const m = meta();
  assert.deepEqual([...writeToolsOf(m)].sort(), [...ALL_TOOLS].sort(), "the server lists the same write tools");
  for (const tool of ALL_TOOLS) {
    const s = spec(tool);
    const verb = tool.split("_")[0];
    assert.equal(s.verb, verb);
    assert.equal(s.needsRecord, verb !== "add");
    assert.ok(s.fields.every((f) => !["requestKey", "id", "expectedHash", "data", "changes", "remove"].includes(f.name) || f.group === "body"), tool);
  }
  for (const tool of ["propose", "context", "ping", "dash_meta", "get", "add_", "add_unknown", "delete_task", "add_task_x"]) assert.equal(formFor(m, tool), null, tool);
  assert.equal(writeToolOf(m, "propose"), null);

  // Controls by type: string, enum (select), date, number, integer, nullable, list, link.
  const deadline = spec("add_deadline");
  const by = (s: FormSpec, name: string) => s.fields.find((f) => f.name === name);
  assert.deepEqual(deadline.fields.map((f) => [f.name, f.control, f.required]), [["what", "text", true], ["due", "date", true], ["post", "link", false], ["topic", "select", false], ["who", "select", false]]);
  assert.equal(by(deadline, "post")?.link, "posts");
  assert.equal(by(deadline, "who")?.info.nullable, true);
  assert.equal(by(spec("add_daily"), "hours")?.control, "number");
  assert.equal(by(spec("add_daily"), "hours")?.info.type, "number");
  assert.equal(by(spec("add_metrics"), "impressions")?.info.type, "integer");
  assert.equal(by(spec("add_handoff"), "firstSteps")?.control, "list");
  assert.equal(by(spec("close_deadline"), "reason")?.group, "top");
  assert.deepEqual(spec("edit_deadline").fields.filter((f) => f.removable).map((f) => f.name), ["post", "topic", "who"]);
});

test("F6 13.12 forms: typed values (number, integer), nullable none sends null, required checked, lists", () => {
  const d = spec("add_daily");
  const st = initialState(d);
  st["body:date"] = { text: "2026-12-08", list: [], none: false, remove: false };
  st["body:hours"] = { text: "2.5", list: [], none: false, remove: false };
  st["body:note"] = { text: "Synthetic note", list: [], none: false, remove: false };
  const r = buildArgs(d, st);
  assert.deepEqual(r, { ok: true, args: { data: { date: "2026-12-08", hours: 2.5, note: "Synthetic note" } } });

  const mt = spec("add_metrics");
  const ms = initialState(mt);
  ms["body:post"] = { text: "p0001", list: [], none: false, remove: false };
  ms["body:window"] = { text: "impressions-7d", list: [], none: false, remove: false };
  ms["body:impressions"] = { text: "1.5", list: [], none: false, remove: false };
  ms["body:date"] = { text: "2026-12-10", list: [], none: false, remove: false };
  const bad = buildArgs(mt, ms);
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.fields["body:impressions"], "Enter a whole number");
  ms["body:impressions"] = { text: "-1", list: [], none: false, remove: false };
  assert.equal((buildArgs(mt, ms) as { fields: Record<string, string> }).fields["body:impressions"], "At least 0");
  ms["body:impressions"] = { text: "420", list: [], none: false, remove: false };
  const good = buildArgs(mt, ms);
  assert.ok(good.ok);
  assert.strictEqual((good.args.data as { impressions: unknown }).impressions, 420, "sent as a JSON number, not a string");

  const dl = spec("add_deadline");
  const ds = initialState(dl);
  const missing = buildArgs(dl, ds);
  assert.deepEqual(!missing.ok && missing.fields, { "body:what": "Required", "body:due": "Required" });
  ds["body:what"] = { text: "Check the digest", list: [], none: false, remove: false };
  ds["body:due"] = { text: "2026-12-20", list: [], none: false, remove: false };
  ds["body:who"] = { text: "", list: [], none: true, remove: false };
  assert.deepEqual(buildArgs(dl, ds), { ok: true, args: { data: { what: "Check the digest", due: "2026-12-20", who: null } } });

  const h = spec("add_handoff");
  const hs = initialState(h);
  hs["body:date"] = { text: "2026-12-08", list: [], none: false, remove: false };
  hs["body:firstSteps"] = { text: "", list: ["One", " ", "Two"], none: false, remove: false };
  hs["body:open"] = { text: "", list: ["1", "2", "3", "4", "5", "6"], none: false, remove: false };
  const lr = buildArgs(h, hs);
  assert.deepEqual(!lr.ok && lr.fields, { "body:open": "At most 5 items" });
  hs["body:open"] = { text: "", list: [], none: false, remove: false };
  assert.deepEqual(buildArgs(h, hs), { ok: true, args: { data: { date: "2026-12-08", firstSteps: ["One", "Two"] } } });
});

test("F6 13.12 forms: edit sends expectedHash, only changed fields, and remove for set optional fields", () => {
  const e = spec("edit_deadline");
  const record = { schemaVersion: 2, id: "d0001", kind: "deadlines", what: "Review the webhook build", due: "2026-12-09", status: "open", who: "owner", topic: "other" };
  const loaded = { id: "d0001", hash: "27ef0d840325", record };
  const st = initialState(e, record);
  assert.equal(st["body:what"]?.text, "Review the webhook build");
  assert.equal(st["body:who"]?.text, "owner");
  assert.deepEqual(buildArgs(e, st, loaded), { ok: false, fields: {}, form: ["Nothing to change: no field differs from the record"] });
  st["body:due"] = { ...(st["body:due"] as FieldState), text: "2026-12-11" };
  st["body:topic"] = { ...(st["body:topic"] as FieldState), remove: true };
  st["body:who"] = { ...(st["body:who"] as FieldState), none: true };
  assert.deepEqual(buildArgs(e, st, loaded), { ok: true, args: { id: "d0001", expectedHash: "27ef0d840325", changes: { due: "2026-12-11", who: null }, remove: ["topic"] } });
  // Remove of a field that is not set is not sent; clearing a set optional field asks for Remove instead.
  const st2 = initialState(e, record);
  st2["body:post"] = { ...(st2["body:post"] as FieldState), remove: true };
  st2["body:topic"] = { ...(st2["body:topic"] as FieldState), text: "" };
  const r2 = buildArgs(e, st2, loaded);
  assert.deepEqual(!r2.ok && r2.fields, { "body:topic": "Empty: use Remove to clear this field" });
  // Close: id, expectedHash and the reason.
  const c = spec("close_deadline");
  const cs = initialState(c, record);
  cs["top:reason"] = { text: "Done in the call", list: [], none: false, remove: false };
  assert.deepEqual(buildArgs(c, cs, loaded), { ok: true, args: { reason: "Done in the call", id: "d0001", expectedHash: "27ef0d840325" } });
  assert.deepEqual(buildArgs(c, initialState(c), undefined), { ok: false, fields: {}, form: ["The record is not loaded"] });
});

// ---------- Fields and list rows the user did not touch ----------

const S = { type: "string" };
const strings = { type: "array", items: S };
const BODY = {
  title: S,
  tags: strings,
  must: strings,
  obj: { type: "object" },
  objs: { type: "array", items: { type: "object" } },
  note: S,
  nums: { type: "array", items: { type: "integer" } },
};

/** The form of a synthetic kind: `title`, `must` and `obj` are required, the other fields can be removed. */
function syntheticSpec(verb: "add" | "edit", properties: Record<string, unknown> = BODY, required: string[] = ["title", "must", "obj"]): FormSpec {
  const m = meta();
  const base = m.kinds.find((k) => k.name === "deadlines") as Meta["kinds"][number];
  const optional = Object.keys(properties).filter((k) => !required.includes(k));
  const input = {
    add: { type: "object", properties: { data: { type: "object", properties, required } }, required: ["data"] },
    edit: { type: "object", properties: { changes: { type: "object", properties }, remove: { type: "array", items: { enum: optional } } } },
  };
  const kind = { ...base, name: "things", links: {}, write: { ...base.write, noun: "thing", tools: ["add", "edit"], inputSchemas: input } } as unknown as Meta["kinds"][number];
  const s = formFor(meta({ kinds: [kind] }), `${verb}_thing`);
  assert.ok(s !== null);
  return s;
}

const NOTHING = { ok: false, fields: {}, form: ["Nothing to change: no field differs from the record"] };

/** Loads `record` into the edit form, lets `change` act as the user, and builds the arguments. The list editor's empty row is added as in the page. */
function editSynthetic(record: Record<string, unknown>, change: (field: (name: string) => FieldState) => void) {
  const s = syntheticSpec("edit");
  const st = initialState(s, record);
  for (const f of s.fields) if (f.control === "list" && st[f.key]?.list.length === 0) st[f.key]?.list.push("");
  change((name) => st[`body:${name}`] as FieldState);
  return buildArgs(s, st, { id: "g0001", hash: "aaaaaaaaaaaa", record });
}
const changed = (changes: Record<string, unknown>, remove?: string[]) => ({ ok: true, args: { id: "g0001", expectedHash: "aaaaaaaaaaaa", changes, ...(remove === undefined ? {} : { remove }) } });

test("forms: an edit sends only what the user touched; spaces, empty and null items and values the form cannot show stay as they are", () => {
  for (const tags of [[" a", "", "b"], ["a\n", "b"], ["a", null]]) {
    const record = { title: "Old", tags, must: [], obj: { a: 1 }, objs: [{ b: 2 }], note: "" };
    assert.deepEqual(editSynthetic(record, (f) => void (f("title").text = "New")), changed({ title: "New" }), JSON.stringify(tags));
    assert.deepEqual(editSynthetic(record, () => {}), NOTHING, JSON.stringify(tags));
  }
});

test("forms: a required list can be emptied, an optional one asks for Remove, and Remove works for a value the form cannot show", () => {
  const record = { title: "Old", tags: ["a"], must: ["x"], obj: {}, objs: [{ b: 2 }] };
  assert.deepEqual(editSynthetic(record, (f) => void (f("must").list = [""])), changed({ must: [] }));
  assert.deepEqual(editSynthetic(record, (f) => void (f("tags").list = [""])), { ok: false, fields: { "body:tags": "Empty: use Remove to clear this field" }, form: [] });
  assert.deepEqual(editSynthetic(record, (f) => void (f("objs").remove = true)), changed({}, ["objs"]));
});

test("forms: in a list the user touched, only the touched rows change", () => {
  const record = { title: "Old", tags: ["  a ", "", "b", null], must: [], obj: {}, nums: [1, 2] };
  assert.deepEqual(editSynthetic(record, (f) => void f("tags").list.push(" c ", "")), changed({ tags: ["  a ", "", "b", null, "c"] }));
  assert.deepEqual(editSynthetic(record, (f) => void (f("tags").list[2] = "bb")), changed({ tags: ["  a ", "", "bb", null] }));
  assert.deepEqual(editSynthetic(record, (f) => void f("tags").list.shift()), changed({ tags: ["", "b", null] }));
  assert.deepEqual(editSynthetic(record, (f) => void f("tags").list.push("")), NOTHING);
  assert.deepEqual(editSynthetic(record, (f) => void f("nums").list.push("3")), changed({ nums: [1, 2, 3] }));
  assert.deepEqual(editSynthetic(record, (f) => void (f("nums").list[1] = "x")), { ok: false, fields: { "body:nums": "x: Enter a whole number" }, form: [] });
});

test("forms: an add sends an empty required list, asks for one with minItems, and says which required field a form cannot enter", () => {
  const plain = syntheticSpec("add", { title: S, must: strings }, ["title", "must"]);
  const st = initialState(plain);
  (st["body:title"] as FieldState).text = "New";
  assert.deepEqual(buildArgs(plain, st), { ok: true, args: { data: { title: "New", must: [] } } });
  const least = syntheticSpec("add", { must: { ...strings, minItems: 1 } }, ["must"]);
  assert.deepEqual(buildArgs(least, initialState(least)), { ok: false, fields: { "body:must": "Required" }, form: [] });
  const object = syntheticSpec("add", { obj: { type: "object" } }, ["obj"]);
  assert.deepEqual(buildArgs(object, initialState(object)), { ok: false, fields: { "body:obj": "This field cannot be entered in a form" }, form: [] });
});

test("forms: only a text with a limit over 200 is a multi-line field by its schema", () => {
  const s = syntheticSpec("add", { free: S, short: { ...S, maxLength: 200 }, long: { ...S, maxLength: 201 }, pattern: { ...S, pattern: "^a" }, time: { ...S, format: "date-time" } }, []);
  assert.deepEqual(s.fields.map((f) => [f.name, f.control]), [["free", "text"], ["short", "text"], ["long", "textarea"], ["pattern", "text"], ["time", "text"]]);
});

test("F6 13.12 forms: requestKey is dash- plus 16 lowercase letters, kept on retry, replaced on change and after KEY_MISMATCH", () => {
  for (let seed = 1; seed < 200; seed++) {
    const k = newRequestKey(fixedRandom(seed));
    assert.match(k, REQUEST_KEY_PATTERN);
    assert.match(k, /^[A-Za-z0-9._-]{8,64}$/, "fits the tool schema's requestKey pattern");
    assert.doesNotMatch(k.slice(5), /\d/);
  }
  const keys = new RequestKeys(fixedRandom(3));
  const a = keys.keyFor({ data: { what: "x" } });
  assert.equal(keys.keyFor({ data: { what: "x" } }), a, "a retry of the same data keeps the key");
  const b = keys.keyFor({ data: { what: "y" } });
  assert.notEqual(b, a, "changed data gets a new key");
  assert.equal(keys.keyFor({ data: { what: "y" } }), b);
  const mapped = mapWriteError(spec("add_deadline"), { code: "KEY_MISMATCH", message: "this requestKey was used for a different call" });
  assert.equal(mapped.newKey, true);
  if (mapped.newKey) keys.replace();
  const c = keys.keyFor({ data: { what: "y" } });
  assert.notEqual(c, b, "after KEY_MISMATCH the same data gets a new key");
  keys.replace();
  assert.notEqual(keys.keyFor({ data: { what: "y" } }), c, "after a successful write the next submit is a new change");
});

test("F6 13.12 forms: the four error shapes map to fields; HASH_CONFLICT offers reload; INVALID_STATE shows the message", () => {
  const add = spec("add_deadline");
  const edit = spec("edit_deadline");
  // INVALID: Conduit sends the issue list as `details` (store issues start at the record; size issues at the argument).
  const inv = mapWriteError(add, {
    code: "INVALID",
    message: "2 validation problem(s)",
    details: [
      { kind: "deadlines", id: "d0010", path: "/what", message: "must NOT have more than 200 characters" },
      { path: "/data/due", message: "a string is 9000 bytes, over the limit of 4096" },
      { kind: "deadlines", id: "d0011", ref: "$d0", path: "derived/publish/due", message: "outside the years" },
    ],
  });
  assert.deepEqual(inv.fields, { "body:what": "must NOT have more than 200 characters", "body:due": "a string is 9000 bytes, over the limit of 4096" });
  assert.deepEqual(inv.form, ["derived record derived/publish/due: outside the years"]);
  // The older shape `details.issues` is read too.
  assert.deepEqual(mapWriteError(add, { code: "INVALID", message: "x", details: { issues: [{ path: "/data/what", message: "bad" }] } }).fields, { "body:what": "bad" });
  // INVALID_REQUEST: `{ path, message }` over the tool arguments.
  const ir = mapWriteError(edit, { code: "INVALID_REQUEST", message: "the arguments do not match the tool schema", details: [{ path: "/changes/due", message: 'must match format "date"' }, { path: "/changes", message: "must NOT have additional properties" }] });
  assert.deepEqual(ir.fields, { "body:due": 'must match format "date"' });
  assert.deepEqual(ir.form, ["/changes: must NOT have additional properties"]);
  // SECRET: path and pattern id, never the value.
  const sec = mapWriteError(add, { code: "SECRET", message: "a value looks like a secret (pattern fake-secret) at /data/what; it was not written", details: { path: "/data/what", patternId: "fake-secret" } });
  assert.deepEqual(sec.fields, { "body:what": "This looks like a secret (pattern fake-secret); nothing was written" });
  const secTop = mapWriteError(spec("close_deadline"), { code: "SECRET", message: "m", details: { path: "/reason", patternId: "p1" } });
  assert.deepEqual(secTop.fields, { "top:reason": "This looks like a secret (pattern p1); nothing was written" });
  // HASH_CONFLICT: reload the record.
  const hc = mapWriteError(edit, { code: "HASH_CONFLICT", message: "record deadlines/d0001 changed", details: { kind: "deadlines", id: "d0001", hash: "f00f00f00f00" } });
  assert.equal(hc.reload, true);
  assert.equal(hc.form.length, 1);
  // INVALID_STATE: the message.
  const st = mapWriteError(edit, { code: "INVALID_STATE", message: "record deadlines/d0002 is already done and cannot be changed" });
  assert.deepEqual(st.form, ["record deadlines/d0002 is already done and cannot be changed"]);
  // Other codes: code and message.
  assert.deepEqual(mapWriteError(add, { code: "LINK", message: "1 broken link(s)" }).form, ["LINK: 1 broken link(s)"]);
  assert.equal(fieldForPath(add, "/data/nope"), null);
  assert.equal(fieldForPath(add, "/data/what~1x"), null);
});

test("F6 13.12 forms: the result lists the written record and every derived and closed record", () => {
  const rows = resultRecords({ ...WRITE_RESULT, closed: [{ effect: "impressions-close", kind: "deadlines", id: "d0004", hash: "abcabcabcabc" }] });
  assert.deepEqual(rows.map((r) => [r.role, `${r.kind}/${r.id}`, r.by]), [
    ["written", "posts/p0003", null],
    ["derived", "deadlines/d0010", "publish-deadline"],
    ["closed", "deadlines/d0004", "impressions-close"],
  ]);
});

// ---------- Records view model ----------

// Changed 2026-12-21: was "id plus the first five scalars"; the tasks line
// expected ["id", "title", "build", "card", "due", "status"] and there was no limit case.
test("F6 4.2 records: without a template, id plus every scalar up to 12 columns (objects and arrays left out)", () => {
  const m = meta();
  const k = (n: string) => m.kinds.find((x) => x.name === n) as Meta["kinds"][number];
  assert.deepEqual(defaultColumns(k("builds")), ["id", "title", "status", "started", "comment", "cardId"], "objects and arrays left out");
  assert.deepEqual(defaultColumns(k("tasks")), ["id", "title", "build", "card", "due", "status", "doneOn"]);
  const wide = { ...k("tasks"), schema: { type: "object", properties: Object.fromEntries([["id", { type: "string" }], ["kind", { type: "string" }], ["list", { type: "array" }], ...Array.from({ length: 14 }, (_, i) => [`f${i}`, { type: "string" }])]) } };
  assert.deepEqual(defaultColumns(wide), ["id", ...Array.from({ length: MAX_DEFAULT_COLUMNS - 1 }, (_, i) => `f${i}`)], "at most 12 columns, id first");
  assert.equal(MAX_DEFAULT_COLUMNS, 12);
});

test("F6 4.2 records: typed filters send JSON values; paging follows truncated with offset + items.length", () => {
  const m = meta();
  const daily = m.kinds.find((x) => x.name === "daily") as Meta["kinds"][number];
  const f = filtersToWhere(daily, [{ field: "hours", value: "2.5" }, { field: "date", value: "2026-12-08" }]);
  assert.deepEqual(f, { ok: true, where: [{ field: "hours", op: "eq", value: { const: 2.5 } }, { field: "date", op: "eq", value: { const: "2026-12-08" } }] });
  const bad = filtersToWhere(daily, [{ field: "hours", value: "two" }, { field: "createdBy", value: "x" }, { field: "date", value: "2026-02-30" }]);
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.problems.length, 3);
  const q = recordsQuery({ kind: "daily", base: [{ field: "date", op: "gte", value: { today: -7 } }], filters: [], sort: null, baseOrder: [{ field: "date", dir: "desc" }], offset: 50 });
  assert.deepEqual(q, { kind: "daily", where: [{ field: "date", op: "gte", value: { today: -7 } }], order: [{ field: "date", dir: "desc" }], offset: 50, limit: 50 });
  assert.deepEqual(pageInfo(0, 50, 120, false), { from: 1, to: 50, total: 120, next: 50 });
  assert.deepEqual(pageInfo(0, 17, 120, true), { from: 1, to: 17, total: 120, next: 17 }, "a cut page continues after its last item");
  assert.deepEqual(pageInfo(100, 20, 120, false), { from: 101, to: 120, total: 120, next: null });
  assert.deepEqual(pageInfo(0, 0, 0, false), { from: 0, to: 0, total: 0, next: null });
});

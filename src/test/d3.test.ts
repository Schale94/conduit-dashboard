/**
 * Addon views. Pure view models, the dashboard API against the fake Conduit, a renderer test through
 * `makeEl` with a fake document, and static checks. No DOM library.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADDON_TOOLS, HEADER_CONFIG_HASH, HEADER_ERROR, handleApi, type ApiReply } from "../api.js";
import {
  addonSet,
  buildArgs,
  cellText,
  checkValue,
  controlsModel,
  displayModel,
  findView,
  formatCell,
  helpAddon,
  initialValues,
  INTERNAL_TEXT,
  parsePointer,
  prepareView,
  resolvePointer,
  runView,
  taskError,
  type CallFn,
  type ControlSpec,
} from "../client/addons.js";
import { HEADER_ERROR as CLIENT_HEADER_ERROR, LOCAL_TIMEOUT, readAnswer, TIMEOUT_MESSAGE } from "../client/api.js";
import { Connection } from "../client/connection.js";
import type { DocLike, ElementLike } from "../client/el.js";
import { addonHash, formatHash, parseHash } from "../client/hash.js";
import { UNPAIRED, UNPAIRED_MESSAGE } from "../client/pairing.js";
import type { AddonView, Meta, ViewDisplay } from "../client/types.js";
import { ConduitClient } from "../mcpClient.js";
import {
  ADDON_SCHEMAS,
  DASH_META_ADDONS_EXAMPLE,
  DASH_META_EXAMPLE,
  TASK_EXAMPLES,
  TASK_HELP_ACTION_EXAMPLE,
  TASK_HELP_ADDON_EXAMPLE,
} from "./apiExamples.js";
import { addonsShapeProblems, shapeProblems, taskHelpShapeProblems } from "./contract/shape.js";
import { ADDON_FAULT_MESSAGES, ADDON_REFUSED, checkTaskArgs, fakeConduit, FAKE_LOCAL_DATE, type FakeAddon, type FakeConduit } from "./fakeConduit.js";
import { ManualTimer, memoryLog, stubSessions } from "./stub.js";

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface Answer {
  status: number;
  ok: boolean;
  marked: boolean;
  headers: Record<string, string>;
  value?: unknown;
  error?: { code: string; message: string; details?: unknown };
}

/** The fake Conduit behind the real MCP client and the dashboard's own API (`handleApi`), read as the browser reads it (`readAnswer`). */
async function setup(o: { addons?: boolean; start?: boolean } = {}): Promise<{ fake: FakeConduit; client: ConduitClient; api: (tool: string, args: Record<string, unknown>) => Promise<Answer>; call: CallFn }> {
  const fake = fakeConduit({ addons: o.addons });
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  if (o.start !== false) await client.start();
  const api = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
    const r: ApiReply | null = await handleApi(client, { tool, body: JSON.stringify(args), retry: false });
    assert.ok(r !== null, `${tool} is a known route`);
    const marked = r.headers[HEADER_ERROR] === "1";
    const a = readAnswer<unknown>(r.status, r.status < 400, marked, r.body, null);
    return a.ok ? { status: r.status, ok: true, marked, headers: r.headers, value: a.value } : { status: r.status, ok: false, marked, headers: r.headers, error: a.error };
  };
  const call: CallFn = async (tool, args) => {
    const a = await api(tool, args);
    return a.ok ? { ok: true, value: a.value } : { ok: false, error: a.error as { code: string; message: string } };
  };
  return { fake, client, api, call };
}

function metaWith(addons: unknown[]): Meta {
  return { ...(clone(DASH_META_EXAMPLE) as unknown as Meta), localDate: FAKE_LOCAL_DATE, addons: clone(addons) as Meta["addons"] };
}

const VIEWS = clone(DASH_META_ADDONS_EXAMPLE) as unknown as { id: string; views: AddonView[] }[];
const OVERVIEW = VIEWS[0]!.views[0]!;
const CHECK = VIEWS[1]!.views[0]!;

const addonCalls = (fake: FakeConduit) => fake.calls.filter((c) => ADDON_TOOLS.has(c.tool));

// ---------- 1: plumbing and proxy ----------

test("D3 1a: proxy refuses without calling Conduit: a pair no view names, an addon without views, a session key, an unknown key; neutral 200 with the hash header", async () => {
  const { fake, client, api } = await setup();
  // An enabled addon with a dashboard action but no views: in dash_meta, but not in the addon set.
  fake.addons.push({ id: "noviews", title: "No views", version: "1.0.0", description: "Synthetic.", enabled: true, views: [], actions: [{ name: "peek", summary: "Synthetic.", roles: ["dashboard"], args: { type: "object", additionalProperties: false, properties: {} }, result: { type: "object", additionalProperties: false, properties: {} }, run: () => ({}) }] });
  await api("dash_meta", {});
  fake.calls.length = 0;
  const refused: [string, Record<string, unknown>][] = [
    ["task", { addon: "synth", action: "echo", args: { text: "x" } }], // a model action: no view names the pair
    ["task", { addon: "noviews", action: "peek" }], // addon without views
    ["task_help", { addon: "noviews" }], // help for an addon without views
    ["task_help", { addon: "noviews", action: "peek" }],
    ["task_help", { addon: "synth", action: "echo" }], // help for an action no view names
    ["task", { addon: "synth", action: "overview", args: { date: FAKE_LOCAL_DATE }, session: "t-0001" }], // a session key
    ["task_help", { addon: "synth", session: null }],
    ["task", { addon: "synth", action: "overview", extra: 1 }], // any other key
    ["task_help", { addon: "synth", action: "overview", args: {} }], // args is not a task_help key
    ["task", { addon: "nosuch", action: "overview" }],
    ["task", { addon: "synth" }], // no action
    ["task", { addon: "constructor", action: "toString" }],
  ];
  for (const [tool, args] of refused) {
    const r = await api(tool, args);
    assert.equal(r.status, 200, `${tool} ${JSON.stringify(args)}: 200`);
    assert.deepEqual(r.error, { code: "INVALID_REQUEST", message: "unknown or not allowed action" }, `${tool} ${JSON.stringify(args)}: Conduit's neutral answer`);
    assert.equal(r.marked, true, "error marker");
    assert.equal(typeof r.headers[HEADER_CONFIG_HASH], "string", "config-hash header");
  }
  assert.deepEqual(addonCalls(fake), [], "no refused call reached the fake Conduit");
  // Allowed calls pass through unchanged and are not marked.
  const help = await api("task_help", { addon: "synth", action: "overview" });
  assert.equal(help.ok, true);
  assert.equal(help.marked, false);
  assert.equal((await api("task_help", { addon: "n8nexport" })).ok, true);
  const run = await api("task", { addon: "synth", action: "overview", args: { date: FAKE_LOCAL_DATE } });
  assert.deepEqual(run.value, { date: FAKE_LOCAL_DATE, state: "ok", noteCount: 18, files: ["sample-a.txt", "sample-b.txt"] });
  assert.deepEqual(addonCalls(fake).map((c) => c.tool), ["task_help", "task_help", "task"]);
  await client.close();
});

test("D3 1a: before dash_meta is known, task and task_help answer UNAVAILABLE (503) and never reach Conduit", async () => {
  const { fake, client, api } = await setup({ start: false });
  for (const [tool, args] of [["task", { addon: "synth", action: "overview", args: { date: FAKE_LOCAL_DATE } }], ["task_help", { addon: "synth" }]] as const) {
    const r = await api(tool, args);
    assert.equal(r.status, 503);
    assert.equal(r.error?.code, "UNAVAILABLE");
    assert.equal(r.marked, true);
  }
  assert.deepEqual(fake.calls, [], "nothing reached the fake Conduit");
  // A body that is not an object is still 400 with the marker.
  const bad = await handleApi(client, { tool: "task", body: "[1]", retry: false });
  assert.equal(bad?.status, 400);
  assert.equal(bad?.headers[HEADER_ERROR], "1");
  await client.close();
});

test("D3 1b: error marker: the page reads body.error only with the header; an addon result with a top-level error key stays a result", async () => {
  assert.equal(CLIENT_HEADER_ERROR, HEADER_ERROR, "client and server name the same header");
  const result = { error: { code: "X", message: "part of the addon's own answer" }, count: 1 };
  assert.deepEqual(readAnswer(200, true, false, result, "h"), { ok: true, value: result, configHash: "h" });
  assert.deepEqual(readAnswer(200, true, true, { error: { code: "NOT_FOUND", message: "m" } }, null), { ok: false, error: { code: "NOT_FOUND", message: "m" }, configHash: null });
  assert.equal(readAnswer(503, false, true, { error: { code: "UNAVAILABLE", message: "down" } }, null).ok, false);
  assert.equal(readAnswer(500, false, false, null, null).ok ? "ok" : "UNAVAILABLE", "UNAVAILABLE", "an unmarked failure is UNAVAILABLE as before");
  assert.equal(readAnswer(200, true, true, { nope: 1 }, null).ok ? "ok" : "err", "err", "a marked answer without an error shape is an error");

  // Through the proxy: an addon whose result has a top-level `error` key, and an existing tool's error (marked).
  const { fake, client, api } = await setup();
  const odd: FakeAddon = {
    id: "oddkeys",
    title: "Odd keys",
    version: "1.0.0",
    description: "Synthetic.",
    enabled: true,
    actions: [{ name: "show", summary: "Synthetic.", roles: ["dashboard"], args: { type: "object", additionalProperties: false, properties: {} }, result: { type: "object", properties: { error: { type: "object" } } }, run: () => result }],
    views: [{ id: "show_cards", title: "Show", type: "report", action: "show", display: { type: "cards", cards: [{ label: "Count", pointer: "/count", format: "number" }] } }],
  };
  fake.addons.push(odd);
  await api("dash_meta", {});
  const r = await api("task", { addon: "oddkeys", action: "show", args: {} });
  assert.equal(r.ok, true, "a result, not an error");
  assert.equal(r.marked, false);
  assert.deepEqual(r.value, result);
  const unknown = await api("dash_records", { kind: "no-such-kind" });
  assert.equal(unknown.marked, true);
  assert.equal(unknown.error?.code, "UNKNOWN_KIND", "existing tools keep working");
  await client.close();
});

test("D3 1c: fake task: args against the action schema with /args, /args/<name> and /args/(key); neutral message; fixed addon errors; answers fit the result schemas", async () => {
  const { fake, client, api } = await setup();
  await api("dash_meta", {});
  const bad = await api("task", { addon: "n8nexport", action: "check", args: { build: "k18" } });
  assert.equal(bad.error?.code, "INVALID_REQUEST");
  assert.deepEqual(bad.error?.details, [{ path: "/args/build", message: 'must match pattern "^[A-Z][0-9]{3}$"' }]);
  const missing = await api("task", { addon: "n8nexport", action: "check", args: {} });
  assert.deepEqual(missing.error?.details, [{ path: "/args", message: "must have required property 'build'" }]);
  const extra = await api("task", { addon: "n8nexport", action: "check", args: { build: "K018", secretName: 1 } });
  assert.deepEqual(extra.error?.details, [{ path: "/args/(key)", message: "must NOT have additional properties" }], "the extra key is never named");
  assert.doesNotMatch(JSON.stringify(extra.error), /secretName/);
  assert.deepEqual(checkTaskArgs({ build: { deep: 1 } }, ADDON_SCHEMAS.n8nexport.check.args as Record<string, unknown>)[0]?.path, "/args/(key)", "deeper than a top-level property");

  // A view pair that is no longer allowed in Conduit (disabled after dash_meta): Conduit's neutral answer, no details.
  fake.addons[0]!.enabled = false;
  const gone = await api("task", { addon: "synth", action: "overview", args: { date: FAKE_LOCAL_DATE } });
  assert.deepEqual(gone.error, { code: "INVALID_REQUEST", message: ADDON_REFUSED });
  fake.addons[0]!.enabled = true;

  for (const code of ["INVALID_REQUEST", "NOT_FOUND", "INVALID_STATE", "UPSTREAM", "INTERNAL_ERROR"] as const) {
    fake.addonFault = code;
    const r = await api("task", { addon: "n8nexport", action: "check", args: { build: "K018" } });
    assert.deepEqual(r.error, { code, message: ADDON_FAULT_MESSAGES[code] }, `${code}: fixed message, no details`);
  }
  fake.addonFault = null;
  const ok = await api("task", TASK_EXAMPLES.n8nexport.args);
  assert.deepEqual(ok.value, TASK_EXAMPLES.n8nexport.answer);
  const result = ADDON_SCHEMAS.n8nexport.check.result;
  assert.deepEqual(Object.keys(ok.value as object).sort(), [...result.required].sort(), "every required key of the result schema, nothing else");
  const synthResult = ADDON_SCHEMAS.synth.overview.result;
  assert.deepEqual(Object.keys(TASK_EXAMPLES.synth.answer).sort(), [...synthResult.required].sort());
  assert.equal((await api("task", { addon: "n8nexport", action: "check", args: { build: "K999" } })).error?.code, "NOT_FOUND");

  // task_help with and without action, by role: synth's model-only `echo` is not listed for the dashboard.
  const helpAll = await api("task_help", { addon: "synth" });
  assert.deepEqual(helpAll.value, TASK_HELP_ADDON_EXAMPLE);
  const helpOne = await api("task_help", { addon: "n8nexport", action: "check" });
  assert.deepEqual(helpOne.value, TASK_HELP_ACTION_EXAMPLE);
  assert.deepEqual(taskHelpShapeProblems(helpAll.value, false), []);
  assert.deepEqual(taskHelpShapeProblems(helpOne.value, true), []);
  await client.close();

  // No enabled addon with a dashboard action: Conduit offers no task tool (the SDK's unknown-tool answer).
  const none = fakeConduit({ addons: false });
  const s = await none.factory();
  await assert.rejects(s.callTool("task", { addon: "synth", action: "overview" }), /unknown tool/);
});

test("D3 1d: apiExamples: dash_meta has addons []; the addons example and the fake's dash_meta pass the shape check; the contract test checks task_help", async () => {
  assert.deepEqual(DASH_META_EXAMPLE.addons, [], "the API's own example has addons: []");
  assert.deepEqual(addonsShapeProblems(DASH_META_ADDONS_EXAMPLE), []);
  assert.deepEqual(addonsShapeProblems([{ id: "x", title: "t", version: "1", views: [{ id: "v", title: "t", type: "form", action: "a", display: { type: "chart" } }] }]), ['dash_meta/addons/0/views/0/type: not "report"', "dash_meta/addons/0/views/0/display: not cards, table or list"], "the check finds problems");
  const { client, api } = await setup();
  const meta = (await api("dash_meta", {})).value as { addons: unknown[] };
  assert.deepEqual(addonsShapeProblems(meta.addons), []);
  assert.deepEqual(meta.addons, DASH_META_ADDONS_EXAMPLE, "the fake lists both example addons");
  const out: string[] = [];
  shapeProblems(DASH_META_EXAMPLE, meta, "dash_meta", out);
  assert.deepEqual(out, [], "the fake's dash_meta still fits the example");
  await client.close();
  const c = read("../../src/test/contract/contract.test.ts");
  assert.match(c, /addonsShapeProblems\(meta\.addons\)/);
  assert.match(c, /call\("task_help", \{ addon: a\.id \}\)/);
  assert.doesNotMatch(c, /call\("task"/, "the contract test never runs an action");
  assert.match(read("../../src/test/apiExamples.ts"), /no example answer of `task` or `task_help`/, "the comment says the examples are built here");
});

// ---------- 2: sidebar and route ----------

test("D3 2: route #/addon/<id>/<view> with values; bad ids are not found; the addon set leaves out views: []; an unknown view finds nothing", () => {
  assert.deepEqual(parseHash("#/addon/synth/overview_cards"), { view: "addon", addon: "synth", viewId: "overview_cards", values: [] });
  assert.deepEqual(parseHash("#/addon/n8nexport/check_report?build=K018&build=K019&x=1&__proto__=1&bad%ZZ=2"), { view: "addon", addon: "n8nexport", viewId: "check_report", values: [["build", "K018"], ["x", "1"]] }, "first value per name, names by pattern");
  for (const h of ["#/addon", "#/addon/synth", "#/addon/Synth/v1", "#/addon/synth/Overview", "#/addon/synth/overview_cards/extra", "#/addon/s/overview_cards", "#/addon/synth/x"]) assert.equal(parseHash(h).view, "notfound", h);
  const long = parseHash(`#/addon/synth/overview_cards?date=${"9".repeat(501)}`);
  assert.deepEqual(long.view === "addon" ? long.values : null, [], "a value over 500 characters is dropped");
  const r = parseHash("#/addon/n8nexport/check_report?build=K%2F18");
  assert.equal(formatHash(r), "#/addon/n8nexport/check_report?build=K%2F18");
  assert.equal(addonHash("synth", "overview_cards", [["date", "2026-12-08"], ["empty", ""]]), "#/addon/synth/overview_cards?date=2026-12-08");

  const meta = metaWith([...VIEWS, { id: "noviews", title: "No views", version: "1.0.0", views: [] }]);
  assert.deepEqual(addonSet(meta).map((a) => a.id), ["synth", "n8nexport"], "an addon with views: [] is not shown");
  assert.deepEqual(addonSet(metaWith([])), []);
  assert.deepEqual(addonSet({ addons: undefined }), [], "an older Conduit");
  assert.equal(findView(meta, "synth", "overview_files")?.view.title, "Sample files");
  assert.equal(findView(meta, "synth", "check_report"), null, "a view of another addon");
  assert.equal(findView(meta, "noviews", "x"), null);
  assert.equal(findView(meta, "constructor", "toString"), null);

  // Sidebar: the group comes after the existing entries, only when the set is not empty; per addon its title, About, its views.
  const app = read("../../src/client/app.ts");
  assert.match(app, /meta\.kinds\.map[\s\S]*drawAddons\(key\);\s*drawFind\(\);/, "after Records");
  assert.match(app, /const set = addonSet\(meta\);\s*if \(set\.length === 0\) return;/);
  assert.match(app, /"nav-addon-title", id: titleId \}, a\.title\), about\][\s\S]*a\.views\.map\(\(v\) => navItem\(v\.title, "layers", addonHash\(a\.id, v\.id\)/, "title, About, then the views");
  assert.match(app, /case "addon":\s*return `addon:\$\{r\.addon\}\/\$\{r\.viewId\}`;/);
  const view = read("../../src/client/viewAddon.ts");
  assert.match(view, /if \(found === null\) \{[^}]*ctx\.header\("Addons", "View not found"\);[\s\S]*?return;\s*\}/, "not found returns before any call");
  assert.ok(view.indexOf('ctx.header("Addons", "View not found")') < view.indexOf("prepareView(ctx.meta"), "the not-found check is before the first call");
});

// ---------- 3: controls ----------

function specs(view: AddonView, args: unknown): ControlSpec[] {
  const m = controlsModel(view, args);
  assert.ok(m.ok, m.ok ? "" : m.message);
  return m.controls;
}

const NUMBER_VIEW: AddonView = {
  id: "num_view",
  title: "Numbers",
  type: "report",
  action: "count",
  controls: [
    { type: "number", name: "limit", label: "Limit", min: 0, max: 1000 },
    { type: "number", name: "ratio", label: "Ratio", min: 0, max: 1 },
    { type: "select", name: "status", label: "Status", options: ["open", "done", "gone"] },
    { type: "date", name: "since", label: "Since" },
  ],
  display: { type: "cards", cards: [{ label: "N", pointer: "/n", format: "number" }] },
};
const NUMBER_ARGS = {
  type: "object",
  additionalProperties: false,
  required: ["limit"],
  properties: { limit: { type: "integer", minimum: 1, maximum: 100 }, ratio: { type: "number" }, status: { type: "string", enum: ["open", "done"] }, since: { type: "string", format: "date" } },
};

test("D3 3a: controls from task_help: required, integer vs number, min/max narrowed both ways, enum narrows options, maxLength and pattern; a mismatch is a view error", () => {
  const [limit, ratio, status, since] = specs(NUMBER_VIEW, NUMBER_ARGS);
  assert.deepEqual(limit, { kind: "number", name: "limit", label: "Limit", required: true, integer: true, min: 1, max: 100 }, "the schema narrows the view's 0..1000");
  assert.deepEqual(ratio, { kind: "number", name: "ratio", label: "Ratio", required: false, integer: false, min: 0, max: 1 }, "the view narrows an open schema");
  assert.deepEqual(status, { kind: "select", name: "status", label: "Status", required: false, options: ["open", "done"] }, "options only inside the enum");
  assert.deepEqual(since, { kind: "date", name: "since", label: "Since", required: false });
  const [build] = specs(CHECK, ADDON_SCHEMAS.n8nexport.check.args);
  assert.equal(build?.kind, "text");
  if (build?.kind === "text") {
    assert.equal(build.maxLength, 40);
    assert.equal(build.pattern?.source, "^[A-Z][0-9]{3}$");
    assert.equal(build.required, true);
  }
  assert.deepEqual(controlsModel(CHECK, { type: "object", properties: {} }), { ok: false, message: "The view does not match the arguments of its action." });
  assert.equal(controlsModel(CHECK, { type: "object", properties: { build: { type: "integer" } } }).ok, false, "another type");
  assert.equal(controlsModel(CHECK, null).ok, false);

  // Values: integer, range, decimals, options, dates, text rules.
  assert.deepEqual(checkValue(limit!, "5"), { ok: true, value: 5 });
  assert.equal(checkValue(limit!, "5.5").ok, false);
  assert.equal(checkValue(limit!, "0").ok, false);
  assert.equal(checkValue(limit!, "1e3").ok, false);
  assert.deepEqual(checkValue(ratio!, "0.25"), { ok: true, value: 0.25 });
  assert.equal(checkValue(status!, "gone").ok, false);
  assert.equal(checkValue(since!, "2026-02-30").ok, false);
  assert.equal(checkValue(build!, "K018").ok, true);
  assert.equal(checkValue(build!, "k018").ok, false);
});

test("D3 3b: args only from the controls: an empty optional control is left out, an empty required one blocks Run; names like constructor are plain keys", () => {
  const controls = specs(NUMBER_VIEW, NUMBER_ARGS);
  const blocked = buildArgs(controls, new Map([["limit", ""], ["ratio", "0.5"]]));
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.deepEqual([...blocked.errors], [["limit", "Required."]]);
  const built = buildArgs(controls, new Map([["limit", " 7 "], ["ratio", ""], ["status", ""], ["since", "2026-12-01"], ["other", "x"]]));
  assert.deepEqual(built, { ok: true, args: { limit: 7, since: "2026-12-01" }, hashValues: [["limit", "7"], ["since", "2026-12-01"]] });
  const tricky: ControlSpec[] = [{ kind: "text", name: "constructor", label: "C", required: false, maxLength: 10, pattern: null }];
  const t = buildArgs(tricky, new Map([["constructor", "x"]]));
  assert.ok(t.ok);
  if (t.ok) {
    assert.equal(Object.getPrototypeOf(t.args), Object.prototype);
    assert.ok(Object.hasOwn(t.args, "constructor"));
    assert.equal(JSON.stringify(t.args), '{"constructor":"x"}');
  }
  // The optional select gets an empty first option; a required one does not (static: the empty option is added only when not required).
  assert.match(read("../../src/client/viewAddon.ts"), /\.\.\.\(c\.required \? \[\] : \[\{ value: "", label: "—" \}\]\)/);
});

test("D3 3c: hash: opening a route with values sends no task (only task_help); unknown names and values outside the rules are dropped; Run writes the hash", async () => {
  const { fake, client, call, api } = await setup();
  const meta = (await api("dash_meta", {})).value as Meta;
  fake.calls.length = 0;
  const route = parseHash("#/addon/n8nexport/check_report?build=K018&other=1");
  assert.equal(route.view, "addon");
  if (route.view !== "addon") return;
  const p = await prepareView(meta, route, call);
  assert.equal(p.kind, "ready");
  assert.deepEqual(fake.calls.map((c) => c.tool), ["task_help"], "only task_help, no task");
  assert.deepEqual(fake.calls[0]?.args, { addon: "n8nexport", action: "check" });
  if (p.kind === "ready") assert.deepEqual([...p.values], [["build", "K018"]], "the unknown name is dropped");

  for (const [hash, expected] of [
    ["#/addon/n8nexport/check_report?build=k18", ""], // outside the pattern
    [`#/addon/n8nexport/check_report?build=${"K".repeat(41)}`, ""], // over maxLength
    ["#/addon/synth/overview_cards?date=2026-13-01", FAKE_LOCAL_DATE], // not a date: today
    ["#/addon/synth/overview_cards?date=2026-11-30", "2026-11-30"],
  ] as const) {
    const r = parseHash(hash);
    if (r.view !== "addon") assert.fail(hash);
    const q = await prepareView(meta, r, call);
    assert.equal(q.kind === "ready" ? q.values.values().next().value : "x", expected, hash);
  }
  assert.ok(fake.calls.every((c) => c.tool === "task_help"), "still no task");
  // A select value not in the options is dropped; a number outside the range too.
  const controls = specs(NUMBER_VIEW, NUMBER_ARGS);
  assert.deepEqual([...initialValues(controls, [["status", "gone"], ["limit", "500"], ["since", "x"], ["ratio", "0.5"]], FAKE_LOCAL_DATE)], [["limit", ""], ["ratio", "0.5"], ["status", ""], ["since", FAKE_LOCAL_DATE]]);
  // A route outside the addon set is not found and makes no call.
  fake.calls.length = 0;
  assert.deepEqual(await prepareView(meta, { addon: "synth", viewId: "nope", values: [["date", FAKE_LOCAL_DATE]] }, call), { kind: "not-found" });
  assert.deepEqual(fake.calls, []);
  // Run builds args from the controls and gives the hash values; the page writes them with replace (no new history entry).
  if (p.kind === "ready") {
    const out = await runView("n8nexport", p.view, p.controls, p.values, call);
    assert.equal(out.kind, "result");
    if (out.kind === "result") assert.deepEqual(out.hashValues, [["build", "K018"]]);
    assert.deepEqual(fake.calls.at(-1), { tool: "task", args: { addon: "n8nexport", action: "check", args: { build: "K018" } } });
  }
  const view = read("../../src/client/viewAddon.ts");
  assert.match(view, /ctx\.replace\(addonHash\(addon\.id, view\.id, out\.hashValues\)\)/);
  assert.doesNotMatch(view, /localStorage|ctx\.go\(addonHash/, "nothing in storage; Run does not push history");
  assert.match(view, /form\.addEventListener\("submit"[\s\S]*void runOnce\(\);/, "task is sent from Run only");
  assert.equal((view.match(/runView\(/g) ?? []).length, 1, "one place sends task");
  await client.close();
});

test("D3 3d: task errors: (a) not available; (b) /args/<name> on its control (Map; constructor is safe), other paths one form message without the path; (c) the server's message", () => {
  const names = new Set(["build", "constructor"]);
  assert.deepEqual(taskError({ code: "INVALID_REQUEST", message: "unknown or not allowed action" }, names), { kind: "not-available" });
  assert.equal(taskError({ code: "INVALID_REQUEST", message: "unknown or not allowed action", details: [] }, names).kind, "form", "with details it is not case (a)");
  const b = taskError(
    {
      code: "INVALID_REQUEST",
      message: "the arguments do not match the action schema",
      details: [
        { path: "/args/build", message: "must match pattern" },
        { path: "/args/build", message: "must NOT have more than 40 characters" },
        { path: "/args/constructor", message: "must be string" },
        { path: "/args/toString", message: "must be string" },
        { path: "/args", message: "must have required property 'x'" },
        { path: "/args/(key)", message: "must NOT have additional properties" },
        { path: "/args/build/0", message: "deep" },
        { path: "/data/x", message: "other" },
      ],
    },
    names,
  );
  assert.equal(b.kind, "form");
  if (b.kind === "form") {
    assert.ok(b.fields instanceof Map);
    assert.deepEqual([...b.fields], [["build", "must match pattern; must NOT have more than 40 characters"], ["constructor", "must be string"]]);
    assert.equal(b.form, "The arguments were refused: must be string; must have required property 'x'; must NOT have additional properties; deep; other.");
    assert.doesNotMatch(b.form ?? "", /\/args|\/data/, "no path in the form message");
  }
  assert.deepEqual(taskError({ code: "INVALID_REQUEST", message: "the build is not in the expected form" }, names), { kind: "form", fields: new Map(), form: "the build is not in the expected form" });
});

test("addons: an import (writes) says whether the data was written, may have been written, or was refused and why; a report keeps the fixed text", () => {
  const none = new Set<string>();
  const fixed = { kind: "state", title: "The action failed", text: INTERNAL_TEXT };
  const built = "the write is done; the answer could not be built";
  const check = (m: string) => `Conduit answered: ${m}. Check the records before you import again.`;
  const cases: [{ code: string; message: string; details?: unknown }, string, string][] = [
    [{ code: "COMMIT_PENDING", message: "the commit waits" }, "The write is not finished", "Conduit answered: the commit waits. Restart Conduit, then check the records before you import again."],
    [{ code: "INTERNAL_ERROR", message: "a private path" }, "The action failed", "The data may have been written. Check the records before you import again."],
    [{ code: "INTERNAL_ERROR", message: built }, "The data was written", check(built)],
    [{ code: "IO_ERROR", message: "the disk is full" }, "The write did not finish", check("the disk is full")],
    ...["INVALID", "SECRET", "DEGRADED", "BLOCKED", "HASH_CONFLICT", "LINK", "FORBIDDEN_FIELD", "KEY_MISMATCH"].map(
      (code): [{ code: string; message: string }, string, string] => [{ code, message: "no" }, "Conduit refused the write", `${code}: no`],
    ),
    [
      { code: "INVALID", message: "4 problems", details: ["a", "b", "c", "d"].map((p) => ({ path: `/${p}`, message: `bad ${p}` })) },
      "Conduit refused the write",
      "INVALID: 4 problems (/a: bad a; /b: bad b; /c: bad c)",
    ],
    [{ code: "LINK", message: "1 broken link", details: { issues: [{ path: "/post", message: "no such record" }] } }, "Conduit refused the write", "LINK: 1 broken link (/post: no such record)"],
  ];
  for (const [error, title, text] of cases) {
    assert.deepEqual(taskError(error, none, true), { kind: "state", title, text }, error.code);
    assert.deepEqual(taskError(error, none), fixed, `${error.code}, a report`);
  }
  // A secret: where and which pattern, never the value, also when Conduit's details would carry it.
  const secret = taskError({ code: "SECRET", message: "a value looks like a secret", details: { path: "/data/note", patternId: "fake-pattern", value: "planted-secret-value", message: "planted-secret-value" } }, none, true);
  assert.deepEqual(secret, { kind: "state", title: "Conduit refused the write", text: "SECRET: a value looks like a secret (/data/note, pattern fake-pattern)" });
  const secretList = taskError({ code: "SECRET", message: "no", details: [{ path: "/data/note", message: "planted-secret-value" }] }, none, true);
  assert.ok(!JSON.stringify(secretList).includes("planted-secret-value"));
  // A code the page does not know keeps the fixed text for an import too.
  assert.deepEqual(taskError({ code: "SOMETHING_NEW", message: "a private path" }, none, true), fixed);
  // A browser that is not paired is no failure of the action.
  for (const writes of [false, true]) {
    assert.deepEqual(taskError({ code: UNPAIRED, message: UNPAIRED_MESSAGE }, none, writes), { kind: "state", title: "This browser is not paired", text: UNPAIRED_MESSAGE });
  }
});

test("addons: runView marks a run with a file as a write", async () => {
  const view = { action: "import", display: { type: "json", pointer: "" } } as unknown as Parameters<typeof runView>[1];
  const call: Parameters<typeof runView>[4] = async () => ({ ok: false, error: { code: "IO_ERROR", message: "the disk is full" }, configHash: null });
  const file = { name: "a.csv", size: 1, arrayBuffer: async () => new ArrayBuffer(1) };
  const imported = await runView("synthetic", view, [], new Map(), call, { rules: { argument: "file", maxBytes: 10 }, file } as unknown as Parameters<typeof runView>[5]);
  assert.equal(imported.kind === "error" && imported.error.kind === "state" ? imported.error.title : null, "The write did not finish");
  const report = await runView("synthetic", view, [], new Map(), call);
  assert.equal(report.kind === "error" && report.error.kind === "state" ? report.error.title : null, "The action failed");
});

// ---------- 4: display ----------

test("D3 4a: pointer: root, ~0, ~1, ~01, a bad ~ sequence, no leading /, the three refused segments, length on an array, an inherited property", () => {
  const doc = { a: { "b/c": 1, "d~e": 2, "~1": 3 }, list: ["x", "y"], n: 0 };
  assert.deepEqual(parsePointer(""), []);
  assert.deepEqual(resolvePointer(doc, ""), { found: true, value: doc }, "the root");
  assert.deepEqual(resolvePointer(doc, "/a/b~1c"), { found: true, value: 1 }, "~1 is /");
  assert.deepEqual(resolvePointer(doc, "/a/d~0e"), { found: true, value: 2 }, "~0 is ~");
  assert.deepEqual(parsePointer("/~01"), ["~1"], "~01 decodes to ~1, not /");
  assert.deepEqual(resolvePointer(doc, "/a/~01"), { found: true, value: 3 });
  for (const bad of ["/a/~2", "/a/~", "a", "list/0", "/__proto__", "/a/constructor", "/prototype", "/a/~1~2"]) assert.deepEqual(resolvePointer(doc, bad), { found: false }, bad);
  assert.equal(parsePointer("/__proto__"), null);
  assert.deepEqual(resolvePointer(doc, "/list/1"), { found: true, value: "y" });
  for (const p of ["/list/length", "/list/2", "/list/01", "/list/-1", "/list/1.0"]) assert.deepEqual(resolvePointer(doc, p), { found: false }, p);
  assert.deepEqual(resolvePointer(doc, "/a/toString"), { found: false }, "an inherited property");
  assert.deepEqual(resolvePointer(doc, "/a/hasOwnProperty"), { found: false });
  assert.deepEqual(resolvePointer(doc, "/n/x"), { found: false }, "through a number");
  assert.deepEqual(resolvePointer(Object.create({ inherited: 1 }) as object, "/inherited"), { found: false });
  assert.deepEqual(resolvePointer(new Map([["k", 1]]), "/k"), { found: false }, "not a plain object");
});

test("D3 4b: formats with the type check of views.ts: a mismatch per format is invalid, missing is empty; never 0 or JSON", () => {
  const f = (v: unknown, fmt: Parameters<typeof formatCell>[1]) => formatCell({ found: true, value: v }, fmt);
  assert.deepEqual(f("abc", "text"), { kind: "value", text: "abc" });
  assert.deepEqual(f(12.5, "text"), { kind: "value", text: "12.5" });
  assert.deepEqual(f(false, "text"), { kind: "value", text: "false" });
  for (const v of [{ a: 1 }, [1], null]) assert.deepEqual(f(v, "text"), { kind: "invalid" }, `text ${JSON.stringify(v)}`);
  assert.deepEqual(f(1234567, "number"), { kind: "value", text: "1,234,567" });
  for (const v of ["12", true, null, Infinity, Number.NaN]) assert.deepEqual(f(v, "number"), { kind: "invalid" }, `number ${String(v)}`);
  assert.deepEqual(f(5_400_000, "h:mm"), { kind: "value", text: "1:30" });
  assert.deepEqual(f(0, "h:mm"), { kind: "value", text: "0:00" });
  for (const v of [-1, "1:30", null]) assert.deepEqual(f(v, "h:mm"), { kind: "invalid" }, `h:mm ${String(v)}: not 0:00`);
  assert.deepEqual(f("2026-12-08", "date"), { kind: "value", text: "08.12.2026" });
  for (const v of ["2026-02-30", "08.12.2026", 20261208, "2026-12-08T10:00:00Z"]) assert.deepEqual(f(v, "date"), { kind: "invalid" }, `date ${String(v)}`);
  assert.deepEqual(formatCell({ found: false }, "number"), { kind: "missing" });
  assert.deepEqual(formatCell({ found: true, value: "x" }), { kind: "value", text: "x" }, "no format is text");
  assert.equal(cellText({ kind: "missing" }), "no value");
});

test("D3 4c: cards, table (synthetic keys, row count source) and list; a missing pointer is No data, an empty array No items, a non-array invalid", () => {
  const cards = displayModel(OVERVIEW.display, { date: "2026-12-08", noteCount: "18" });
  assert.deepEqual(cards, { type: "cards", cards: [{ label: "Date", cell: { kind: "value", text: "08.12.2026" } }, { label: "Notes", cell: { kind: "invalid" } }] });
  const table = displayModel(CHECK.display, { findings: [{ rule: "timezone", file: "a.json", path: "/x", message: "m" }, { rule: { x: 1 }, file: "b.json" }, "not an object"] });
  assert.equal(table.type === "table" && table.state, "rows");
  if (table.type === "table" && table.state === "rows") {
    assert.deepEqual(table.columns.map((c) => c.key), ["c0", "c1", "c2", "c3"], "synthetic keys");
    assert.equal(table.rows.length, 3);
    assert.deepEqual([...table.rows[1]!.values()], [{ kind: "invalid" }, { kind: "value", text: "b.json" }, { kind: "missing" }, { kind: "missing" }]);
    assert.deepEqual([...table.rows[2]!.values()].map((c) => c.kind), ["missing", "missing", "missing", "missing"]);
  }
  assert.deepEqual(displayModel(CHECK.display, {}), { type: "table", state: "no-data" });
  assert.deepEqual(displayModel(CHECK.display, { findings: [] }), { type: "table", state: "empty" });
  assert.deepEqual(displayModel(CHECK.display, { findings: { length: 2 } }), { type: "table", state: "invalid" });
  const listView: ViewDisplay = { type: "list", pointer: "/files" };
  assert.deepEqual(displayModel(listView, { files: ["a", 2, { x: 1 }] }), { type: "list", state: "items", items: [{ kind: "value", text: "a" }, { kind: "invalid" }, { kind: "invalid" }] });
  assert.deepEqual(displayModel(listView, { other: [] }), { type: "list", state: "no-data" });
  assert.deepEqual(displayModel(listView, { files: [] }), { type: "list", state: "empty" });
});

/** A minimal DOM stand-in for the renderer test: elements, attributes, listeners and text nodes; no parsing of any kind. */
interface FakeText {
  kind: "text";
  data: string;
}
interface FakeElement extends ElementLike {
  kind: "element";
  tag: string;
  attrs: Map<string, string>;
  children: (FakeElement | FakeText)[];
  style: { setProperty(): void };
}

function fakeDoc(): DocLike {
  const make = (tag: string): FakeElement => {
    const node: FakeElement = {
      kind: "element",
      tag,
      attrs: new Map(),
      children: [],
      style: { setProperty: () => undefined },
      setAttribute(name, value) {
        node.attrs.set(name, value);
      },
      appendChild(child: never) {
        node.children.push(child as FakeElement | FakeText);
        return child;
      },
      addEventListener() {},
    };
    return node;
  };
  return { createElement: make, createElementNS: (_ns, tag) => make(tag), createTextNode: (data): FakeText => ({ kind: "text", data }) };
}

function walk(n: FakeElement | FakeText, visit: (n: FakeElement | FakeText) => void): void {
  visit(n);
  if (n.kind === "element") for (const c of n.children) walk(c, visit);
}

test("D3 4d: renderer through makeEl with a fake document: no answer value in an attribute, a href or HTML; <script>, quotes and long strings stay text", async () => {
  (globalThis as { document?: unknown }).document = fakeDoc();
  const { displayNodes } = await import("../client/addonDisplay.js");
  const evil = ["<script>alert(1)</script>", `" onmouseover="alert(1)`, `'><img src=x onerror=alert(1)>`, "javascript:alert(1)", "x".repeat(20_000)];
  const tableView: ViewDisplay = { type: "table", pointer: "/rows", columns: [{ label: "A", pointer: "/a" }, { label: "B", pointer: "/b", format: "number" }, { label: "C", pointer: "/c" }] };
  const answer = { rows: evil.map((s, i) => ({ a: s, b: i, c: { html: s } })), list: evil, card: evil[0], date: evil[1] };
  const models = [
    displayModel(tableView, answer),
    displayModel({ type: "list", pointer: "/list" }, answer),
    displayModel({ type: "cards", cards: [{ label: "Card", pointer: "/card", format: "text" }, { label: "Date", pointer: "/date", format: "date" }] }, answer),
  ];
  const texts: string[] = [];
  for (const m of models) {
    const root = displayNodes(m, "Caption") as unknown as FakeElement;
    walk(root, (n) => {
      if (n.kind === "text") {
        texts.push(n.data);
        return;
      }
      assert.ok(!["script", "style", "iframe", "a"].includes(n.tag), `no ${n.tag} element`);
      for (const [name, value] of n.attrs) {
        assert.notEqual(name, "href", "no link");
        assert.notEqual(name, "title", "no title attribute (addon tables use noCellTitle)");
        assert.ok(!name.startsWith("on"), `no ${name} attribute`);
        for (const s of evil) assert.ok(!value.includes(s.slice(0, 40)), `attribute ${name} holds no value of the answer`);
      }
    });
  }
  for (const s of evil) assert.ok(texts.includes(s), `${s.slice(0, 30)} reaches the DOM as one text node`);
  assert.ok(!texts.some((t) => t.includes('"html"')), "an object value is never JSON text");
  assert.ok(texts.includes("invalid"), "the object cell and the bad date are marked invalid");
  assert.ok(texts.includes("5 rows"));
  // table() keeps its titles for other tables: the option is opt-in.
  const ui = read("../../src/client/ui.ts");
  assert.match(ui, /title: o\.noCellTitle === true \? undefined : row\[c\.key\]/);
  assert.match(read("../../src/client/addonDisplay.ts"), /noCellTitle: true/);
  assert.doesNotMatch(read("../../src/client/addonDisplay.ts") + read("../../src/client/viewAddon.ts"), /JSON\.stringify|href:/, "no raw JSON, no link from a value");
});

// ---------- 5: answer states ----------

test("D3 5: states: UPSTREAM, NOT_FOUND, INVALID_STATE with the server's message; INTERNAL_ERROR fixed; a timeout is local and leaves the connection; no redraw on recovery", async () => {
  const { fake, client, call, api } = await setup();
  const meta = (await api("dash_meta", {})).value as Meta;
  const p = await prepareView(meta, { addon: "n8nexport", viewId: "check_report", values: [["build", "K018"]] }, call);
  assert.equal(p.kind, "ready");
  if (p.kind !== "ready") return;
  for (const code of ["UPSTREAM", "NOT_FOUND", "INVALID_STATE"] as const) {
    fake.addonFault = code;
    const out = await runView("n8nexport", p.view, p.controls, p.values, call);
    assert.equal(out.kind, "error");
    if (out.kind === "error") assert.deepEqual(out.error.kind === "state" ? out.error.text : null, ADDON_FAULT_MESSAGES[code], `${code}: the server's message as text`);
  }
  fake.addonFault = "INTERNAL_ERROR";
  const internal = await runView("n8nexport", p.view, p.controls, p.values, call);
  assert.equal(internal.kind === "error" && internal.error.kind === "state" ? internal.error.text : null, INTERNAL_TEXT, "a fixed message");
  fake.addonFault = null;
  // Case (a) after the addon was disabled in Conduit (the process meta is stale until it reconnects).
  fake.addons[1]!.enabled = false;
  const gone = await runView("n8nexport", p.view, p.controls, p.values, call);
  assert.equal(gone.kind === "error" ? gone.error.kind : null, "not-available");
  await client.close();

  assert.deepEqual(taskError({ code: LOCAL_TIMEOUT, message: TIMEOUT_MESSAGE }, new Set()), { kind: "timeout" });
  assert.equal(TIMEOUT_MESSAGE, "No answer within 10 s; the action may still be running");
  // The connection state: a timeout neither shows the banner nor clears one; only a real failure does.
  const conn = new Connection();
  assert.equal(conn.note({ ok: false, error: { code: LOCAL_TIMEOUT, message: TIMEOUT_MESSAGE }, configHash: null }), false);
  assert.equal(conn.unavailable, null);
  assert.equal(conn.pollWanted, false);
  conn.note({ ok: false, error: { code: "UNAVAILABLE", message: "Conduit is not reachable" }, configHash: null });
  conn.note({ ok: false, error: { code: LOCAL_TIMEOUT, message: TIMEOUT_MESSAGE }, configHash: null });
  assert.deepEqual(conn.unavailable, { message: "Conduit is not reachable" }, "a timeout is no proof the connection is back");
  assert.deepEqual(conn.recovered(false, "addon"), { redraw: false, toast: true }, "an addon view keeps its values and its last result");
  // The page asks for the local timeout on every addon call.
  const api2 = read("../../src/client/api.ts");
  assert.match(api2, /controller\.signal\.aborted && opts\.localTimeout === true\) return \{ ok: false, error: \{ code: LOCAL_TIMEOUT/);
  assert.match(read("../../src/client/viewAddon.ts"), /ctx\.call<unknown>\(tool, args, \{ localTimeout: true \}\)/);
  assert.match(read("../../src/client/app.ts"), /callTool<T>\(tool, args, \{ localTimeout: opts\.localTimeout === true \}\)/);
});

// ---------- 6: About ----------

test("D3 6: About: task_help({ addon }) as Conduit answers it by role (no filter, nothing added); loading and error states in the panel", async () => {
  const { client, api } = await setup();
  await api("dash_meta", {});
  const synth = await api("task_help", { addon: "synth" });
  const h = helpAddon(synth.value);
  assert.deepEqual(h?.actions.map((a) => a.name), ["overview"], "synth's model-only echo is not listed (Conduit answers by role)");
  const n8n = helpAddon((await api("task_help", { addon: "n8nexport" })).value);
  assert.deepEqual(n8n?.actions, [{ name: "check", summary: "Checks the n8n export files of one build (timezone, placeholders); findings only, no values." }]);
  await client.close();
  assert.equal(helpAddon({ title: "t", description: "d", actions: [{ name: 1 }] }), null, "an answer out of shape is an error state");
  assert.equal(helpAddon(null), null);
  const view = read("../../src/client/viewAddon.ts");
  const fn = view.slice(view.indexOf("export async function openAddonHelp"));
  assert.match(fn, /ctx\.panel\.open\(\{ title: addon\.title, sub, body: el\("div", \{ class: "stack", "aria-hidden": "true" \}, \[el\("span", \{ class: "skeleton/, "loading first");
  assert.match(fn, /call<unknown>\("task_help", \{ addon: addon\.id \}/);
  assert.match(fn, /h\.actions\.map\(\(a\) =>/, "every listed action, as listed");
  assert.doesNotMatch(fn, /\.filter\(|roles/, "no filter by role in the dashboard");
  assert.match(fn, /The description could not be read/, "an error state");
  assert.match(read("../../src/client/app.ts"), /about\.addEventListener\("click", \(\) => void openAddonHelp\(ctx, a, about\)\)/);
  assert.equal(stubSessions().control.answers.task, undefined, "the old stub is unchanged");
});

// ---------- 7: states and quality ----------

test("D3 7: the addon CSS uses only existing tokens, no colours, no new motion; reduced motion holds; the sheet shows every state; keyboard order", () => {
  const css = read("../../public/app.css");
  const addonCss = css.slice(css.indexOf("/* Addons"), css.indexOf("@media (max-width: 1100px)"));
  assert.ok(addonCss.length > 200);
  assert.doesNotMatch(addonCss, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, "colours only from the theme tokens");
  assert.doesNotMatch(addonCss, /--[a-z-]+\s*:/, "no new custom property");
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1] as string));
  for (const m of addonCss.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(defined.has(m[1] as string), `token ${m[1]} exists`);
  assert.doesNotMatch(addonCss, /transition|animation|(?<!text-)transform/, "no motion of its own (components keep theirs)");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?transform: none !important[\s\S]*?transition-property: opacity !important/, "reduced motion still drops every transform");
  // The component sheet shows the addon states in both themes.
  const sheet = read("../../src/client/components.ts");
  for (const s of ["No data", "No items", "This view is not available", "No answer within 10 s", "The action failed", 'runBtn("loading")', 'group("is-focus", true)', "displaySkeleton(\"cards\")", "Actions on the dashboard"]) assert.ok(sheet.includes(s), `sheet: ${s}`);
  // Sheet mode shows shell components only; the addon sections follow the navigation one.
  assert.match(sheet, /navSection\(\),\s*addonsSection\(theme\),/);
  // Keyboard order: sidebar (title, About, views), then the form (controls, Run), then the result.
  const view = read("../../src/client/viewAddon.ts");
  assert.ok(view.indexOf("content.appendChild(formCard)") < view.indexOf("content.appendChild(result)"));
  assert.match(view, /el\("div", \{ class: "form-fields addon-fields" \}, fieldNodes\)[\s\S]*formNote,\s*el\("div", \{ class: "form-actions" \}, \[run,/);
});

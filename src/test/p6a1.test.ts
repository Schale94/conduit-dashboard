/**
 * The shell API and the plugin contract. Server in process (fake Conduit or MCP
 * stub), and the pure client logic. No DOM library. The mechanism is tested against the shell's synthetic test plugin (server
 * side the probe, `src/test/probe/server.ts`; browser side `src/test/shellPlugin.ts`).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HEADER_PLUGINS } from "../api.js";
import { formatHash, parseHash } from "../client/hash.js";
import { pluginVisible, registrationProblem } from "../client/pluginBoot.js";
import { recordsQuery } from "../client/records.js";
import { SHELL_API_VERSION, supportsShellApi } from "../client/shellApi.js";
import { Connection } from "../client/connection.js";
import type { PresetTemplate, Registration, ViewContext } from "../client/pluginTypes.js";
import { answerEffect, type PluginView } from "../client/pluginState.js";
import type { Meta } from "../client/types.js";
import type { DashboardPlugin } from "../dashboardPlugins.js";
import { runDashboard } from "../run.js";
import { BARE_ADDON, BARE_KIND, fakeConduit, type BareCore } from "./fakeConduit.js";
import { PROBE_TOOL, probePlugin } from "./probe/server.js";
import syntheticClient, { isSyntheticMeta, itemKey, register as registerSynthetic, withSynthetic, type SyntheticField } from "./shellPlugin.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_ENV, request, spyFiles, stubSessions, type RawResponse } from "./stub.js";

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

// ---------- Step 2: the redraw order ----------

/** A registration whose `active(meta)` is true while the meta carries `marker`; it records every meta it was asked about. */
function markerPlugin(marker: string, asked: unknown[] = []): Registration {
  return { active: (m: object) => (asked.push(m), Object.hasOwn(m, marker)), screens: [] } as unknown as Registration;
}

const metaWith = (...markers: string[]): Meta => Object.fromEntries([["configHash", "h"], ...markers.map((m) => [m, true])]) as unknown as Meta;
const view = (active: string[], visible: string[]): PluginView => ({ active: new Set(active), visible: new Set(visible) });

test("P6-A1 2 visibility is judged with the meta of the same answer, never an earlier one", () => {
  const asked: unknown[] = [];
  const installed = new Map([["a", markerPlugin("aField", asked)]]);
  const fresh = metaWith("aField");
  // The plugin was not visible (its fields were missing); the answer brings both the meta with its fields and its id in the header.
  const e = answerEffect(installed, view([], []), fresh, "a", "a");
  assert.deepEqual([...e.active], ["a"]);
  assert.deepEqual([...e.visible], ["a"]);
  assert.equal(e.screen, true, "the open screen of the plugin is drawn again");
  assert.equal(e.nav, true);
  assert.deepEqual(asked, [fresh], "active(meta) was asked about the applied meta only");
  // The reverse: the meta loses the fields while the header still names the plugin.
  const gone = answerEffect(installed, e, metaWith(), "a", "a");
  assert.equal(gone.screen, true);
  assert.deepEqual([...gone.visible], []);
});

test("P6-A1 2 app.ts applies the meta of an answer before its plugin header, in one place", () => {
  const app = read("../../src/client/app.ts");
  const body = app.slice(app.indexOf("function noteResult("), app.indexOf("function screenVisible("));
  assert.ok(body.indexOf("takeMeta(") > 0 && body.indexOf("takeMeta(") < body.indexOf("answerEffect("), "takeMeta before answerEffect");
  // recover() and refreshMeta() no longer apply the meta after the header.
  const recover = app.slice(app.indexOf("async function recover("), app.indexOf("async function retryNow("));
  assert.doesNotMatch(recover, /takeMeta\(/);
  assert.match(recover, /noteResult\("dash_meta", r, true\)/);
  assert.match(recover, /if \(next\.redraw \|\| screen\) void render\(\);/, "one render for the recovery and the screen");
  assert.equal(recover.match(/render\(\)/g)?.length, 1, "recover() draws in one place");
  // `screen` is only ever true for an open plugin screen: the owner comes from an ext route, so an open form is never drawn again.
  assert.match(body, /const openOwner = route\.view === "ext" \? \(screenOwner\.get\(route\.screen\) \?\? null\) : null;/);
  const refresh = app.slice(app.indexOf("async refreshMeta()"), app.indexOf("setDue("));
  assert.doesNotMatch(refresh, /takeMeta\(/);
});

test("P6-A1 2 a change of another plugin redraws the navigation, not the open screen", () => {
  const installed = new Map([
    ["a", markerPlugin("aField")],
    ["b", markerPlugin("bField")],
  ]);
  const meta = metaWith("aField", "bField");
  const before = view(["a", "b"], ["a", "b"]);
  const e = answerEffect(installed, before, meta, "a", "a");
  assert.equal(e.nav, true, "b left the navigation");
  assert.equal(e.screen, false, "the open screen of a is not drawn again");
  assert.deepEqual([...e.visible], ["a"]);
  // Nothing changes: no redraw of either.
  const same = answerEffect(installed, e, meta, "a", "a");
  assert.deepEqual([same.nav, same.screen], [false, false]);
  // An answer without the header keeps the active set.
  const kept = answerEffect(installed, e, meta, null, "a");
  assert.deepEqual([...kept.active], ["a"]);
  assert.deepEqual([kept.nav, kept.screen], [false, false]);
  // A core view open (no owner): the navigation changes, no screen is drawn.
  const core = answerEffect(installed, before, meta, "", null);
  assert.deepEqual([core.nav, core.screen], [true, false]);
});

test("P6-A1 2 'Connected to Conduit again' on a plugin screen as on a core view", () => {
  for (const v of ["ext", "records", "home"] as const) {
    const c = new Connection();
    c.renderStarted();
    c.note({ ok: false, error: { code: "UNAVAILABLE", message: "Conduit is not reachable" }, configHash: null });
    c.note({ ok: true, configHash: null }, { probe: true });
    assert.deepEqual(c.recovered(false, v), { redraw: true, toast: true }, v);
  }
});

// ---------- Step 5: dash_records and get only with kinds ----------

/** A fake API client: a settable meta, a call counter, and a retry that may swap the meta (a new session). */
function fakeApiClient(meta: unknown, afterRetry?: unknown) {
  const calls: string[] = [];
  let current = meta;
  const client = {
    meta: () => current,
    state: () => ({ status: current === null ? ("unavailable" as const) : ("ready" as const), configChanged: false, configHash: null, nextRetryMs: null }),
    tools: () => null,
    async retry() {
      if (afterRetry !== undefined) current = afterRetry;
    },
    async call(tool: string) {
      if (current === null) return { ok: false as const, error: { code: "UNAVAILABLE", message: "x" } };
      calls.push(tool);
      return { ok: true as const, value: {} };
    },
  };
  return { client, calls };
}

test("P6-A1 5 dash_records and get are proxied only when meta.kinds is not empty; else 404 with no MCP call", async () => {
  const { handleApi, READ_TOOLS } = await import("../api.js");
  assert.equal(READ_TOOLS.has("dash_contexts"), false);
  assert.equal(READ_TOOLS.has("dash_hours"), false);
  const bare = { configHash: "h", dashboard: { maxResponseBytes: 1000 }, kinds: [] };
  for (const meta of [bare, { configHash: "h" }]) {
    const { client, calls } = fakeApiClient(meta);
    for (const tool of ["dash_records", "get"]) {
      assert.equal(await handleApi(client as never, { tool, body: "{}", retry: false }), null, `${tool}: 404`);
      assert.equal(await handleApi(client as never, { tool, body: "not json", retry: true }), null, `${tool}: 404 also on a retry`);
    }
    // The other core reads still go through.
    assert.equal((await handleApi(client as never, { tool: "status", body: "{}", retry: false }))?.status, 200);
    assert.deepEqual(calls, ["status"], "no dash_records or get reached Conduit");
  }
  const { client, calls } = fakeApiClient({ configHash: "h", kinds: [{ name: "tasks" }] });
  assert.equal((await handleApi(client as never, { tool: "dash_records", body: "{}", retry: false }))?.status, 200);
  assert.equal((await handleApi(client as never, { tool: "get", body: "{}", retry: false }))?.status, 200);
  assert.deepEqual(calls, ["dash_records", "get"]);
});

test("P6-A1 5 the kinds check runs again on the meta a retry left; before any meta the answer is UNAVAILABLE", async () => {
  const { handleApi } = await import("../api.js");
  // Kinds before the retry, none after: the request does not cross into the session without the tool.
  const lost = fakeApiClient({ configHash: "h", kinds: [{ name: "tasks" }] }, { configHash: "h2", kinds: [] });
  assert.equal(await handleApi(lost.client as never, { tool: "dash_records", body: "{}", retry: true }), null);
  assert.deepEqual(lost.calls, []);
  // No meta yet (no session): not a 404, a lost connection, still with no MCP call.
  const none = fakeApiClient(null);
  const r = await handleApi(none.client as never, { tool: "get", body: "{}", retry: false });
  assert.equal(r?.status, 503);
  assert.deepEqual(none.calls, []);
  // No meta before the retry, kinds after it: proxied.
  const back = fakeApiClient(null, { configHash: "h", kinds: [{ name: "tasks" }] });
  assert.equal((await handleApi(back.client as never, { tool: "dash_records", body: "{}", retry: true }))?.status, 200);
  assert.deepEqual(back.calls, ["dash_records"]);
});

// ---------- Step 6: the bare core ----------

const BARE_TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const BARE_CONFIG = JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: BARE_TOKEN_ENV });

/** Runs the dashboard over a fake Conduit (bare or not) with the given plugins; `body` gets a POST helper and the fake's call list. */
async function withDashboard(o: { bare?: BareCore; probe?: boolean; plugins: readonly DashboardPlugin[] }, body: (post: (tool: string, args?: unknown) => Promise<RawResponse>, calls: () => string[]) => Promise<void>): Promise<void> {
  const fake = fakeConduit({ ...(o.bare === undefined ? {} : { bare: o.bare }), ...(o.probe === true ? { probe: { advertised: () => true } } : {}) });
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { [BARE_TOKEN_ENV]: "fake-token-p6a1-test-000000000000", ...PAGE_ENV },
    makeFiles: () => spyFiles(BARE_CONFIG),
    makeSessions: () => fake.factory,
    log: memoryLog(),
    timer: new ManualTimer(),
    portOverride: 0,
    plugins: o.plugins,
  });
  assert.ok(result.ok, result.ok ? "" : result.error);
  try {
    await result.client?.retry();
    const port = result.server.port;
    const post = (tool: string, args: unknown = {}) => request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: JSON.stringify(args) });
    await body(post, () => fake.calls.map((c) => c.tool).filter((t) => t !== "dash_meta"));
  } finally {
    await result.stop();
  }
}

/** Read tools of a full Conduit that no core read and no registered plugin names: the public shell never forwards them. */
const FOREIGN_READS = ["dash_hours", "dash_contexts"];
const FOREIGN_ARGS: Record<string, unknown> = { dash_hours: { date: "2026-12-07" }, dash_contexts: { date: "2026-12-07" } };

test("P6-B1 6 bare core, empty: dash_records, get, the foreign reads and the plugin's read answer 404 with no MCP call, with and without a plugin", async () => {
  for (const plugins of [[], [probePlugin]] as const) {
    await withDashboard({ bare: "empty", plugins }, async (post, calls) => {
      for (const tool of ["dash_records", "get", ...FOREIGN_READS, PROBE_TOOL]) {
        const r = await post(tool, tool === "get" ? { kind: "deadlines", ids: ["d0001"] } : tool === "dash_records" ? { kind: "deadlines" } : (FOREIGN_ARGS[tool] ?? {}));
        assert.equal(r.status, 404, `${tool} with ${plugins.length} plugin(s)`);
      }
      assert.deepEqual(calls(), [], "not one MCP call");
      const status = await post("status");
      assert.equal(status.status, 200);
      assert.equal(status.headers[HEADER_PLUGINS], "", "a plugin whose tool the bare core does not advertise is never active");
      const log = await post("dash_calls", { date: "2026-12-08", order: "desc", limit: 10 });
      assert.equal(log.status, 200);
      assert.deepEqual(JSON.parse(log.body).items, []);
      assert.deepEqual(calls(), ["status", "dash_calls"], "the core reads are counted exactly");
    });
  }
});

test("P6-B1 6 bare core, one writable kind and an addon: records, get, the write and the addon go through; the foreign reads and the plugin's read do not", async () => {
  for (const plugins of [[], [probePlugin]] as const) {
    await withDashboard({ bare: "one-kind", plugins }, async (post, calls) => {
      const meta = JSON.parse((await post("dash_meta")).body) as Meta;
      assert.deepEqual(meta.kinds.map((k) => k.name), [BARE_KIND]);
      assert.deepEqual(meta.dashboard, { maxResponseBytes: meta.limits.maxResponseBytes }, "the core's dashboard block only");
      assert.deepEqual(meta.addons?.map((a) => a.id), [BARE_ADDON]);
      for (const field of ["rules", "personas"]) assert.equal(Object.hasOwn(meta, field), false, `the bare meta has no ${field}`);
      assert.equal(isSyntheticMeta(meta), false, "the synthetic plugin's active(meta) is false over the bare meta");
      assert.equal((await post("dash_records", { kind: BARE_KIND, offset: 0, limit: 50 })).status, 200);
      assert.equal((await post("get", { kind: BARE_KIND, ids: ["d0001"] })).status, 200);
      const added = await post("add_deadline", { requestKey: "bare-core-test-0001", data: { what: "Bare", due: "2026-12-20" } });
      assert.equal(added.status, 200);
      assert.equal(JSON.parse(added.body).id, "d0010");
      assert.equal((await post("task_help", { addon: BARE_ADDON })).status, 200);
      for (const tool of [...FOREIGN_READS, PROBE_TOOL]) assert.equal((await post(tool, FOREIGN_ARGS[tool] ?? {})).status, 404, tool);
      assert.deepEqual(calls(), ["dash_records", "get", "add_deadline", "task_help"]);
    });
  }
});

test("P6-B1 6 the public entry over a full session never forwards a read no plugin registered; a registered plugin's read is forwarded", async () => {
  await withDashboard({ probe: true, plugins: [] }, async (post, calls) => {
    for (const tool of [...FOREIGN_READS, PROBE_TOOL]) assert.equal((await post(tool, FOREIGN_ARGS[tool] ?? {})).status, 404, tool);
    assert.deepEqual(calls(), []);
    const r = await post("dash_records", { kind: "daily", limit: 1 });
    assert.equal(r.status, 200, "kinds exist: the core read goes through");
    assert.equal(r.headers[HEADER_PLUGINS], "");
  });
  // An entry that registers a plugin over the same session: active, its read forwarded, a foreign read still not.
  await withDashboard({ probe: true, plugins: [probePlugin] }, async (post, calls) => {
    const r = await post(PROBE_TOOL);
    assert.equal(r.status, 200);
    assert.equal(r.headers[HEADER_PLUGINS], "probe");
    for (const tool of FOREIGN_READS) assert.equal((await post(tool, FOREIGN_ARGS[tool])).status, 404, tool);
    assert.deepEqual(calls(), [PROBE_TOOL]);
  });
});

// ---------- Step 7: the package ----------

test("P6-A1 7 importing lib.js starts no server and leaves nothing running; it exports the names of the plugin contract", async () => {
  const lib = fileURLToPath(new URL("../lib.js", import.meta.url));
  // A child process that only imports the module: it must end by itself (a listening server or a timer would keep it alive).
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(pathToFileURL(lib).href)}); process.stdout.write(Object.keys(m).sort().join(","));`], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  child.stderr.on("data", (d: Buffer) => (err += d.toString()));
  const code = await new Promise<number | null>((resolve) => {
    const kill = setTimeout(() => child.kill(), 20_000);
    child.on("exit", (c) => {
      clearTimeout(kill);
      resolve(c);
    });
  });
  assert.equal(code, 0, `the import ended by itself: ${err}`);
  assert.equal(out, "DASHBOARD_VERSION,SHELL_API_VERSION,productionDeps,runDashboard", "values only; the types are erased");
  const m = await import("../lib.js");
  assert.equal(m.SHELL_API_VERSION, "0.1.0");
  const pkg = JSON.parse(read("../../package.json")) as { version: string };
  assert.equal(m.DASHBOARD_VERSION, pkg.version, "DASHBOARD_VERSION follows package.json");
  const deps = m.productionDeps();
  assert.deepEqual(Object.keys(deps).sort(), ["log", "makeFiles", "makeSessions"]);
});

test("P6-A1 7 lib.ts has no side effects and registers no plugin; index.ts uses the same productionDeps()", () => {
  const lib = read("../../src/lib.ts");
  const code = lib.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /assistant/, "no plugin in the package entry");
  assert.doesNotMatch(code, /^\s*(await|void|runDashboard\(|startServer\(|process\.)/m, "no statement runs at import");
  const index = read("../../src/index.ts");
  assert.match(index, /import \{ productionDeps, runDashboard \} from "\.\/lib\.js";/);
  assert.match(index, /\.\.\.productionDeps\(\),/);
  assert.doesNotMatch(index, /sdkSessionFactory|createFiles|createLogger/, "one set of production dependencies");
  // The declarations of lib.ts carry the types of the plugin contract.
  const dts = read("../lib.d.ts");
  for (const name of ["runDashboard", "productionDeps", "DashboardPlugin", "SHELL_API_VERSION", "DASHBOARD_VERSION", "ShellApi", "Registration", "ViewContext", "Meta", "DashboardClientPlugin"]) {
    assert.match(dts, new RegExp(`\\b${name}\\b`), name);
  }
});

test("P6-B1 7 package.json: exports, types and files point at built files; tests, probe, build steps, previews and the spike stay out", () => {
  const pkg = JSON.parse(read("../../package.json")) as { types: string; exports: Record<string, unknown>; files: string[]; private: boolean; license: string };
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, "Apache-2.0");
  assert.deepEqual(pkg.exports, {
    ".": { types: "./dist/lib.d.ts", default: "./dist/lib.js" },
    "./client-types": { types: "./dist/client/pluginTypes.d.ts" },
    "./package.json": "./package.json",
  });
  assert.equal(pkg.types, "./dist/lib.d.ts");
  for (const f of ["../lib.d.ts", "../lib.js", "../client/pluginTypes.d.ts"]) assert.ok(read(f).length > 0, f);
  assert.deepEqual(pkg.files, ["dist/", "!dist/test/", "!dist/test-probe/", "!dist/build/", "!dist/preview/", "!dist/spike.*", "config/dashboard.config.schema.json", "docs/PLUGINS.md"]);
  // The client types stay types only: the declaration file has no value export.
  assert.doesNotMatch(read("../client/pluginTypes.d.ts"), /export (declare )?(const|function|class|let|var) /);
});

// ---------- Step 8: registration and advertised tools change independently, the meta fixed ----------

test("P6-B1 8 loss, failed discovery and return of the plugin's tools with an unchanged meta: refused only while missing, forwarded again on return", async () => {
  const stub = stubSessions();
  stub.control.answers[PROBE_TOOL] = { ok: true, value: { probe: "ok" } };
  const timer = new ManualTimer();
  const log = memoryLog();
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { [BARE_TOKEN_ENV]: "fake-token-p6a1-test-000000000000", ...PAGE_ENV },
    makeFiles: () => spyFiles(BARE_CONFIG),
    makeSessions: () => stub.factory,
    log,
    timer,
    portOverride: 0,
    plugins: [probePlugin],
  });
  assert.ok(result.ok, result.ok ? "" : result.error);
  try {
    await result.client?.retry();
    const port = result.server.port;
    const post = (tool: string, args: unknown = {}) => request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: JSON.stringify(args) });
    const probeCalls = () => stub.control.calls.filter((c) => c.tool === PROBE_TOOL).length;
    /** A Conduit restart with another tool list: the session is gone on the next call, the timer reconnects. */
    const restart = async (): Promise<void> => {
      stub.control.callFailure = "session-gone";
      assert.equal((await post("status")).status, 503);
      stub.control.callFailure = null;
      await timer.fire();
    };
    const hashes = new Set<string>();
    const metaHash = async () => hashes.add(JSON.parse((await post("dash_meta")).body).configHash);

    let r = await post(PROBE_TOOL);
    assert.equal(r.status, 200);
    assert.equal(r.headers[HEADER_PLUGINS], "probe");
    assert.equal(probeCalls(), 1);
    await metaHash();

    // Loss: the tool is no longer advertised.
    stub.control.hidden = new Set([PROBE_TOOL]);
    await restart();
    r = await post("status");
    assert.equal(r.headers[HEADER_PLUGINS], "", "inactive on the new session");
    r = await post(PROBE_TOOL);
    assert.equal(r.status, 404);
    assert.equal(JSON.parse(r.body).error.code, "UNAVAILABLE_PLUGIN");
    assert.equal(probeCalls(), 1, "refused without an MCP call");
    await metaHash();

    // Failed discovery: the list cannot be fetched; the tool would answer, but the plugin stays inactive.
    stub.control.hidden.clear();
    stub.control.listFailure = true;
    await restart();
    assert.equal((await post("status")).headers[HEADER_PLUGINS], "");
    assert.equal((await post(PROBE_TOOL)).status, 404);
    assert.equal(probeCalls(), 1);
    assert.ok(log.lines.some((l) => l.includes("\"event\":\"conduit_tools_list_failed\"")));
    await metaHash();

    // Return: the first read after the reconnect is forwarded, not refused.
    stub.control.listFailure = false;
    await restart();
    r = await post(PROBE_TOOL);
    assert.equal(r.status, 200);
    assert.equal(r.headers[HEADER_PLUGINS], "probe");
    assert.equal(probeCalls(), 2);
    await metaHash();

    assert.equal(hashes.size, 1, "the meta did not change");
    assert.equal(result.client?.state().configChanged, false, "no config change was seen");
  } finally {
    await result.stop();
  }
});

// ---------- Preset states, plugin off, the shell API (the synthetic plugin) ----------

const STATUS_OPEN = [{ field: "status", op: "eq", value: { const: "open" } }];
const DEADLINE_DEFAULT = { columns: ["due", "what", "status", "who"], order: [{ field: "due", dir: "asc" }] };

/** The synthetic plugin's field: a view preset with a fixed `where`, a form preset, a view that is empty today, and a kind default. */
function syntheticField(localDate: string): SyntheticField {
  return {
    presets: [
      { id: "open-deadlines", label: "Open deadlines", kind: "deadlines", where: STATUS_OPEN as SyntheticField["presets"][number]["where"] },
      { id: "new-task", label: "Add a task", kind: "tasks", form: "add_task" },
      { id: "today-daily", label: "Today's daily", kind: "daily", where: [{ field: "date", op: "eq", value: { const: localDate } }] as SyntheticField["presets"][number]["where"] },
    ],
    kinds: { deadlines: DEADLINE_DEFAULT as SyntheticField["kinds"][string] },
  };
}

/** The fake's `dash_meta` with the synthetic plugin's field (none over a bare core), and an MCP session on it. */
async function fakeMeta(o: { bare?: BareCore } = {}) {
  const fake = fakeConduit(o.bare !== undefined ? { bare: o.bare } : {});
  const session = await fake.factory();
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const a = await session.callTool(tool, args);
    assert.ok(a.ok, tool);
    return a.value as Record<string, unknown>;
  };
  const core = (await call("dash_meta")) as unknown as Meta;
  return { fake, call, meta: o.bare !== undefined ? core : (withSynthetic(core, syntheticField(core.localDate)) as Meta) };
}

test("P6-B1 3 the three preset states: a template, unresolved (missing, another kind, a form preset, plugin inactive), none (the kind's default)", async () => {
  const reg = registerSynthetic();
  const { meta } = await fakeMeta();
  const t = reg.resolvePreset?.(meta, "deadlines", "open-deadlines");
  assert.deepEqual(t, { crumb: "Views", label: "Open deadlines", ...DEADLINE_DEFAULT, where: STATUS_OPEN });
  assert.equal(reg.resolvePreset?.(meta, "daily", "open-deadlines"), "unresolved", "a preset of another kind");
  assert.equal(reg.resolvePreset?.(meta, "deadlines", "no-such-item"), "unresolved", "a missing preset");
  assert.equal(reg.resolvePreset?.(meta, "deadlines", "new-task"), "unresolved", "a form preset");
  const none = reg.resolvePreset?.(meta, "deadlines", null) as PresetTemplate;
  assert.deepEqual([none.columns, none.order, none.where], [DEADLINE_DEFAULT.columns, DEADLINE_DEFAULT.order, undefined], "the default template has no fixed filter");
  const bare = (await fakeMeta({ bare: "one-kind" })).meta;
  assert.equal(reg.resolvePreset?.(bare, "deadlines", "open-deadlines"), "unresolved", "plugin inactive (no synthetic field)");
  assert.equal(reg.resolvePreset?.(bare, "deadlines", null), null);

  // The shell: a named preset no visible plugin resolves is unresolved; that state reads nothing (no dash_records, no get, no detail
  // for `open`) and keeps the address.
  const app = read("../../src/client/app.ts");
  const preset = app.slice(app.indexOf("  preset(kind, name) {"), app.indexOf("const isStrings"));
  assert.match(preset, /for \(const \[, reg\] of visiblePlugins\(\)\)/);
  assert.match(preset, /return name === null \? null : "unresolved";/);
  const view = read("../../src/client/viewRecords.ts");
  const body = view.slice(view.indexOf("export async function renderRecords("), view.indexOf("export function openDetail("));
  const branch = body.slice(body.indexOf('if (answer === "unresolved") {'), body.indexOf("// A template:"));
  assert.ok(branch.length > 0 && body.indexOf('if (answer === "unresolved") {') < body.indexOf("ctx.call"), "decided before any call");
  assert.match(branch, /\n {4}return;\n {2}\}\s*$/, "the branch ends the view");
  assert.doesNotMatch(branch, /ctx\.(call|go|replace|navigate)\(|openDetail\(|route\.open/, "no call, no address change, no detail");
  assert.match(branch, /link\(`Show all \$\{kind\.name\} records`, recordsHash\(kind\.name\)/, "the note links to the unfiltered records");
});

test("P6-B1 8.2 a fixed where: the same predicates through sort, paging and reload; only matching rows come back", async () => {
  const reg = registerSynthetic();
  const { meta, call } = await fakeMeta();
  // The addresses of the sequence and the arguments sent.
  const cases: [string, Record<string, unknown>][] = [
    ["#/records/deadlines?menu=open-deadlines", { order: [{ field: "due", dir: "asc" }], offset: 0 }],
    ["#/records/deadlines?menu=open-deadlines&sort=what%3Aasc", { order: [{ field: "what", dir: "asc" }], offset: 0 }],
    ["#/records/deadlines?menu=open-deadlines&sort=what%3Aasc&offset=3", { order: [{ field: "what", dir: "asc" }], offset: 3 }],
  ];
  const seen = new Set<string>();
  for (const [address, expected] of cases) {
    for (const load of ["first", "reload"]) {
      const route = parseHash(address);
      assert.equal(route.view, "records");
      if (route.view !== "records") continue;
      assert.equal(route.preset, "open-deadlines", `${address} (${load})`);
      assert.equal(formatHash(route), address, "the address keeps menu through format");
      const t = reg.resolvePreset?.(meta, route.kind, route.preset) as PresetTemplate;
      const q = recordsQuery({ kind: route.kind, base: t.where ?? [], filters: [], sort: route.sort, baseOrder: t.order ?? [], offset: route.offset });
      assert.deepEqual(q, { kind: "deadlines", where: STATUS_OPEN, ...expected, limit: 50 }, `${address} (${load})`);
      const answer = await call("dash_records", { ...q });
      const items = answer.items as { record: { id: string; status: string } }[];
      assert.ok(items.every((i) => i.record.status === "open"), "only rows that satisfy the predicate");
      for (const i of items) seen.add(i.record.id);
      assert.equal(answer.total, 7, "7 of the 9 deadlines match");
    }
  }
  assert.ok(!seen.has("d0002"), "a done deadline never shows");
});

/** A view context in Node for a Home section: calls go to the fake session, `setDue` is recorded. */
function homeContext(meta: Meta, call: (tool: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>, log: string[] = []) {
  let due: ReadonlySet<string> = new Set();
  const ctx = {
    meta,
    call: async (tool: string, args: Record<string, unknown> = {}) => (log.push(tool), { ok: true, value: await call(tool, args) }),
    current: () => true,
    setDue: (ids: ReadonlySet<string>) => {
      log.push("setDue");
      due = ids;
    },
  };
  return { ctx: ctx as unknown as ViewContext, due: () => due };
}

test("P6-B1 8.2 a mark that clears (same date, calls and availability): the plugin's Home section and nav mark change, the row action and the calls action do not", async () => {
  const reg = registerSynthetic();
  const { meta, call } = await fakeMeta();
  const line = { t: "2026-12-08T11:04:00.000Z", callId: "80e54aaf1479", client: "codex", session: null, operation: "status", outcome: "ok", durationMs: 1, records: [] } as never;
  const state = async (m: Meta) => {
    const h = homeContext(m, call);
    for (const section of reg.home?.sections ?? []) await section.render(h.ctx, {} as never);
    const items = (reg.nav?.(m, { current: null, due: h.due() }) ?? []).flatMap((s) => s.items);
    return {
      due: [...h.due()],
      mark: items.find((i) => i.key === itemKey("today-daily"))?.mark ?? null,
      action: reg.home?.callsAction?.(m) ?? null,
      row: reg.home?.callHash?.(m, line) ?? null,
    };
  };
  const before = await state(meta);
  assert.deepEqual(before.due, ["today-daily"]);
  assert.deepEqual(before.mark, { className: "synthetic-mark", title: "Marked", label: "marked" });
  await call("add_daily", { requestKey: "p6b1-mark-clears-0001", data: { date: meta.localDate, hours: 1, note: "P6 sequence" } });
  const after = await state(withSynthetic((await call("dash_meta")) as unknown as Meta, syntheticField(meta.localDate)));
  assert.deepEqual(after.due, []);
  assert.equal(after.mark, null, "the mark is gone");
  assert.deepEqual(after.action, before.action, "the calls action is the same");
  assert.equal(after.row, before.row, "the row action is the same");
  assert.deepEqual(before.action, { label: "Open day", href: "#/day?date=2026-12-08" });
  assert.equal(before.row, "#/pair?date=2026-12-08&id=80e54aaf1479");
});

test("P6-B1 8.2 plugin off: nav entries, marks, the Home section, the row action and the calls action are all gone", async () => {
  const reg = registerSynthetic();
  const { meta } = await fakeMeta();
  const bare = (await fakeMeta({ bare: "one-kind" })).meta;
  // Visible only with its id in the header and its field in the meta.
  assert.equal(pluginVisible(reg, "synthetic", new Set(["synthetic"]), meta), true);
  assert.equal(pluginVisible(reg, "synthetic", new Set(), meta), false, "the header no longer names it");
  assert.equal(pluginVisible(reg, "synthetic", new Set(["synthetic"]), bare), false, "the meta has no synthetic field");
  // Every contribution of the shell goes through the visible plugins only.
  const app = read("../../src/client/app.ts");
  for (const fn of ["function pluginNav(", "function homeExtras(", "function pluginKey(", "  preset(kind, name) {"]) {
    const at = app.indexOf(fn);
    assert.ok(at >= 0 && app.slice(at, at + 1400).includes("visiblePlugins()"), `${fn.trim()} asks the visible plugins only`);
  }
  // And each contribution is empty for a meta without the plugin's field.
  assert.deepEqual(reg.nav?.(bare, { current: null, due: new Set(["today-daily"]) }), []);
  assert.equal(reg.formHighlight?.(bare, "add_task"), null);
  assert.equal(reg.formHighlight?.(meta, "add_task"), itemKey("new-task"), "with the field the form preset's entry is marked");
  assert.equal(reg.home?.callsAction?.(bare), null);
  assert.equal(reg.home?.callHash?.(bare, { callId: "80e54aaf1479" } as never), null);
  const calls: string[] = [];
  const h = homeContext(bare, async () => assert.fail("no call"), calls);
  for (const section of reg.home?.sections ?? []) await section.render(h.ctx, {} as never);
  assert.deepEqual(calls, [], "the Home section reads nothing and marks nothing");
});

test("P6-A1 3 ShellApi: version 0.1.0, the range check on both sides, and exactly the listed keys (frozen)", async () => {
  assert.equal(SHELL_API_VERSION, "0.1.0");
  for (const [range, ok] of [["^0.1.0", true], ["0.1.0", true], ["^0.0.9", false], ["^0.2.0", false], ["0.1.1", false], ["^1.0.0", false], [">=0.1.0", false], [1, false]] as const) {
    assert.equal(supportsShellApi(range), ok, String(range));
  }
  assert.equal(syntheticClient.shellApi, probePlugin.shellApi, "the synthetic client and its server descriptor ask the same range");
  assert.ok(supportsShellApi(syntheticClient.shellApi));
  // The browser API, built in Node over a document that may not be used.
  const g = globalThis as { document?: unknown };
  const had = Object.hasOwn(g, "document");
  g.document = { createElement: () => assert.fail("no DOM"), createElementNS: () => assert.fail("no DOM"), createTextNode: () => assert.fail("no DOM") };
  try {
    const { createShellApi } = await import("../client/shellApiImpl.js");
    const api = createShellApi();
    assert.deepEqual(Object.keys(api), ["version", "el", "icon", "ui", "format", "openDetail", "outcomeTone", "recordsHash", "formHash", "formatHash"]);
    assert.deepEqual(Object.keys(api.ui), ["badge", "button", "card", "dl", "emptyState", "link", "note", "progress", "setLoading", "stat", "table"]);
    assert.deepEqual(Object.keys(api.format), ["addDays", "formatDate", "formatDateTime", "formatHM", "formatTime", "isDate", "isoWeek", "plural"]);
    assert.ok(Object.isFrozen(api) && Object.isFrozen(api.ui) && Object.isFrozen(api.format));
    assert.equal(api.version, SHELL_API_VERSION);
  } finally {
    if (!had) delete g.document;
  }
  // The synthetic registration offers the five extension points, and the bootstrap's shape check accepts it.
  const reg = registerSynthetic();
  assert.deepEqual(Object.keys(reg), ["active", "screens", "nav", "formHighlight", "navKeyFor", "home", "resolvePreset"]);
  assert.equal(registrationProblem(reg), null);
});

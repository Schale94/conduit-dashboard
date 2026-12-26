/**
 * The plugin mechanism. Server in process (fake Conduit or MCP stub, real
 * `files.ts` over plugin folders made under the system temp directory and removed in `finally`), and the pure client logic (routes,
 * the bootstrap's install step, the header). No DOM library.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { HEADER_ERROR, HEADER_PLUGINS, UNAVAILABLE_PLUGIN } from "../api.js";
import { LOCAL_TIMEOUT, UNAVAILABLE_PLUGIN as CLIENT_UNAVAILABLE_PLUGIN } from "../client/api.js";
import { Connection } from "../client/connection.js";
import { checkScreens, formatHash, parseHash, registerScreens, RESERVED_SCREENS } from "../client/hash.js";
import { installPlugins, pluginVisible, readPluginsHeader } from "../client/pluginBoot.js";
import type { DashboardClientPlugin, ScreenSpec } from "../client/pluginTypes.js";
import { SHELL_API_VERSION, supportsShellApi } from "../client/shellApi.js";
import type { Meta } from "../client/types.js";
import { pluginsModule, type DashboardPlugin } from "../dashboardPlugins.js";
import type { SessionFactory } from "../mcpClient.js";
import { runDashboard } from "../run.js";
import { fakeConduit } from "./fakeConduit.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_ENV, request, spyFiles, stubSessions } from "./stub.js";

const TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const CONFIG = JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV });
const STUB_TEXT = readFileSync(fileURLToPath(new URL("../public/plugins.js", import.meta.url)), "utf8");
const JS = "text/javascript; charset=utf-8";
const CSS = "text/css; charset=utf-8";

/** A folder under the system temp directory, removed when the test ends (also when it fails). */
function tempRoot(t: TestContext): string {
  const root = mkdtempSync(path.join(tmpdir(), "conduit-dashboard-p6a0-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** A built plugin folder: its files and an `assets.json` (entries from the files unless given). */
function pluginDir(root: string, name: string, o: { files?: Record<string, string>; entries?: unknown[] } = {}): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const files = o.files ?? { "index.js": "export default {};\n", "probe.css": ".probe-answer { color: red; }\n" };
  for (const [n, text] of Object.entries(files)) writeFileSync(path.join(dir, n), text);
  const entries = o.entries ?? Object.keys(files).map((n) => ({ path: `/${n}`, name: n, type: n.endsWith(".css") ? CSS : JS, modes: ["app"] }));
  writeFileSync(path.join(dir, "assets.json"), JSON.stringify({ assets: entries }));
  return dir;
}

function probe(dir: string, over: Partial<DashboardPlugin> = {}): DashboardPlugin {
  return { id: "probe", shellApi: "^0.1.0", readTools: ["probe_read"], assetsDir: dir, ...over };
}

async function start(t: TestContext, o: { plugins?: readonly DashboardPlugin[]; advertised?: () => boolean; components?: boolean; sessions?: SessionFactory } = {}) {
  const fake = fakeConduit({ probe: { advertised: o.advertised ?? (() => true) } });
  const files = spyFiles(CONFIG);
  const log = memoryLog();
  const timer = new ManualTimer();
  const result = await runDashboard({
    argv: o.components === true ? ["--components", "--config", "dashboard.config.json"] : ["--config", "dashboard.config.json"],
    env: { [TOKEN_ENV]: "fake-token-p6a0-test-000000000000", ...PAGE_ENV },
    makeFiles: () => files,
    makeSessions: () => o.sessions ?? fake.factory,
    log,
    timer,
    portOverride: 0,
    plugins: o.plugins ?? [],
  });
  assert.ok(result.ok, result.ok ? "" : result.error);
  t.after(() => result.stop());
  const port = result.server.port;
  const get = (p: string) => request(port, { path: p });
  const post = (tool: string, retry = false) =>
    request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port, retry ? { "x-dashboard-retry": "1" } : {}), body: "{}" });
  const probeCalls = () => fake.calls.filter((c) => c.tool === "probe_read").length;
  return { result, fake, files, log, timer, port, get, post, probeCalls };
}

async function refusal(plugins: readonly DashboardPlugin[]): Promise<string> {
  const files = spyFiles(CONFIG);
  let opened = 0;
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { [TOKEN_ENV]: "fake-token-p6a0-test-000000000000", ...PAGE_ENV },
    makeFiles: () => files,
    makeSessions: () => async () => {
      opened++;
      throw new Error("no session in a refused start");
    },
    log: memoryLog(),
    timer: new ManualTimer(),
    portOverride: 0,
    plugins,
  });
  if (result.ok) {
    await result.stop();
    assert.fail("the start is refused");
  }
  assert.equal(opened, 0, "no Conduit session was opened");
  return result.error;
}

// ---------- Step 5: start-up refusals ----------

test("P6-A0 5 every start-up refusal is a visible error before serving", async (t) => {
  const root = tempRoot(t);
  const good = pluginDir(root, "good");
  const other = pluginDir(root, "other");
  const cases: [string, DashboardPlugin[], RegExp][] = [
    ["duplicate id", [probe(good), probe(other, { readTools: ["other_read"] })], /plugin probe: a plugin with this id is already registered/],
    ["id with a capital", [probe(good, { id: "Probe" })], /does not match/],
    ["id with an underscore", [probe(good, { id: "my_probe" })], /does not match/],
    ["id too long", [probe(good, { id: `p${"x".repeat(32)}` })], /does not match/],
    ["empty id", [probe(good, { id: "" })], /does not match/],
    ["range of another minor", [probe(good, { shellApi: "^0.2.0" })], /shell API range "\^0\.2\.0" is not supported by 0\.1\.0/],
    ["exact range of another version", [probe(good, { shellApi: "0.1.1" })], /not supported/],
    ["caret range above the patch", [probe(good, { shellApi: "^0.1.1" })], /not supported/],
    ["malformed range", [probe(good, { shellApi: ">=0.1.0" })], /not supported/],
    ["core read tool", [probe(good, { readTools: ["dash_records"] })], /read tool dash_records is a core read tool/],
    ["core read tool dash_meta", [probe(good, { readTools: ["probe_read", "dash_meta"] })], /dash_meta is a core read tool/],
    ["generated write", [probe(good, { readTools: ["add_task"] })], /add_task has the shape of a generated write tool/],
    ["generated write of an unknown noun", [probe(good, { readTools: ["close_anything"] })], /generated write tool/],
    ["addon tool", [probe(good, { readTools: ["task_help"] })], /task_help is an addon tool/],
    ["another plugin's tool", [probe(good), probe(other, { id: "other" })], /plugin other: read tool probe_read is already a read tool of plugin probe/],
    ["tool listed twice", [probe(good, { readTools: ["probe_read", "probe_read"] })], /listed twice/],
    ["not a tool name", [probe(good, { readTools: ["Probe-Read"] })], /is not a tool name/],
    ["no assets.json", [probe(path.join(root, "missing"))], /assetsDir has no assets\.json/],
    ["manifest without index.js", [probe(pluginDir(root, "noindex", { files: { "main.js": "", "probe.css": "" } }))], /assets\.json does not list index\.js/],
    ["name with a separator", [probe(pluginDir(root, "sep", { entries: [{ name: "index.js", type: JS }, { name: "../app.js", type: JS }] }))], /not a flat asset name: "\.\.\/app\.js"/],
    ["name without an extension", [probe(pluginDir(root, "noext", { entries: [{ name: "index.js", type: JS }, { name: "index", type: JS }] }))], /not a flat asset name/],
    ["the manifest itself listed", [probe(pluginDir(root, "self", { entries: [{ name: "index.js", type: JS }, { name: "assets.json", type: JS }] }))], /not a flat asset name/],
    ["duplicate names", [probe(pluginDir(root, "dup", { entries: [{ name: "index.js", type: JS }, { name: "index.js", type: JS }] }))], /lists index\.js twice/],
    ["a name without a type", [probe(pluginDir(root, "notype", { entries: [{ name: "index.js" }] }))], /gives index\.js no type/],
    ["not an asset list", [probe(pluginDir(root, "nolist", { entries: undefined as never }))], /does not list index\.js|not an asset list/],
  ];
  writeFileSync(path.join(root, "nolist", "assets.json"), "{\"files\": []}");
  for (const [name, plugins, want] of cases) assert.match(await refusal(plugins), want, name);
  // The good plugin alone starts.
  const ok = await start(t, { plugins: [probe(good)] });
  assert.equal((await ok.get("/plugins/probe/index.js")).status, 200);
});

// ---------- Step 5: plugin routes and containment ----------

test("P6-A0 5 plugin routes come from the manifest names; aliases and encoded paths are 404; path in the manifest is ignored", async (t) => {
  const root = tempRoot(t);
  const dir = pluginDir(root, "plugin", {
    files: { "index.js": "export default {};\n", "probe.css": ".probe-answer {}\n", "secret.txt": "not listed" },
    entries: [{ path: "/elsewhere.js", name: "index.js", type: JS }, { path: "/../../x", name: "probe.css", type: CSS }],
  });
  // assetsDir given through a `..` alias of the same folder.
  const s = await start(t, { plugins: [probe(path.join(root, "plugin", "..", "plugin"))] });
  const index = await s.get("/plugins/probe/index.js");
  assert.equal(index.status, 200);
  assert.equal(index.headers["content-type"], JS);
  assert.equal(index.body, "export default {};\n");
  const css = await s.get("/plugins/probe/probe.css");
  assert.equal(css.status, 200);
  assert.equal(css.headers["content-type"], CSS);
  assert.equal(css.headers["content-security-policy"]?.includes("script-src 'self'"), true, "the security headers are on plugin files too");
  for (const p of [
    "/elsewhere.js", "/../../x", "/plugins/probe/secret.txt", "/plugins/probe/assets.json", "/plugins/probe/", "/plugins/probe",
    "/plugins/probe/./index.js", "/plugins/probe//index.js", "/plugins//probe/index.js", "/plugins/Probe/index.js", "/plugins/probe/INDEX.JS",
    "/plugins/probe/%69ndex.js", "/plugins/probe/index.js/", "/plugins/probe/..%2F..%2Fpackage.json", "/plugins/probe/%2e%2e/%2e%2e/package.json",
    "/plugins/probe/..\\..\\package.json", "/plugins/probe/../probe/index.js", "/plugins/other/index.js", "/plugins/index.js",
  ]) assert.equal((await s.get(p)).status, 404, p);
  assert.equal((await s.get("/plugins/probe/index.js?v=1")).status, 200, "the query is ignored, as for shell assets");
  assert.ok(s.files.pluginReads.every((n) => n === "assets.json" || n === "index.js" || n === "probe.css"), "only listed names reached files.ts");
  void dir;
});

test("P6-A0 5 a link that leads outside assetsDir is 404 with a log line; a manifest that does is a refused start", async (t) => {
  const root = tempRoot(t);
  const outside = path.join(root, "outside");
  mkdirSync(outside);
  writeFileSync(path.join(outside, "leak.js"), "export const leaked = true;\n");
  writeFileSync(path.join(outside, "assets.json"), JSON.stringify({ assets: [{ name: "index.js", type: JS }] }));
  const dir = pluginDir(root, "plugin", { files: { "index.js": "export default {};\n" }, entries: [{ name: "index.js", type: JS }, { name: "leak.js", type: JS }] });
  try {
    symlinkSync(path.join(outside, "leak.js"), path.join(dir, "leak.js"), "file");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      t.skip(`creating a file link needs a privilege this Windows account does not have (${code}); the directory-link case below checks the same containment`);
      return;
    }
    throw e;
  }
  const s = await start(t, { plugins: [probe(dir)] });
  assert.equal((await s.get("/plugins/probe/index.js")).status, 200);
  const leak = await s.get("/plugins/probe/leak.js");
  assert.equal(leak.status, 404);
  assert.equal(leak.body, "", "nothing of the outside file is sent");
  assert.ok(s.log.lines.some((l) => l.includes("\"event\":\"plugin_file_refused\"") && l.includes("\"name\":\"leak.js\"") && l.includes("\"reason\":\"outside\"")), "a log line");

  const linkedManifest = pluginDir(root, "linked", { files: { "index.js": "" }, entries: [{ name: "index.js", type: JS }] });
  unlinkSync(path.join(linkedManifest, "assets.json"));
  symlinkSync(path.join(outside, "assets.json"), path.join(linkedManifest, "assets.json"), "file");
  assert.match(await refusal([probe(linkedManifest)]), /assets\.json lies outside assetsDir/);
});

test("P6-A0 5 a directory link under a listed name that leads outside assetsDir is 404 with a log line; the same for the manifest refuses the start", async (t) => {
  // A junction needs no privilege on Windows, so this runs where the file-link case above is skipped.
  const root = tempRoot(t);
  const outside = path.join(root, "outside");
  mkdirSync(outside);
  const dir = pluginDir(root, "plugin", { files: { "index.js": "export default {};\n" }, entries: [{ name: "index.js", type: JS }, { name: "leak.js", type: JS }] });
  try {
    symlinkSync(outside, path.join(dir, "leak.js"), "junction");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      t.skip(`creating a directory link is not allowed here (${code})`);
      return;
    }
    throw e;
  }
  const s = await start(t, { plugins: [probe(dir)] });
  const leak = await s.get("/plugins/probe/leak.js");
  assert.equal(leak.status, 404);
  assert.ok(s.log.lines.some((l) => l.includes("\"event\":\"plugin_file_refused\"") && l.includes("\"name\":\"leak.js\"") && l.includes("\"reason\":\"outside\"")), "a log line");
  assert.equal((await s.get("/plugins/probe/index.js")).status, 200, "the other files are served");

  const linkedManifest = path.join(root, "linked");
  mkdirSync(linkedManifest);
  writeFileSync(path.join(linkedManifest, "index.js"), "");
  symlinkSync(outside, path.join(linkedManifest, "assets.json"), "junction");
  assert.match(await refusal([probe(linkedManifest)]), /assets\.json lies outside assetsDir/);
});

test("P6-A0 5 a folder alias (directory link) of assetsDir serves its files; the canonical folder is the base", async (t) => {
  const root = tempRoot(t);
  const dir = pluginDir(root, "real");
  const alias = path.join(root, "alias");
  try {
    symlinkSync(dir, alias, "junction");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      t.skip(`creating a directory link is not allowed here (${code})`);
      return;
    }
    throw e;
  }
  const s = await start(t, { plugins: [probe(alias)] });
  assert.equal((await s.get("/plugins/probe/index.js")).status, 200);
  assert.equal((await s.get("/plugins/probe/probe.css")).status, 200);
});

// ---------- Step 6: /plugins.js ----------

test("P6-A0 6 the generated /plugins.js text: one static import per plugin, ids, ranges and the routes of the .css names", () => {
  const text = pluginsModule([
    { id: "probe", shellApi: "^0.1.0", readTools: ["probe_read"], assetsDir: "x", styles: ["/plugins/probe/probe.css"] },
    { id: "two", shellApi: "0.1.0", readTools: [], assetsDir: "y", styles: ["/plugins/two/a.css", "/plugins/two/b.css"] },
  ]);
  assert.equal(
    text,
    [
      'import m0 from "/plugins/probe/index.js";',
      'import m1 from "/plugins/two/index.js";',
      "export default [",
      '  { id: "probe", range: "^0.1.0", styles: ["/plugins/probe/probe.css"], module: m0 },',
      '  { id: "two", range: "0.1.0", styles: ["/plugins/two/a.css","/plugins/two/b.css"], module: m1 },',
      "];",
      "",
    ].join("\n"),
  );
});

test("P6-A0 6 with plugins /plugins.js is generated in app mode; a deleted index.js gives the stub and a warning", async (t) => {
  const root = tempRoot(t);
  const dir = pluginDir(root, "plugin", { files: { "index.js": "export default {};\n", "b.css": "", "a.css": "", "x.svg": "<svg/>" } });
  const s = await start(t, { plugins: [probe(dir)] });
  const mod = await s.get("/plugins.js");
  assert.equal(mod.status, 200);
  assert.equal(mod.headers["content-type"], JS);
  assert.equal(mod.headers["cache-control"], "no-store");
  assert.equal(
    mod.body,
    'import m0 from "/plugins/probe/index.js";\nexport default [\n  { id: "probe", range: "^0.1.0", styles: ["/plugins/probe/b.css","/plugins/probe/a.css"], module: m0 },\n];\n',
    "styles: the .css names in manifest order",
  );
  unlinkSync(path.join(dir, "index.js"));
  const stub = await s.get("/plugins.js");
  assert.equal(stub.status, 200);
  assert.equal(stub.body, STUB_TEXT, "the stub asset");
  assert.equal(STUB_TEXT, "export default [];\n");
  assert.ok(s.log.lines.some((l) => l.includes("\"event\":\"plugins_module_stub\"") && l.includes("\"plugin\":\"probe\"") && l.includes("\"reason\":\"missing\"")));
  assert.equal((await s.get("/plugins/probe/index.js")).status, 404);
});

test("P6-A0 6 sheet mode: plugin files are 404 and /plugins.js is the stub", async (t) => {
  const root = tempRoot(t);
  const s = await start(t, { plugins: [probe(pluginDir(root, "plugin"))], components: true });
  assert.equal((await s.get("/components")).status, 200);
  for (const p of ["/plugins/probe/index.js", "/plugins/probe/probe.css"]) assert.equal((await s.get(p)).status, 404, p);
  const mod = await s.get("/plugins.js");
  assert.equal(mod.status, 200);
  assert.equal(mod.body, STUB_TEXT);
  assert.deepEqual(s.files.pluginReads, [], "the sheet reads no plugin file");
});

test("P6-A0 6 plugins: [] never serves /plugins/... and never forwards probe_read, even when the session advertises it", async (t) => {
  const root = tempRoot(t);
  pluginDir(root, "plugin");
  const s = await start(t, { plugins: [] });
  await s.result.client?.retry();
  assert.equal((await s.get("/plugins.js")).body, STUB_TEXT);
  for (const p of ["/plugins/probe/index.js", "/plugins/probe/probe.css"]) assert.equal((await s.get(p)).status, 404, p);
  for (const retry of [false, true]) {
    const r = await s.post("probe_read", retry);
    assert.equal(r.status, 404);
    assert.equal(r.body, "", "not a route");
  }
  assert.equal(s.probeCalls(), 0);
  assert.equal(s.fake.toolLists, 1, "the list was fetched on connect");
  // The header is still sent (the active set is empty).
  assert.equal((await s.post("status")).headers[HEADER_PLUGINS], "");
});

// ---------- Step 7: availability per session ----------

test("P6-A0 7 probe_read is forwarded only while the session advertises it; a refused read makes no MCP call", async (t) => {
  const root = tempRoot(t);
  let advertised = true;
  const s = await start(t, { plugins: [probe(pluginDir(root, "plugin"))], advertised: () => advertised });
  await s.result.client?.retry();
  const ok = await s.post("probe_read");
  assert.equal(ok.status, 200);
  assert.equal((JSON.parse(ok.body) as { probe: string }).probe, "ok");
  assert.equal(ok.headers[HEADER_PLUGINS], "probe");
  assert.equal(ok.headers[HEADER_ERROR], undefined);
  assert.equal(s.probeCalls(), 1);

  // The fake restarts without the tool: the old session is gone, the next connect lists the tools again.
  advertised = false;
  const lost = await s.post("status");
  assert.equal(lost.status, 503, "the old session is gone");
  assert.equal(lost.headers[HEADER_PLUGINS], undefined, "no header without a ready session");
  await s.timer.fire();
  assert.equal(s.fake.toolLists, 2, "listed again on the new session");
  const refused = await s.post("probe_read");
  assert.equal(refused.status, 404);
  assert.equal(refused.headers[HEADER_ERROR], "1");
  assert.equal(refused.headers[HEADER_PLUGINS], "", "an empty active set is sent, not dropped");
  assert.deepEqual(JSON.parse(refused.body), { error: { code: UNAVAILABLE_PLUGIN, message: "this plugin is not active on the current Conduit session" } });
  assert.equal(s.probeCalls(), 1, "zero MCP calls for the refused read");
  assert.equal((await s.post("status")).headers[HEADER_PLUGINS], "");
});

test("P6-A0 7 after a retry the check runs again on the new session", async (t) => {
  const root = tempRoot(t);
  let advertised = true;
  const s = await start(t, { plugins: [probe(pluginDir(root, "plugin"))], advertised: () => advertised });
  await s.result.client?.retry();
  assert.equal((await s.post("probe_read")).status, 200);

  // Off: the session drops; the read with the retry header reconnects and is refused on the new session's list.
  advertised = false;
  assert.equal((await s.post("status")).status, 503);
  const before = s.probeCalls();
  const refused = await s.post("probe_read", true);
  assert.equal(refused.status, 404);
  assert.equal(JSON.parse(refused.body).error.code, UNAVAILABLE_PLUGIN);
  assert.equal(refused.headers[HEADER_PLUGINS], "");
  assert.equal(s.probeCalls(), before, "not forwarded to the new session");

  // On again: the same, the other way.
  advertised = true;
  assert.equal((await s.post("status")).status, 503);
  const back = await s.post("probe_read", true);
  assert.equal(back.status, 200);
  assert.equal(back.headers[HEADER_PLUGINS], "probe");
  assert.equal(s.probeCalls(), before + 1);
});

test("P6-A0 7 a failed tool list makes the plugin inactive with a log warning; the core keeps working", async (t) => {
  const root = tempRoot(t);
  const stub = stubSessions();
  stub.control.answers.probe_read = { ok: true, value: { probe: "stub" } };
  stub.control.listFailure = true;
  const s = await start(t, { plugins: [probe(pluginDir(root, "plugin"))], sessions: stub.factory });
  await s.result.client?.retry();
  assert.equal(stub.control.toolLists, 1);
  assert.ok(s.log.lines.some((l) => l.includes("\"event\":\"conduit_tools_list_failed\"")), "logged");
  const status = await s.post("status");
  assert.equal(status.status, 200);
  assert.equal(status.headers[HEADER_PLUGINS], "");
  assert.equal((await s.post("probe_read")).status, 404);
  assert.equal(stub.control.calls.filter((c) => c.tool === "probe_read").length, 0);

  // A list that does not name every read tool of the plugin: inactive as well.
  const partial = stubSessions();
  partial.control.answers.probe_read = { ok: true, value: {} };
  partial.control.answers.probe_more = { ok: true, value: {} };
  partial.control.hidden.add("probe_more");
  const p = await start(t, { plugins: [probe(pluginDir(root, "plugin2"), { readTools: ["probe_read", "probe_more"] })], sessions: partial.factory });
  await p.result.client?.retry();
  assert.equal((await p.post("probe_read")).status, 404);
  assert.equal(partial.control.calls.filter((c) => c.tool === "probe_read").length, 0);
});

// ---------- Step 8: header ----------

test("P6-A0 8 no x-dashboard-plugins before the first session (503); the header lists active ids without spaces", async (t) => {
  const root = tempRoot(t);
  const stub = stubSessions();
  stub.control.connectFailure = "network";
  stub.control.sticky = true;
  stub.control.answers.probe_read = { ok: true, value: {} };
  stub.control.answers.two_read = { ok: true, value: {} };
  const s = await start(t, {
    plugins: [probe(pluginDir(root, "a")), probe(pluginDir(root, "b"), { id: "two", readTools: ["two_read"] })],
    sessions: stub.factory,
  });
  for (const tool of ["status", "dash_meta", "probe_read"]) {
    const r = await s.post(tool);
    assert.equal(r.status, 503, tool);
    assert.equal(r.headers[HEADER_PLUGINS], undefined, tool);
    assert.equal(JSON.parse(r.body).error.code, "UNAVAILABLE", `${tool}: a lost connection, not a plugin refusal`);
  }
  assert.equal(stub.control.calls.length, 0);
  stub.control.connectFailure = null;
  stub.control.sticky = false;
  await s.result.client?.retry();
  const r = await s.post("dash_meta");
  assert.equal(r.status, 200);
  assert.equal(r.headers[HEADER_PLUGINS], "probe,two");
  assert.match(r.headers[HEADER_PLUGINS] ?? "x", /^[a-z0-9,-]*$/);
  stub.control.hidden.add("two_read");
  stub.control.callFailure = "session-gone";
  await s.post("status");
  stub.control.callFailure = null;
  await s.timer.fire();
  assert.equal((await s.post("status")).headers[HEADER_PLUGINS], "probe", "the active set of the new session");
});

test("P6-A0 8 the page keeps its plugin state on an answer without the header; UNAVAILABLE_PLUGIN is not an outage", () => {
  assert.deepEqual(readPluginsHeader("probe"), new Set(["probe"]));
  assert.deepEqual(readPluginsHeader("probe,two"), new Set(["probe", "two"]));
  assert.deepEqual(readPluginsHeader(""), new Set(), "empty: none active");
  for (const v of [null, undefined, "Probe", "probe, two", "probe;two", "a b"]) assert.equal(readPluginsHeader(v), null, String(v));
  assert.equal(CLIENT_UNAVAILABLE_PLUGIN, UNAVAILABLE_PLUGIN);
  const conn = new Connection();
  conn.noteMetaHash("a");
  conn.note({ ok: false, error: { code: "UNAVAILABLE", message: "Conduit is not reachable" }, configHash: null });
  assert.notEqual(conn.unavailable, null);
  conn.note({ ok: false, error: { code: UNAVAILABLE_PLUGIN, message: "this plugin is not active on the current Conduit session" }, configHash: "a" });
  assert.equal(conn.unavailable, null, "a plugin refusal is an answer: the banner goes");
  assert.equal(conn.pollWanted, false, "no recovery poll");
  assert.equal(conn.note({ ok: false, error: { code: LOCAL_TIMEOUT, message: "x" }, configHash: null }), false);
});

test("P6-A0 8 a plugin is visible only when installed, named in the last header and active(meta)", () => {
  const meta = { kinds: [] } as unknown as Meta;
  const reg = { active: (m: Meta) => Array.isArray((m as { kinds?: unknown }).kinds), screens: [] };
  assert.equal(pluginVisible(reg, "p", new Set(["p"]), meta), true);
  assert.equal(pluginVisible(undefined, "p", new Set(["p"]), meta), false, "not installed");
  assert.equal(pluginVisible(reg, "p", new Set(), meta), false, "not in the header");
  assert.equal(pluginVisible(reg, "p", new Set(["p"]), null), false, "no meta yet");
  assert.equal(pluginVisible(reg, "p", new Set(["p"]), {} as Meta), false, "active(meta) false");
  assert.equal(pluginVisible({ active: () => { throw new Error("x"); }, screens: [] }, "p", new Set(["p"]), meta), false, "a throw is inactive");
});

// ---------- Step 3: routes ----------

function screen(name: string, o: { argRequired?: boolean } = {}): ScreenSpec {
  return {
    name,
    parse: (arg, query) => {
      if (o.argRequired === true) return arg !== undefined && /^[a-z0-9]{1,8}$/.test(arg) ? { args: { id: arg, q: query.find(([k]) => k === "q")?.[1] ?? null } } : null;
      return arg === undefined ? { args: null } : null;
    },
    format: (r) => {
      const a = r.args as { id: string; q: string | null } | null;
      return a === null ? `#/${name}` : `#/${name}/${encodeURIComponent(a.id)}${a.q === null ? "" : `?q=${encodeURIComponent(a.q)}`}`;
    },
    render: () => undefined,
    navKey: () => name,
  };
}

test("P6-A0 3 ext routes: parse and format round-trip; missing, extra or unknown segments are not found", () => {
  assert.equal(checkScreens([screen("plain"), screen("item", { argRequired: true })]), null);
  registerScreens([screen("plain"), screen("item", { argRequired: true })]);
  assert.deepEqual(parseHash("#/plain"), { view: "ext", screen: "plain", args: null });
  assert.deepEqual(parseHash("#/item/abc?q=x%20y"), { view: "ext", screen: "item", args: { id: "abc", q: "x y" } });
  assert.deepEqual(parseHash("#/item/%61bc"), { view: "ext", screen: "item", args: { id: "abc", q: null } }, "the segment is decoded");
  for (const r of [parseHash("#/plain"), parseHash("#/item/abc?q=x%20y")]) assert.deepEqual(parseHash(formatHash(r)), r);
  for (const h of ["#/item", "#/item/", "#/item/abc/def", "#/plain/x", "#/plain/x/y", "#/plain/", "#/unknown", "#/item/%E0%A4%A", "#/item/ABC", "#/Plain", "#//plain"]) {
    assert.deepEqual(parseHash(h), { view: "notfound" }, h);
  }
  // A screen whose parse or format throws gives not found and Home, never a throw.
  const bad: ScreenSpec = { ...screen("faulty"), parse: () => { throw new Error("x"); }, format: () => { throw new Error("x"); } };
  registerScreens([bad]);
  assert.deepEqual(parseHash("#/faulty"), { view: "notfound" });
  assert.equal(formatHash({ view: "ext", screen: "faulty", args: null }), "#/home");
  assert.equal(formatHash({ view: "ext", screen: "nothere", args: null }), "#/home");
  const odd: ScreenSpec = { ...screen("odd"), format: () => "javascript:alert(1)", parse: () => ({}) as never };
  registerScreens([odd]);
  assert.equal(formatHash({ view: "ext", screen: "odd", args: null }), "#/home", "a format that is not a hash link");
  assert.deepEqual(parseHash("#/odd"), { view: "notfound" }, "a parse answer without args");
  // The core routes are unchanged; addresses that only a plugin has (#/sessions, #/hours, #/menu/<id>) are not
  // found without a plugin.
  for (const [h, view] of [["#/home", "home"], ["#/sessions", "notfound"], ["#/hours?date=2026-12-07", "notfound"], ["#/menu/abc", "notfound"], ["#/records/task", "records"], ["#/form/add_task", "form"], ["#/addon/synth/check_report", "addon"]] as const) {
    assert.equal(parseHash(h).view, view, h);
  }
});

test("P6-A0 3 screen names: core names are reserved; grammar and duplicates are refused", () => {
  assert.deepEqual([...RESERVED_SCREENS].sort(), ["addon", "form", "home", "notfound", "records"]);
  for (const name of RESERVED_SCREENS) assert.match(checkScreens([screen(name)]) ?? "", /is reserved/, name);
  for (const name of ["Probe", "1probe", "pro_be", "", `p${"x".repeat(32)}`, "a/b", "a b"]) assert.match(checkScreens([screen(name)]) ?? "", /does not match/, name);
  assert.match(checkScreens([screen("twice"), screen("twice")]) ?? "", /is taken/);
  registerScreens([screen("taken")]);
  assert.match(checkScreens([screen("taken")]) ?? "", /is taken/, "across plugins");
  assert.match(checkScreens([{ name: "x" }]) ?? "", /not \{ name, parse, format, render, navKey \}/);
  assert.match(checkScreens("x") ?? "", /not a list/);
});

// ---------- Step 4: the bootstrap's install step ----------

function plugin(id: string, o: Partial<DashboardClientPlugin> & { screens?: ScreenSpec[]; log?: string[] } = {}): DashboardClientPlugin {
  return {
    id,
    shellApi: "^0.1.0",
    install(api) {
      o.log?.push(`install ${id} ${api.version}`);
      return { active: () => true, screens: o.screens ?? [] };
    },
    ...o,
  };
}

test("P6-A0 4 install: styles first, install once per plugin, screens added; a failed check installs nothing and warns", () => {
  const log: string[] = [];
  const entry = (p: DashboardClientPlugin, over: Record<string, unknown> = {}) => ({ id: p.id, range: p.shellApi, styles: [`/plugins/${p.id}/${p.id}.css`], module: p, ...over });
  const good = plugin("good", { log, screens: [screen("goodscreen")] });
  const result = installPlugins(
    [
      entry(good),
      entry(plugin("wrongid", { log }), { id: "expected", styles: ["/plugins/expected/x.css"] }),
      entry(plugin("wrongrange", { log, shellApi: "^0.1.0" }), { range: "0.1.0" }),
      entry(plugin("future", { log, shellApi: "^0.2.0" })),
      entry(plugin("reserved", { log, screens: [screen("records")] })),
      entry(plugin("dupscreen", { log, screens: [screen("goodscreen")] })),
      entry(plugin("throws", { install: () => { throw new Error("broken install"); } })),
      entry(plugin("nothing", { install: () => null as never })),
      entry(plugin("badstyle", { log }), { styles: ["/plugins/other/x.css"] }),
      entry(good),
      { id: "nomodule", range: "^0.1.0", styles: [], module: null },
      "junk",
    ],
    (href) => log.push(`style ${href}`),
  );
  assert.deepEqual([...result.installed.keys()], ["good"]);
  assert.deepEqual(parseHash("#/goodscreen"), { view: "ext", screen: "goodscreen", args: null });
  assert.equal(log.filter((l) => l === "install good 0.1.0").length, 1, "install once");
  assert.ok(log.indexOf("style /plugins/good/good.css") < log.indexOf("install good 0.1.0"), "the style before install");
  assert.equal(log.some((l) => l.startsWith("install wrongid") || l.startsWith("install wrongrange") || l.startsWith("install future") || l.includes("badstyle")), false, "no install after a failed check");
  assert.equal(result.warnings.length, 11);
  assert.match(result.warnings.join("\n"), /Plugin expected was not installed: the module's id wrongid is not the expected expected\./);
  assert.match(result.warnings.join("\n"), /Plugin wrongrange was not installed: the module's shell API range \^0\.1\.0 is not the expected 0\.1\.0\./);
  assert.match(result.warnings.join("\n"), /Plugin future was not installed: shell API range \^0\.2\.0 is not supported by 0\.1\.0\./);
  assert.match(result.warnings.join("\n"), /Plugin reserved was not installed: screen name "records" is reserved\./);
  assert.match(result.warnings.join("\n"), /Plugin dupscreen was not installed: screen name "goodscreen" is taken\./);
  assert.match(result.warnings.join("\n"), /Plugin throws was not installed: broken install\./);
  assert.match(result.warnings.join("\n"), /Plugin good was not installed: a plugin with this id is already installed\./);
  assert.deepEqual(installPlugins([], () => assert.fail("no style")), { installed: new Map(), warnings: [] });
  assert.equal(installPlugins(null, () => undefined).warnings.length, 1);
});

test("P6-A0 4 app.ts: one boot(plugins) call at the end of the module; nothing else starts at evaluation; links in the head", () => {
  const app = readFileSync(fileURLToPath(new URL("../../src/client/app.ts", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  assert.match(app, /^import plugins from "\.\/plugins\.js";$/m);
  assert.equal(app.match(/^function boot\(/gm)?.length, 1, "one declaration");
  assert.equal(app.match(/^\s*boot\(/gm)?.length, 1, "one call");
  assert.ok(app.trimEnd().endsWith("boot(plugins);"), "the call ends the module");
  // Top-level statements: declarations only, and the one call.
  const topLevelCalls = app.split("\n").filter((l) => /^[a-zA-Z_$][\w$.]*\(/.test(l) || /^void /.test(l));
  assert.deepEqual(topLevelCalls, ["boot(plugins);"]);
  const startBody = app.slice(app.indexOf("function start(): void {"), app.indexOf("/** One stylesheet of a plugin"));
  assert.match(startBody, /window\.addEventListener\("hashchange"/);
  assert.match(startBody, /void render\(\);\n\}/);
  const bootBody = app.slice(app.indexOf("function boot(list: unknown): void {"));
  const install = bootBody.indexOf("installPlugins(list, loadStyle, createShellApi())");
  assert.ok(install >= 0 && install < bootBody.indexOf("start();"), "install before start");
  assert.match(app, /document\.createElement\("link"\);\n {2}node\.rel = "stylesheet";\n {2}node\.href = href;\n {2}document\.head\.appendChild\(node\);/);
});

test("P6-A0 shell API range syntax: exact X.Y.Z or ^0.Y.Z, same minor, patch at most the shell's", () => {
  assert.equal(SHELL_API_VERSION, "0.1.0");
  for (const r of ["0.1.0", "^0.1.0"]) assert.equal(supportsShellApi(r), true, r);
  for (const r of ["0.1.1", "0.2.0", "1.0.0", "^0.1.1", "^0.2.0", "^0.0.9", "^1.1.0", "~0.1.0", ">=0.1.0", "0.1", "00.1.0", " 0.1.0", "", null, 1]) assert.equal(supportsShellApi(r), false, String(r));
  assert.equal(supportsShellApi("^0.1.2", "0.1.3"), true, "a later patch of the shell");
  assert.equal(supportsShellApi("^0.1.4", "0.1.3"), false);
});

test("P6-A0 build: dist/public and its assets.json hold no probe file; the stub plugins.js is listed", () => {
  const list = JSON.parse(readFileSync(fileURLToPath(new URL("../public/assets.json", import.meta.url)), "utf8")) as { assets: { name: string; path: string }[] };
  const names = list.assets.map((a) => a.name);
  assert.ok(names.includes("plugins.js"));
  assert.equal(names.some((n) => /probe/i.test(n)), false);
  assert.equal(JSON.stringify(list).includes("probe"), false);
  // (app.js has its own word "probe": the recovery's dash_meta call. No probe plugin name, tool or route is in it.)
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL("../public/app.js", import.meta.url)), "utf8"), /probe_read|test-probe|\/plugins\/probe|"\[probe\]/);
});

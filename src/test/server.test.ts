import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkConduitUrl, parseComponentsPort, parseConfig, resolveToken } from "../config.js";
import { runDashboard, type RunDeps } from "../run.js";
import { MAX_BODY_BYTES, SECURITY_HEADERS, startServer } from "../server.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_ENV, PAGE_TOKEN, request, spyFiles, stubSessions, type RawResponse } from "./stub.js";

const TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const FAKE_TOKEN = "fake-dashboard-token-for-tests-only-0000";
const GOOD = { version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV };

function assertSecurityHeaders(r: RawResponse, where: string): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers[k], v, `${k} on ${where}`);
  assert.equal(r.headers["content-security-policy"], "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'", `CSP on ${where}`);
  assert.equal(r.headers["access-control-allow-origin"], undefined, `no CORS on ${where}`);
}

async function startApp(opts: { config?: object; env?: Record<string, string>; components?: boolean; conduitDown?: boolean } = {}) {
  const files = spyFiles(JSON.stringify(opts.config ?? GOOD));
  const stub = stubSessions();
  if (opts.conduitDown === true) {
    stub.control.connectFailure = "network";
    stub.control.sticky = true;
  }
  const log = memoryLog();
  const timer = new ManualTimer();
  const deps: RunDeps = {
    argv: opts.components === true ? ["--components", "--config", "dashboard.config.json"] : ["--config", "dashboard.config.json"],
    env: opts.env ?? { [TOKEN_ENV]: FAKE_TOKEN, ...PAGE_ENV },
    makeFiles: () => files,
    makeSessions: (_url, token) => {
      assert.equal(token, FAKE_TOKEN);
      return stub.factory;
    },
    log,
    timer,
    portOverride: 0,
  };
  const result = await runDashboard(deps);
  return { result, files, stub, log, timer };
}

// ---------- Config ----------

test("F6 13.6 config: the schema accepts a good config and refuses bad ones (loopback conduitUrl, token variable name)", async () => {
  assert.deepEqual(await parseConfig(JSON.stringify(GOOD)), { ok: true, value: GOOD });
  const bad: [string, object][] = [
    ["not loopback", { ...GOOD, conduitUrl: "http://192.168.1.5:4790/mcp" }],
    ["localhost name", { ...GOOD, conduitUrl: "http://localhost:4790/mcp" }],
    ["https", { ...GOOD, conduitUrl: "https://127.0.0.1:4790/mcp" }],
    ["other path", { ...GOOD, conduitUrl: "http://127.0.0.1:4790/other" }],
    ["user info", { ...GOOD, conduitUrl: "http://a@127.0.0.1:4790/mcp" }],
    ["port too large", { ...GOOD, conduitUrl: "http://127.0.0.1:99999/mcp" }],
    ["lowercase token env", { ...GOOD, tokenEnv: "token" }],
    ["token env too long", { ...GOOD, tokenEnv: `T${"X".repeat(64)}` }],
    ["port below 1024", { ...GOOD, port: 80 }],
    ["port not integer", { ...GOOD, port: 4791.5 }],
    ["wrong version", { ...GOOD, version: 2 }],
    ["extra key", { ...GOOD, token: "x" }],
    ["missing key", { version: 1, port: 4791, conduitUrl: GOOD.conduitUrl }],
  ];
  for (const [name, cfg] of bad) assert.equal((await parseConfig(JSON.stringify(cfg))).ok, false, name);
  assert.equal((await parseConfig("{ not json")).ok, false);
  // A UTF-8 byte order mark (Windows PowerShell 5.1 Set-Content -Encoding utf8) is accepted.
  assert.deepEqual(await parseConfig(`\uFEFF${JSON.stringify(GOOD)}`), { ok: true, value: GOOD });
  assert.deepEqual(parseComponentsPort("\uFEFF{ \"port\": 4791 }"), { ok: true, value: 4791 });
  assert.equal(parseComponentsPort("FEFF{ \"port\": 4791 }").ok, false, "only the real mark is dropped");
  assert.equal(checkConduitUrl("http://127.0.0.1:4790/mcp?x=1").ok, false);
});

test("F6 13.6 config: a missing or empty token variable refuses the start and names only the variable", () => {
  const missing = resolveToken(GOOD as never, {});
  assert.deepEqual(missing, { ok: false, error: `environment variable ${TOKEN_ENV} is not set` });
  assert.equal(resolveToken(GOOD as never, { [TOKEN_ENV]: "" }).ok, false);
  assert.deepEqual(resolveToken(GOOD as never, { [TOKEN_ENV]: FAKE_TOKEN }), { ok: true, value: FAKE_TOKEN });
});

test("F6 13.6 start: refuses without its token, with a bad config, or without a config path (in process)", async () => {
  const noToken = await startApp({ env: {} });
  assert.deepEqual(noToken.result, { ok: false, error: `environment variable ${TOKEN_ENV} is not set` });
  const badConfig = await startApp({ config: { ...GOOD, conduitUrl: "http://10.0.0.1:4790/mcp" } });
  assert.equal(badConfig.result.ok, false);
  const noPath = await runDashboard({ argv: [], env: {}, makeFiles: () => assert.fail("no files without a path"), makeSessions: () => assert.fail("no Conduit"), log: memoryLog() });
  assert.equal(noPath.ok, false);
});

test("page token start: a missing, empty, short or malformed page token, or the Conduit token's value, refuses the start and names only the variable", async () => {
  const name = "CONDUIT_DASHBOARD_PAGE_TOKEN";
  const notSet = `environment variable ${name} is not set: it holds the page token (docs/SETUP.md, "Page token")`;
  const invalid = (reason: string) => `environment variable ${name} is not a valid page token (${reason}): use 32 to 256 printable ASCII characters without a space`;
  const cases: [string, string | undefined, string][] = [
    ["missing", undefined, notSet],
    ["empty", "", notSet],
    ["31 characters", "p".repeat(31), invalid("too-short")],
    ["257 characters", "p".repeat(257), invalid("bad-shape")],
    ["a space", `${"p".repeat(20)} ${"p".repeat(20)}`, invalid("bad-shape")],
    ["the Conduit token", FAKE_TOKEN, `environment variable ${name} holds the Conduit token: the page token must be a different value`],
  ];
  for (const [label, value, error] of cases) {
    const r = await startApp({ env: { [TOKEN_ENV]: FAKE_TOKEN, ...(value === undefined ? {} : { [name]: value }) } });
    if (r.result.ok) await r.result.stop();
    assert.deepEqual(r.result, { ok: false, error }, label);
    if (value !== undefined && value !== "") assert.ok(![error, ...r.log.lines].some((l) => l.includes(value)), `${label}: no value`);
  }
});

test("page token start: a character that a browser changes in a link refuses the start and names only the variable; base64 and base64url values start", async () => {
  const name = "CONDUIT_DASHBOARD_PAGE_TOKEN";
  const error = `environment variable ${name} is not a valid page token: a browser changes the characters ", <, > and \` in a link, so use a value without them`;
  for (const character of ['"', "<", ">", "`"]) {
    const value = `${"p".repeat(20)}${character}${"p".repeat(20)}`;
    const r = await startApp({ env: { [TOKEN_ENV]: FAKE_TOKEN, [name]: value } });
    if (r.result.ok) await r.result.stop();
    assert.deepEqual(r.result, { ok: false, error }, character);
    assert.ok(![error, ...r.log.lines].some((l) => l.includes(value)), `${character}: no value`);
  }
  for (const value of [`${"p+/".repeat(14)}0=`, "p-_".repeat(14)]) {
    const r = await startApp({ env: { [TOKEN_ENV]: FAKE_TOKEN, [name]: value } });
    assert.ok(r.result.ok, "a value of this form starts");
    await r.result.stop();
  }
});

test("page token start: pageTokenEnv names another variable; it must differ from tokenEnv; with an empty environment the Conduit token is named first", async () => {
  assert.deepEqual(await parseConfig(JSON.stringify({ ...GOOD, pageTokenEnv: TOKEN_ENV })), { ok: false, error: "pageTokenEnv must differ from tokenEnv: the page token is not the Conduit token" });
  assert.equal((await parseConfig(JSON.stringify({ ...GOOD, tokenEnv: "CONDUIT_DASHBOARD_PAGE_TOKEN" }))).ok, false, "the default name counts too");
  assert.equal((await parseConfig(JSON.stringify({ ...GOOD, pageTokenEnv: "lower" }))).ok, false);
  const config = { ...GOOD, pageTokenEnv: "OWN_PAGE_TOKEN" };
  const own = await startApp({ config, env: { [TOKEN_ENV]: FAKE_TOKEN, OWN_PAGE_TOKEN: PAGE_TOKEN } });
  assert.ok(own.result.ok);
  try {
    const port = own.result.server.port;
    assert.equal((await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" })).status, 200);
  } finally {
    await own.result.stop();
  }
  const otherName = await startApp({ config, env: { [TOKEN_ENV]: FAKE_TOKEN, ...PAGE_ENV } });
  if (otherName.result.ok) await otherName.result.stop();
  assert.deepEqual(otherName.result, { ok: false, error: 'environment variable OWN_PAGE_TOKEN is not set: it holds the page token (docs/SETUP.md, "Page token")' });
  assert.deepEqual((await startApp({ config, env: {} })).result, { ok: false, error: `environment variable ${TOKEN_ENV} is not set` });
});

test("page token start: startServer in app mode refuses a missing or empty page token", async () => {
  for (const extra of [{}, { pageToken: "" }]) {
    const started = startServer({ port: 0, mode: "app", files: spyFiles(""), log: memoryLog(), ...extra });
    await assert.rejects(started.then((s) => s.close()), /app mode needs a page token/);
  }
});

test("F6 13.6 start: the real process exits with code 1 and names the variable when the token is missing", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "conduit-dashboard-test-"));
  try {
    const configPath = path.join(dir, "dashboard.config.json");
    writeFileSync(configPath, JSON.stringify(GOOD));
    const entry = fileURLToPath(new URL("../index.js", import.meta.url));
    const env = { ...process.env };
    delete env[TOKEN_ENV];
    const child = spawn(process.execPath, [entry, "--config", configPath], { env, stdio: ["ignore", "pipe", "pipe"] });
    const kill = setTimeout(() => child.kill(), 15_000);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString()));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    clearTimeout(kill);
    assert.equal(code, 1);
    assert.match(stderr, new RegExp(`environment variable ${TOKEN_ENV} is not set`));
    assert.equal(stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- Request checks and headers ----------

test("F6 13.6 requests: Host check, Origin per Host, isJsonContentType, 413, and the security headers on every response", async (t) => {
  const { result } = await startApp();
  assert.ok(result.ok);
  t.after(() => result.stop());
  const port = result.server.port;

  assert.equal(result.server.address, "127.0.0.1", "bound to IPv4 loopback only");

  const index = await request(port, { path: "/" });
  assert.equal(index.status, 200);
  assert.match(index.headers["content-type"] ?? "", /^text\/html/);
  assertSecurityHeaders(index, "GET /");

  const viaLocalhost = await request(port, { path: "/", headers: { host: `localhost:${port}` } });
  assert.equal(viaLocalhost.status, 200);
  assertSecurityHeaders(viaLocalhost, "Host localhost");

  for (const host of ["evil.example", `127.0.0.1:${port + 1}`, `localhost`, `attacker.localhost:${port}`]) {
    const r = await request(port, { path: "/", headers: { host } });
    assert.equal(r.status, 403, `Host ${host}`);
    assert.equal(r.body, "");
    assertSecurityHeaders(r, `Host ${host}`);
  }

  const ok = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" });
  assert.equal(ok.status, 200);
  assertSecurityHeaders(ok, "POST /api/status");

  // Origin must equal http:// + the Host of this request.
  const originCases: [string, Record<string, string>][] = [
    ["no origin", { "content-type": "application/json" }],
    ["other origin", { origin: "http://evil.example", "content-type": "application/json" }],
    ["origin of the other host name", { origin: `http://localhost:${port}`, "content-type": "application/json" }],
    ["null origin", { origin: "null", "content-type": "application/json" }],
    ["https origin", { origin: `https://127.0.0.1:${port}`, "content-type": "application/json" }],
  ];
  for (const [name, headers] of originCases) {
    const r = await request(port, { method: "POST", path: "/api/status", headers, body: "{}" });
    assert.equal(r.status, 403, name);
    assert.equal(r.body, "", `${name}: no detail`);
    assertSecurityHeaders(r, name);
  }
  const localhostPage = await request(port, { method: "POST", path: "/api/status", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", "x-conduit-dash-token": PAGE_TOKEN }, body: "{}" });
  assert.equal(localhostPage.status, 200, "the localhost page with its own origin and the page token passes");
  const foreign = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port, { host: "evil.example", origin: "http://evil.example" }), body: "{}" });
  assert.equal(foreign.status, 403, "a foreign Host with the Origin that matches it");

  for (const ct of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json, text/plain", ""]) {
    const r = await request(port, { method: "POST", path: "/api/status", headers: { origin: `http://127.0.0.1:${port}`, "content-type": ct }, body: "{}" });
    assert.equal(r.status, 403, `content-type "${ct}"`);
    assertSecurityHeaders(r, `content-type ${ct}`);
  }
  const charset = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port, { "content-type": "application/json; charset=utf-8" }), body: "{}" });
  assert.notEqual(charset.status, 403, "application/json with a charset passes isJsonContentType");

  const big = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: Buffer.alloc(MAX_BODY_BYTES + 1, 0x20) });
  assert.equal(big.status, 413);
  assertSecurityHeaders(big, "413");
  const exact = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: Buffer.alloc(MAX_BODY_BYTES, 0x20) });
  assert.notEqual(exact.status, 413, "exactly 1 MiB is allowed");

  const otherMethod = await request(port, { method: "PUT", path: "/api/status", headers: apiHeaders(port), body: "{}" });
  assert.equal(otherMethod.status, 404);
  assertSecurityHeaders(otherMethod, "PUT");
  const unknownTool = await request(port, { method: "POST", path: "/api/propose", headers: apiHeaders(port), body: "{}" });
  assert.equal(unknownTool.status, 404, "propose is not a route");
  assertSecurityHeaders(unknownTool, "unknown tool");
});

test("F6 13.6 assets: only listed assets are served; traversal in raw and encoded forms is 404", async (t) => {
  const { result, files } = await startApp();
  assert.ok(result.ok);
  t.after(() => result.stop());
  const port = result.server.port;
  for (const p of ["/app.css", "/theme.js", "/app.js", "/el.js"]) assert.equal((await request(port, { path: p })).status, 200, p);
  const css = await request(port, { path: "/app.css" });
  assert.match(css.headers["content-type"] ?? "", /^text\/css/);
  const attempts = [
    "/../package.json",
    "/..%2Fpackage.json",
    "/%2e%2e/package.json",
    "/%2E%2E%2Fpackage.json",
    "/..\\package.json",
    "/..%5Cpackage.json",
    "/public/../../package.json",
    "/./app.css",
    "//app.css",
    "/app.css/",
    "/APP.CSS",
    "/assets.json",
    "/app.js.map",
    "/components",
    "/components.html",
    "/index.html",
    "/files.js",
    "/dashboard.config.json",
    "/%00",
    "/app.css%00.js",
  ];
  for (const p of attempts) {
    const r = await request(port, { path: p });
    assert.equal(r.status, 404, p);
    assertSecurityHeaders(r, p);
  }
  // The query string is ignored, the path still has to be listed.
  assert.equal((await request(port, { path: "/app.css?v=1" })).status, 200);
  assert.ok(files.assetReads.every((n) => !n.includes("/") && !n.includes("\\") && !n.includes("..")), "files.ts never got a path");
});

test("F6 13.6 UNAVAILABLE: an unreachable Conduit answers { error: { code: UNAVAILABLE } } with 503", async (t) => {
  const { result } = await startApp({ conduitDown: true });
  assert.ok(result.ok);
  t.after(() => result.stop());
  const port = result.server.port;
  const r = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" });
  assert.equal(r.status, 503);
  assert.deepEqual(JSON.parse(r.body), { error: { code: "UNAVAILABLE", message: "Conduit is not reachable" } });
  // A write tool name is UNAVAILABLE too while dash_meta is unknown, not 404.
  const w = await request(port, { method: "POST", path: "/api/add_task", headers: apiHeaders(port), body: "{}" });
  assert.equal(w.status, 503);
});

test("F6 13.6 API: tool answers and Conduit errors pass through; details kept; bad bodies refused", async (t) => {
  const { result, stub } = await startApp();
  assert.ok(result.ok && result.client !== null);
  t.after(() => result.stop());
  await result.client.retry();
  const port = result.server.port;
  const status = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" });
  assert.equal(status.status, 200);
  assert.equal(JSON.parse(status.body).serverVersion, "0.0.0");
  const add = await request(port, { method: "POST", path: "/api/add_task", headers: apiHeaders(port), body: JSON.stringify({ title: "" }) });
  assert.equal(add.status, 200);
  assert.deepEqual(JSON.parse(add.body), { error: { code: "INVALID", message: "record does not match the schema", details: { issues: [{ path: "/title", message: "required" }] } } });
  assert.deepEqual(stub.control.calls.at(-1), { tool: "add_task", args: { title: "" } });
  for (const body of ["[1]", "\"x\"", "null", "{oops"]) {
    const r = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body });
    assert.equal(r.status, 400, body);
    assert.equal(JSON.parse(r.body).error.code, "INVALID_REQUEST");
  }
  const notListed = await request(port, { method: "POST", path: "/api/add_goal", headers: apiHeaders(port), body: "{}" });
  assert.equal(notListed.status, 404, "a write tool that dash_meta does not list is not a route");
});

test("F6 13.6 --components: serves the sheet without a token, a full config or Conduit; reads only port", async (t) => {
  const { result, files } = await startApp({ components: true, config: { port: 4791 }, env: {} });
  assert.ok(result.ok);
  assert.equal(result.client, null, "no Conduit client");
  t.after(() => result.stop());
  assert.equal(result.server.address, "127.0.0.1", "the sheet is bound to IPv4 loopback only");
  const port = result.server.port;
  for (const p of ["/components", "/"]) {
    const r = await request(port, { path: p });
    assert.equal(r.status, 200, p);
    assert.match(r.body, /components\.js/);
    assertSecurityHeaders(r, p);
  }
  for (const p of ["/components.js", "/theme.js", "/app.css", "/ui.js"]) assert.equal((await request(port, { path: p })).status, 200, p);
  for (const p of ["/app.js", "/index.html"]) assert.equal((await request(port, { path: p })).status, 404, p);
  const api = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" });
  assert.equal(api.status, 404, "no API in the sheet");
  assert.equal(files.configReads, 1);
  assert.deepEqual(parseComponentsPort("{\"port\": 80}").ok, false);
  assert.deepEqual(parseComponentsPort("{\"port\": 4791, \"conduitUrl\": 5}"), { ok: true, value: 4791 });
});

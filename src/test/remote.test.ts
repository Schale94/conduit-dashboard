import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig, resolveRemoteToken } from "../config.js";
import { runDashboard } from "../run.js";
import { SECURITY_HEADERS } from "../server.js";
import { ManualTimer, memoryLog, PAGE_ENV, PAGE_TOKEN, request, spyFiles, stubSessions, type RawResponse } from "./stub.js";

// The optional remote Host (config, token, requests). The page logic is in remotePage.test.ts.

const TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const REMOTE_ENV = "CONDUIT_DASHBOARD_TEST_REMOTE_TOKEN";
const FAKE_TOKEN = "fake-dashboard-token-for-tests-only-0000";
const REMOTE_TOKEN = "fake-remote-token-for-tests-only-0123456789";
const SAME_LENGTH_WRONG = "fake-remote-token-for-tests-only-0123456780";
const REMOTE_HOST = "dash.tail1234.ts.net:8443";
const GOOD = { version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV };
const REMOTE = { host: REMOTE_HOST, tokenEnv: REMOTE_ENV };
const WITH_REMOTE = { ...GOOD, remote: REMOTE };

// ---------- Config ----------

test("config: remote is optional; the schema accepts a valid host with and without a port", async () => {
  assert.deepEqual(await parseConfig(JSON.stringify(GOOD)), { ok: true, value: GOOD }, "without remote nothing changes");
  const good = ["dash.tail1234.ts.net", "dash.tail1234.ts.net:8443", "a.b.c.ts.net:1024", "my-pc.tail-9.ts.net:65535", "a1.b2.ts.net:10000", "a.b.ts.net:55555", "a.b.ts.net:60000", "a.b.ts.net:65000", "a.b.ts.net:65530"];
  for (const host of good) {
    const cfg = { ...GOOD, remote: { host, tokenEnv: REMOTE_ENV } };
    assert.deepEqual(await parseConfig(JSON.stringify(cfg)), { ok: true, value: cfg }, host);
  }
});

test("config: the schema refuses a port out of range, a wildcard, a non-ts.net name, one label, upper case, user, path, extra and missing keys", async () => {
  const bad: [string, unknown][] = [
    ["port 1023", { host: "a.b.ts.net:1023", tokenEnv: REMOTE_ENV }],
    ["port 80", { host: "a.b.ts.net:80", tokenEnv: REMOTE_ENV }],
    ["port 443", { host: "a.b.ts.net:443", tokenEnv: REMOTE_ENV }],
    ["port 65536", { host: "a.b.ts.net:65536", tokenEnv: REMOTE_ENV }],
    ["port 99999", { host: "a.b.ts.net:99999", tokenEnv: REMOTE_ENV }],
    ["port 0", { host: "a.b.ts.net:0", tokenEnv: REMOTE_ENV }],
    ["port empty", { host: "a.b.ts.net:", tokenEnv: REMOTE_ENV }],
    ["port leading zero", { host: "a.b.ts.net:08443", tokenEnv: REMOTE_ENV }],
    ["port not a number", { host: "a.b.ts.net:abc", tokenEnv: REMOTE_ENV }],
    ["wildcard", { host: "*.tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["wildcard label", { host: "a.*.ts.net", tokenEnv: REMOTE_ENV }],
    ["not ts.net", { host: "dash.tail1234.example.com", tokenEnv: REMOTE_ENV }],
    ["ts.net lookalike", { host: "dash.tail1234.ts.net.evil.com", tokenEnv: REMOTE_ENV }],
    ["loopback name", { host: "localhost:8443", tokenEnv: REMOTE_ENV }],
    ["one label", { host: "tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["only ts.net", { host: "ts.net", tokenEnv: REMOTE_ENV }],
    ["upper case", { host: "Dash.tail1234.ts.net:8443", tokenEnv: REMOTE_ENV }],
    ["user info", { host: "me@dash.tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["path", { host: "dash.tail1234.ts.net/x", tokenEnv: REMOTE_ENV }],
    ["scheme", { host: "https://dash.tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["underscore", { host: "da_sh.tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["leading hyphen", { host: "-dash.tail1234.ts.net", tokenEnv: REMOTE_ENV }],
    ["empty label", { host: "dash..ts.net", tokenEnv: REMOTE_ENV }],
    ["trailing newline", { host: "dash.tail1234.ts.net\n", tokenEnv: REMOTE_ENV }],
    ["lower-case tokenEnv", { host: REMOTE_HOST, tokenEnv: "token" }],
    ["extra key", { host: REMOTE_HOST, tokenEnv: REMOTE_ENV, token: "x" }],
    ["missing host", { tokenEnv: REMOTE_ENV }],
    ["missing tokenEnv", { host: REMOTE_HOST }],
    ["not an object", REMOTE_HOST],
  ];
  for (const [name, remote] of bad) assert.equal((await parseConfig(JSON.stringify({ ...GOOD, remote }))).ok, false, name);
});

test("config: remote.tokenEnv equal to tokenEnv is refused and the message names both keys", async () => {
  const r = await parseConfig(JSON.stringify({ ...GOOD, remote: { host: REMOTE_HOST, tokenEnv: TOKEN_ENV } }));
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.match(r.error, /remote\.tokenEnv/);
  assert.match(r.error, /\btokenEnv\b/);
});

test("page token config: remote.tokenEnv equal to the page token's variable (default or own name) is refused and the message names both keys", async () => {
  const error = "remote.tokenEnv must differ from pageTokenEnv: the remote token is not the page token";
  const defaultName = { ...GOOD, remote: { host: REMOTE_HOST, tokenEnv: "CONDUIT_DASHBOARD_PAGE_TOKEN" } };
  assert.deepEqual(await parseConfig(JSON.stringify(defaultName)), { ok: false, error });
  assert.deepEqual(await parseConfig(JSON.stringify({ ...WITH_REMOTE, pageTokenEnv: REMOTE_ENV })), { ok: false, error });
  assert.equal((await parseConfig(JSON.stringify({ ...defaultName, pageTokenEnv: "OWN_PAGE_TOKEN" }))).ok, true, "the default name is free once pageTokenEnv names another");
});

test("token: missing, empty or shorter than 32 characters is a reason code, never a value", () => {
  assert.deepEqual(resolveRemoteToken(REMOTE, {}), { ok: false, reason: "not-set" });
  assert.deepEqual(resolveRemoteToken(REMOTE, { [REMOTE_ENV]: "" }), { ok: false, reason: "empty" });
  assert.deepEqual(resolveRemoteToken(REMOTE, { [REMOTE_ENV]: "x".repeat(31) }), { ok: false, reason: "too-short" });
  assert.deepEqual(resolveRemoteToken(REMOTE, { [REMOTE_ENV]: "x".repeat(32) }), { ok: true, value: "x".repeat(32) });
});

// ---------- Requests ----------

async function startApp(o: { config?: object; remoteToken?: string | undefined } = {}) {
  const log = memoryLog();
  const stub = stubSessions();
  const env: Record<string, string> = { [TOKEN_ENV]: FAKE_TOKEN, ...PAGE_ENV };
  const remoteToken = "remoteToken" in o ? o.remoteToken : REMOTE_TOKEN;
  if (remoteToken !== undefined) env[REMOTE_ENV] = remoteToken;
  const result = await runDashboard({
    argv: ["--config", "c.json"],
    env,
    makeFiles: () => spyFiles(JSON.stringify(o.config ?? WITH_REMOTE)),
    makeSessions: () => stub.factory,
    log,
    timer: new ManualTimer(),
    portOverride: 0,
  });
  assert.ok(result.ok && result.client !== null);
  await result.client.retry();
  return { result, stub, log, port: result.server.port };
}

const remoteHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
  host: REMOTE_HOST,
  origin: `https://${REMOTE_HOST}`,
  "content-type": "application/json",
  ...extra,
});
const loopbackHeaders = (port: number, extra: Record<string, string> = {}): Record<string, string> => ({ origin: `http://127.0.0.1:${port}`, "content-type": "application/json", "x-conduit-dash-token": PAGE_TOKEN, ...extra });
const withoutToken = ({ "x-conduit-dash-token": _token, ...rest }: Record<string, string>): Record<string, string> => rest;
const post = (port: number, headers: Record<string, string>, tool = "status"): Promise<RawResponse> => request(port, { method: "POST", path: `/api/${tool}`, headers, body: "{}" });
const rejected = (log: { lines: string[] }): { reason?: string; status?: number }[] =>
  log.lines.map((l) => JSON.parse(l) as { event: string; reason?: string; status?: number }).filter((l) => l.event === "request_rejected");

test("requests: on the remote Host a GET of the assets and the page needs no token", async (t) => {
  const { result, port } = await startApp();
  t.after(() => result.stop());
  for (const path of ["/", "/app.js", "/app.css", "/plugins.js"]) {
    const r = await request(port, { path, headers: { host: REMOTE_HOST } });
    assert.equal(r.status, 200, path);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers[k], v, `${k} on ${path}`);
  }
  assert.equal((await request(port, { path: "/no-such-file", headers: { host: REMOTE_HOST } })).status, 404);
  // A GET of an API path is no route, with or without the token.
  assert.equal((await request(port, { path: "/api/status", headers: { host: REMOTE_HOST } })).status, 404);
});

test("requests: a POST with the right Origin and token reaches the API as on loopback", async (t) => {
  const { result, stub, port } = await startApp();
  t.after(() => result.stop());
  const loopback = await post(port, loopbackHeaders(port));
  const before = stub.control.calls.length;
  const remote = await post(port, remoteHeaders({ "x-conduit-dash-token": REMOTE_TOKEN }));
  assert.equal(remote.status, 200);
  assert.equal(loopback.status, 200);
  assert.equal(remote.body, loopback.body);
  assert.equal(remote.headers["content-type"], loopback.headers["content-type"]);
  assert.equal(stub.control.calls.length, before + 1, "the call reached the MCP stub");
  assert.equal(stub.control.calls.at(-1)?.tool, "status");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(remote.headers[k], v, k);
  // An unknown route behaves as on loopback too (404 after the checks), and an error answer keeps its marker.
  assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": REMOTE_TOKEN }), "no_such_tool")).status, (await post(port, loopbackHeaders(port), "no_such_tool")).status);
});

test("requests: no token and a wrong token are 401, the log names the reason and no value", async (t) => {
  const { result, stub, log, port } = await startApp();
  t.after(() => result.stop());
  const before = stub.control.calls.length;
  const wrong = ["x", SAME_LENGTH_WRONG, `${REMOTE_TOKEN}0`, REMOTE_TOKEN.slice(0, -1), "", FAKE_TOKEN, PAGE_TOKEN];
  assert.equal((await post(port, remoteHeaders())).status, 401, "no token");
  for (const value of wrong) assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": value }))).status, 401, `wrong token ${value.length}`);
  assert.equal(stub.control.calls.length, before, "nothing reached the API");
  const lines = rejected(log).filter((l) => l.reason === "remote-token");
  assert.equal(lines.length, wrong.length + 1);
  assert.ok(lines.every((l) => l.status === 401));
  for (const line of log.lines) for (const v of [REMOTE_TOKEN, SAME_LENGTH_WRONG, FAKE_TOKEN, PAGE_TOKEN]) assert.ok(!line.includes(v), "no token value in the log");
});

test("requests: an http:// Origin, a wrong Origin or a wrong Content-Type is 403 (before the token is looked at)", async (t) => {
  const { result, log, port } = await startApp();
  t.after(() => result.stop());
  const token = { "x-conduit-dash-token": REMOTE_TOKEN };
  for (const origin of [`http://${REMOTE_HOST}`, `https://${REMOTE_HOST.split(":")[0]}`, "https://other.tail1234.ts.net:8443", `http://127.0.0.1:${port}`, "null"]) {
    assert.equal((await post(port, remoteHeaders({ ...token, origin }))).status, 403, origin);
  }
  const noOrigin = remoteHeaders(token);
  delete (noOrigin as Record<string, string | undefined>).origin;
  assert.equal((await post(port, noOrigin)).status, 403, "no Origin");
  assert.equal((await post(port, remoteHeaders({ ...token, "content-type": "text/plain" }))).status, 403, "Content-Type");
  assert.equal((await post(port, remoteHeaders({ origin: `http://${REMOTE_HOST}` }))).status, 403, "wrong Origin and no token is 403, not 401");
  const lines = rejected(log);
  assert.equal(lines.length, 8);
  assert.ok(lines.every((l) => l.reason === "remote-origin" && l.status === 403));
  for (const line of log.lines) assert.ok(!line.includes(REMOTE_TOKEN));
});

test("requests: every other Host stays 403, also with the token", async (t) => {
  const { result, log, port } = await startApp();
  t.after(() => result.stop());
  const hosts = ["evil.tail1234.ts.net:8443", "dash.tail1234.ts.net", "dash.tail1234.ts.net:443", "DASH.tail1234.ts.net:8443", `dash.tail1234.ts.net:8443.evil.com`, "localhost", `localhost:${port + 1}`, `127.0.0.1:${port + 1}`];
  for (const host of hosts) {
    assert.equal((await request(port, { path: "/", headers: { host } })).status, 403, `GET ${host}`);
    const r = await post(port, { host, origin: `https://${host}`, "content-type": "application/json", "x-conduit-dash-token": REMOTE_TOKEN });
    assert.equal(r.status, 403, `POST ${host}`);
  }
  assert.ok(rejected(log).every((l) => l.reason === "host" && l.status === 403));
});

test("requests: a short, empty or missing variable keeps the remote Host off (403), the loopback dashboard works, one remote_disabled line", async () => {
  const cases: [string, string | undefined, string][] = [
    ["short", "x".repeat(31), "too-short"],
    ["empty", "", "empty"],
    ["missing", undefined, "not-set"],
  ];
  for (const [name, value, reason] of cases) {
    const { result, stub, log, port } = await startApp({ remoteToken: value });
    try {
      assert.equal((await request(port, { path: "/", headers: { host: REMOTE_HOST } })).status, 403, `${name}: GET`);
      const token = value ?? "x";
      assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": token }))).status, 403, `${name}: POST with that very value`);
      const before = stub.control.calls.length;
      assert.equal((await post(port, loopbackHeaders(port))).status, 200, `${name}: loopback POST still works`);
      assert.equal((await post(port, withoutToken(loopbackHeaders(port)))).status, 401, `${name}: loopback POST without a token`);
      assert.equal(stub.control.calls.length, before + 1);
      assert.equal((await request(port, { path: "/", headers: { host: `127.0.0.1:${port}` } })).status, 200);
      const lines = log.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === "remote_disabled");
      assert.deepEqual(lines, [{ event: "remote_disabled", reason, variable: REMOTE_ENV }], name);
      if (value !== undefined && value !== "") for (const line of log.lines) assert.ok(!line.includes(value), `${name}: no value in the log`);
    } finally {
      await result.stop();
    }
  }
});

test("page token requests: every non-GET request on a loopback Host needs the page token, with or without a remote config", async (t) => {
  const withRemote = await startApp();
  t.after(() => withRemote.result.stop());
  const without = await startApp({ config: GOOD });
  t.after(() => without.result.stop());
  for (const app of [withRemote, without]) {
    const label = app === withRemote ? "with remote" : "without remote";
    const headers = loopbackHeaders(app.port);
    const bare = withoutToken(headers);
    const before = app.stub.control.calls.length;
    assert.equal((await post(app.port, bare)).status, 401, `${label}: no token`);
    for (const value of ["", "whatever", `${PAGE_TOKEN}0`, `${PAGE_TOKEN.slice(0, -1)}0`, FAKE_TOKEN, REMOTE_TOKEN]) {
      assert.equal((await post(app.port, { ...headers, "x-conduit-dash-token": value })).status, 401, `${label}: wrong token of ${value.length} characters`);
    }
    // What a proxy adds does not matter: the client chooses the Host, and a loopback one needs the page token.
    const proxied = { "x-forwarded-for": "100.64.0.7", "x-forwarded-host": REMOTE_HOST, "tailscale-user-login": "someone@example.com" };
    assert.equal((await post(app.port, { ...bare, ...proxied })).status, 401, `${label}: through a proxy, no token`);
    assert.equal((await post(app.port, { ...bare, host: `localhost:${app.port}`, origin: `http://localhost:${app.port}` })).status, 401, `${label}: localhost, no token`);
    assert.equal((await request(app.port, { method: "PUT", path: "/api/status", headers: bare, body: "{}" })).status, 401, `${label}: another method, no token`);
    // The remote Origin form is no Origin on loopback; the Origin and the Content-Type are judged before the token.
    assert.equal((await post(app.port, { ...headers, origin: `https://127.0.0.1:${app.port}` })).status, 403, label);
    assert.equal((await post(app.port, { ...headers, origin: "http://localhost:1" })).status, 403, label);
    assert.equal((await post(app.port, { ...headers, "content-type": "text/plain" })).status, 403, label);
    assert.equal((await post(app.port, { ...bare, origin: `https://${REMOTE_HOST}` })).status, 403, `${label}: the remote Host's Origin`);
    assert.equal(app.stub.control.calls.length, before, `${label}: nothing refused reached Conduit`);
    assert.equal((await post(app.port, headers)).status, 200, `${label}: the page token`);
    assert.equal(app.stub.control.calls.length, before + 1);
    assert.equal((await request(app.port, { path: "/", headers: { host: `localhost:${app.port}` } })).status, 200, `${label}: a GET needs no token`);
    const refused = rejected(app.log).filter((l) => l.status === 401);
    assert.equal(refused.length, 10, label);
    assert.ok(refused.every((l) => l.reason === "page-token"), label);
    for (const line of app.log.lines) for (const v of [PAGE_TOKEN, REMOTE_TOKEN, FAKE_TOKEN]) assert.ok(!line.includes(v), `${label}: no token value in the log`);
  }
  // Without a remote config the remote name is an unknown Host.
  assert.equal((await request(without.port, { path: "/", headers: { host: REMOTE_HOST } })).status, 403);
  assert.equal(without.log.lines.filter((l) => l.includes("remote")).length, 0, "no remote event without a remote config");
  assert.equal(withRemote.log.lines.filter((l) => l.includes("remote_disabled")).length, 0, "no remote_disabled with a good token");
});

test("requests: a remote token equal to the Conduit token keeps the remote Host off (403), loopback works, one remote_disabled line with same-as-conduit and no value", async () => {
  const { result, stub, log, port } = await startApp({ remoteToken: FAKE_TOKEN });
  try {
    assert.equal((await request(port, { path: "/", headers: { host: REMOTE_HOST } })).status, 403, "GET");
    assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": FAKE_TOKEN }))).status, 403, "POST with the shared value");
    const before = stub.control.calls.length;
    assert.equal((await post(port, loopbackHeaders(port))).status, 200, "loopback POST still works");
    assert.equal(stub.control.calls.length, before + 1);
    assert.equal((await request(port, { path: "/", headers: { host: `127.0.0.1:${port}` } })).status, 200);
    const lines = log.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === "remote_disabled");
    assert.deepEqual(lines, [{ event: "remote_disabled", reason: "same-as-conduit", variable: REMOTE_ENV }]);
    for (const line of log.lines) assert.ok(!line.includes(FAKE_TOKEN), "no value in the log");
  } finally {
    await result.stop();
  }
});

test("requests: two different values of the same length keep the remote Host on, as before", async () => {
  const other = `${FAKE_TOKEN.slice(0, -1)}1`;
  assert.equal(other.length, FAKE_TOKEN.length);
  assert.notEqual(other, FAKE_TOKEN);
  const { result, stub, log, port } = await startApp({ remoteToken: other });
  try {
    const before = stub.control.calls.length;
    assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": other }))).status, 200, "the remote token works");
    assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": FAKE_TOKEN }))).status, 401, "the Conduit token does not");
    assert.equal(stub.control.calls.length, before + 1);
    assert.equal(log.lines.filter((l) => l.includes("remote_disabled")).length, 0, "no remote_disabled");
  } finally {
    await result.stop();
  }
});

test("page token requests: a remote token equal to the page token keeps the remote Host off (403), loopback works, one remote_disabled line with same-as-page and no value", async () => {
  const { result, stub, log, port } = await startApp({ remoteToken: PAGE_TOKEN });
  try {
    assert.equal((await request(port, { path: "/", headers: { host: REMOTE_HOST } })).status, 403, "GET");
    assert.equal((await post(port, remoteHeaders({ "x-conduit-dash-token": PAGE_TOKEN }))).status, 403, "POST with the shared value");
    const before = stub.control.calls.length;
    assert.equal((await post(port, loopbackHeaders(port))).status, 200, "loopback POST still works");
    assert.equal(stub.control.calls.length, before + 1);
    const lines = log.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === "remote_disabled");
    assert.deepEqual(lines, [{ event: "remote_disabled", reason: "same-as-page", variable: REMOTE_ENV }]);
    for (const line of log.lines) assert.ok(!line.includes(PAGE_TOKEN), "no value in the log");
  } finally {
    await result.stop();
  }
});

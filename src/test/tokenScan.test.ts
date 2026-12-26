import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runDashboard } from "../run.js";
import { apiHeaders, ManualTimer, listedAssetNames, memoryLog, PAGE_ENV, PAGE_TOKEN, request, spyFiles, stubSessions } from "./stub.js";

const TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const FAKE_TOKEN = "fake-planted-token-zzzz-not-real-9999";

/** A port that nothing listens on (bound, then released). */
async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

test("F6 token scan: the token appears in no log line, API answer or served asset (in process, MCP stub)", async (t) => {
  const log = memoryLog();
  const stub = stubSessions();
  stub.control.answers.get = { ok: false, error: { code: "NOT_FOUND", message: "no such record" } };
  const result = await runDashboard({
    argv: ["--config", "c.json"],
    env: { [TOKEN_ENV]: FAKE_TOKEN, ...PAGE_ENV },
    makeFiles: () => spyFiles(JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV })),
    makeSessions: () => stub.factory,
    log,
    timer: new ManualTimer(),
    portOverride: 0,
  });
  assert.ok(result.ok && result.client !== null);
  t.after(() => result.stop());
  await result.client.retry();
  const port = result.server.port;
  const texts: string[] = [];
  for (const name of await listedAssetNames()) texts.push((await request(port, { path: name === "index.html" ? "/" : `/${name}` })).body);
  for (const tool of ["dash_meta", "status", "get", "add_task", "dash_records"]) {
    const r = await request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: "{}" });
    texts.push(r.body, JSON.stringify(r.headers));
  }
  stub.control.callFailure = "network";
  texts.push((await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" })).body);
  // Refused requests are logged too: no token, a wrong one.
  for (const token of ["", `${PAGE_TOKEN}x`]) {
    const r = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port, { "x-conduit-dash-token": token }), body: "{}" });
    assert.equal(r.status, 401);
    texts.push(r.body, JSON.stringify(r.headers));
  }
  for (const text of [...texts, ...log.lines]) for (const value of [FAKE_TOKEN, PAGE_TOKEN]) assert.ok(!text.includes(value), `token leaked: ${text.slice(0, 80)}`);
  assert.ok(log.lines.length > 0, "the log was written");
});

test("F6 token scan: the real process prints no token on stdout or stderr while Conduit is down", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "conduit-dashboard-test-"));
  try {
    const configPath = path.join(dir, "dashboard.config.json");
    const conduitPort = await freePort();
    const port = await freePort();
    writeFileSync(configPath, JSON.stringify({ version: 1, port, conduitUrl: `http://127.0.0.1:${conduitPort}/mcp`, tokenEnv: TOKEN_ENV }));
    const entry = fileURLToPath(new URL("../index.js", import.meta.url));
    const child = spawn(process.execPath, [entry, "--config", configPath], { env: { ...process.env, [TOKEN_ENV]: FAKE_TOKEN, ...PAGE_ENV }, stdio: ["ignore", "pipe", "pipe"] });
    const kill = setTimeout(() => child.kill(), 15_000);
    const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    // Wait for the event, not for time: the first failed connect is logged, then the process is stopped.
    await new Promise<void>((resolve) => {
      child.stdout.on("data", (c: Buffer) => {
        stdout += c.toString();
        if (stdout.includes("\"conduit_connect_failed\"")) resolve();
      });
      void closed.then(resolve);
    });
    const api = await request(port, { method: "POST", path: "/api/status", headers: apiHeaders(port), body: "{}" }).catch(() => null);
    child.kill();
    await closed;
    clearTimeout(kill);
    assert.match(stdout, /"listening"/);
    assert.match(stdout, /"conduit_connect_failed"/);
    assert.equal(api?.status, 503);
    for (const text of [stdout, stderr, api?.body ?? "", JSON.stringify(api?.headers)]) for (const value of [FAKE_TOKEN, PAGE_TOKEN]) assert.ok(!text.includes(value), "token leaked from the process");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("F6 token scan: no planted token in the built assets", () => {
  const dir = fileURLToPath(new URL("../public/", import.meta.url));
  for (const f of readdirSync(dir)) for (const value of [FAKE_TOKEN, PAGE_TOKEN]) assert.ok(!readFileSync(path.join(dir, f), "utf8").includes(value), f);
});

test("token scan: with remote set, the remote token appears in no log line, API answer, header or served asset, also after rejected requests", async (t) => {
  const REMOTE_ENV = "CONDUIT_DASHBOARD_TEST_REMOTE_TOKEN";
  const REMOTE_TOKEN = "fake-planted-remote-token-qqqq-not-real-8888";
  const HOST = "dash.tail1234.ts.net:8443";
  const log = memoryLog();
  const stub = stubSessions();
  const result = await runDashboard({
    argv: ["--config", "c.json"],
    env: { [TOKEN_ENV]: FAKE_TOKEN, [REMOTE_ENV]: REMOTE_TOKEN, ...PAGE_ENV },
    makeFiles: () => spyFiles(JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV, remote: { host: HOST, tokenEnv: REMOTE_ENV } })),
    makeSessions: () => stub.factory,
    log,
    timer: new ManualTimer(),
    portOverride: 0,
  });
  assert.ok(result.ok && result.client !== null);
  t.after(() => result.stop());
  await result.client.retry();
  const port = result.server.port;
  const texts: string[] = [];
  const remote = { host: HOST, origin: `https://${HOST}`, "content-type": "application/json" };
  for (const name of await listedAssetNames()) {
    for (const host of [HOST, `127.0.0.1:${port}`]) {
      const r = await request(port, { path: name === "index.html" ? "/" : `/${name}`, headers: { host } });
      texts.push(r.body, JSON.stringify(r.headers));
    }
  }
  for (const headers of [{ ...remote, "x-conduit-dash-token": REMOTE_TOKEN }, { ...remote, "x-conduit-dash-token": `${REMOTE_TOKEN}x` }, remote, { ...remote, origin: `http://${HOST}`, "x-conduit-dash-token": REMOTE_TOKEN }]) {
    for (const tool of ["dash_meta", "status", "get"]) {
      const r = await request(port, { method: "POST", path: `/api/${tool}`, headers, body: "{}" });
      texts.push(r.body, JSON.stringify(r.headers));
    }
  }
  for (const headers of [apiHeaders(port), apiHeaders(port, { "x-conduit-dash-token": REMOTE_TOKEN })]) {
    const r = await request(port, { method: "POST", path: "/api/status", headers, body: "{}" });
    texts.push(r.body, JSON.stringify(r.headers));
  }
  for (const text of [...texts, ...log.lines]) for (const value of [REMOTE_TOKEN, PAGE_TOKEN]) assert.ok(!text.includes(value), `token leaked: ${text.slice(0, 80)}`);
  assert.ok(log.lines.some((l) => l.includes("remote-token")), "the rejected requests were logged");
  const dir = fileURLToPath(new URL("../public/", import.meta.url));
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(path.join(dir, f), "utf8").includes(REMOTE_TOKEN), f);
});

test("token scan: the real process with remote set prints and answers the remote token nowhere (right, wrong and no token, wrong Host)", async () => {
  const REMOTE_ENV = "CONDUIT_DASHBOARD_TEST_REMOTE_TOKEN";
  const REMOTE_TOKEN = "fake-spawned-remote-token-rrrr-not-real-7777";
  const HOST = "dash.tail1234.ts.net:8443";
  const dir = mkdtempSync(path.join(tmpdir(), "conduit-dashboard-test-"));
  try {
    const configPath = path.join(dir, "dashboard.config.json");
    const conduitPort = await freePort();
    const port = await freePort();
    writeFileSync(
      configPath,
      JSON.stringify({ version: 1, port, conduitUrl: `http://127.0.0.1:${conduitPort}/mcp`, tokenEnv: TOKEN_ENV, remote: { host: HOST, tokenEnv: REMOTE_ENV } }),
    );
    const entry = fileURLToPath(new URL("../index.js", import.meta.url));
    const child = spawn(process.execPath, [entry, "--config", configPath], {
      env: { ...process.env, [TOKEN_ENV]: FAKE_TOKEN, [REMOTE_ENV]: REMOTE_TOKEN, ...PAGE_ENV },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const kill = setTimeout(() => child.kill(), 20_000);
    const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    // Wait for the event, not for time: the process is listening once it says so.
    await new Promise<void>((resolve) => {
      child.stdout.on("data", (c: Buffer) => {
        stdout += c.toString();
        if (stdout.includes("\"listening\"")) resolve();
      });
      void closed.then(resolve);
    });
    const answers: { status: number; body: string; headers: string }[] = [];
    try {
      const remote = { host: HOST, origin: `https://${HOST}`, "content-type": "application/json" };
      const sets = [
        remote, // no token
        { ...remote, "x-conduit-dash-token": `${REMOTE_TOKEN}x` }, // wrong token
        { ...remote, host: "other.tail1234.ts.net:8443", "x-conduit-dash-token": REMOTE_TOKEN }, // wrong Host, right token
        { ...remote, "x-conduit-dash-token": REMOTE_TOKEN }, // right token
        apiHeaders(port), // loopback, page token
        apiHeaders(port, { "x-conduit-dash-token": REMOTE_TOKEN }), // loopback, remote token
      ];
      for (const headers of sets) {
        const r = await request(port, { method: "POST", path: "/api/status", headers, body: "{}" });
        answers.push({ status: r.status, body: r.body, headers: JSON.stringify(r.headers) });
      }
    } finally {
      child.kill();
      await closed;
      clearTimeout(kill);
    }
    assert.deepEqual(answers.slice(0, 3).map((a) => a.status), [401, 401, 403], "no token, wrong token, wrong Host");
    assert.ok(answers[3] !== undefined && answers[3].status !== 401 && answers[3].status !== 403, "the right token passes the remote checks");
    for (const text of [stdout, stderr, ...answers.flatMap((a) => [a.body, a.headers])]) assert.ok(!text.includes(REMOTE_TOKEN), "remote token leaked from the process");
    for (const text of [stdout, stderr, ...answers.flatMap((a) => [a.body, a.headers])]) assert.ok(!text.includes(FAKE_TOKEN), "Conduit token leaked from the process");
    assert.ok(answers[4] !== undefined && answers[4].status !== 401 && answers[4].status !== 403, "the page token passes the loopback checks");
    assert.equal(answers[5]?.status, 401, "the remote token does not");
    for (const text of [stdout, stderr, ...answers.flatMap((a) => [a.body, a.headers])]) assert.ok(!text.includes(PAGE_TOKEN), "page token leaked from the process");
    assert.match(stdout, /"request_rejected"/);
    assert.ok(!/"remote_disabled"/.test(stdout), "the remote Host is on");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

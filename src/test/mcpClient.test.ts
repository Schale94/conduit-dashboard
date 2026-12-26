import assert from "node:assert/strict";
import http from "node:http";
import { test, type TestContext } from "node:test";
import { SdkError, SdkHttpError, UnauthorizedError } from "@modelcontextprotocol/client";
import { ConduitClient, INITIAL_BACKOFF_MS, MAX_BACKOFF_MS, MESSAGE_NO_DASHBOARD, TransportFailure } from "../mcpClient.js";
import { classifyError, readToolResult, sdkSessionFactory } from "../sdkSession.js";
import { META_HASH_A, META_HASH_B } from "./fixtures.js";
import { ManualTimer, memoryLog, stubSessions } from "./stub.js";

function setup() {
  const stub = stubSessions();
  const timer = new ManualTimer();
  const log = memoryLog();
  const client = new ConduitClient({ connect: stub.factory, timer, log });
  return { stub, timer, log, client };
}

test("F6 13.6 reconnect: start fetches dash_meta; a network error drops the session and reconnects with backoff 1 s doubling to 30 s", async () => {
  const { stub, timer, client } = setup();
  await client.start();
  assert.equal(client.state().status, "ready");
  assert.deepEqual(stub.control.calls.map((c) => c.tool), ["dash_meta"]);

  stub.control.callFailure = "network";
  const failed = await client.call("status", {});
  assert.deepEqual(failed, { ok: false, error: { code: "UNAVAILABLE", message: "Conduit is not reachable" } });
  assert.equal(client.state().status, "unavailable");
  assert.deepEqual(timer.delays(), [INITIAL_BACKOFF_MS]);

  // Conduit stays down: each failed attempt doubles the delay, up to 30 s.
  stub.control.callFailure = null;
  stub.control.connectFailure = "network";
  stub.control.sticky = true;
  const seen: number[] = [];
  for (let i = 0; i < 7; i++) {
    seen.push(timer.delays()[0] ?? -1);
    await timer.fire();
  }
  assert.deepEqual(seen, [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.deepEqual(timer.delays(), [MAX_BACKOFF_MS]);
  assert.equal((await client.call("status", {})).ok, false, "UNAVAILABLE while down, without touching Conduit");

  // Conduit is back: the scheduled attempt reconnects and fetches dash_meta again.
  stub.control.connectFailure = null;
  stub.control.sticky = false;
  const before = stub.control.calls.length;
  await timer.fire();
  assert.equal(client.state().status, "ready");
  assert.deepEqual(stub.control.calls.slice(before).map((c) => c.tool), ["dash_meta"]);
  assert.equal(stub.control.opened, 2);
  assert.deepEqual(timer.delays(), [], "nothing scheduled once connected");
  assert.equal((await client.call("status", {})).ok, true);
});

test("F6 13.6 reconnect: an HTTP 404 (session gone after a Conduit restart) reconnects; dash_meta again; changed configHash sets the flag", async () => {
  const { stub, timer, client } = setup();
  await client.start();
  assert.equal(client.state().configChanged, false);

  // Conduit restarted with another config: the old session is unknown (404).
  stub.control.callFailure = "session-gone";
  assert.equal((await client.call("dash_records", { kind: "task" })).ok, false);
  assert.equal(client.state().status, "unavailable");
  stub.control.callFailure = null;
  stub.control.configHash = META_HASH_B;
  await timer.fire();
  assert.equal(client.state().status, "ready");
  assert.equal(client.state().configChanged, true);
  assert.equal(stub.control.opened, 2);
  assert.deepEqual(
    stub.control.calls.map((c) => c.tool),
    ["dash_meta", "dash_records", "dash_meta"],
  );

  // The same hash after a reconnect does not set the flag.
  const second = setup();
  await second.client.start();
  second.stub.control.callFailure = "session-gone";
  await second.client.call("status", {});
  second.stub.control.callFailure = null;
  await second.timer.fire();
  assert.equal(second.client.state().configChanged, false);
});

test("F6 13.6 reconnect: a user retry resets the backoff and tries at once", async () => {
  const { stub, timer, client } = setup();
  stub.control.connectFailure = "network";
  stub.control.sticky = true;
  await client.start();
  await timer.fire();
  await timer.fire();
  assert.deepEqual(timer.delays(), [4000], "backoff grew to 4 s");

  // Retry while still down: tries at once, and the next delay starts again at 1 s.
  await client.retry();
  assert.deepEqual(timer.delays(), [INITIAL_BACKOFF_MS]);

  // Retry when Conduit is back: connects without waiting for the timer.
  stub.control.connectFailure = null;
  stub.control.sticky = false;
  await client.retry();
  assert.equal(client.state().status, "ready");
  assert.deepEqual(timer.delays(), []);
});

test("F6 13.6 reconnect: concurrent retries share one attempt", async () => {
  const { stub, client } = setup();
  stub.control.connectFailure = "network";
  await client.start();
  await Promise.all([client.retry(), client.retry(), client.retry()]);
  assert.equal(stub.control.opened, 1);
  assert.equal(client.state().status, "ready");
});

test("F6 13.6 no dashboard role: 403 or a missing dash_meta reports the message and keeps retrying", async () => {
  const forbidden = setup();
  forbidden.stub.control.connectFailure = "forbidden";
  forbidden.stub.control.sticky = true;
  await forbidden.client.start();
  assert.equal(forbidden.client.state().status, "no-dashboard");
  assert.deepEqual(await forbidden.client.call("status", {}), { ok: false, error: { code: "UNAVAILABLE", message: MESSAGE_NO_DASHBOARD } });
  assert.deepEqual(forbidden.timer.delays(), [INITIAL_BACKOFF_MS]);

  const noMeta = setup();
  noMeta.stub.control.hasDashMeta = false;
  await noMeta.client.start();
  assert.equal(noMeta.client.state().status, "no-dashboard");
  assert.equal(noMeta.stub.control.opened, 1);
  noMeta.stub.control.hasDashMeta = true;
  await noMeta.timer.fire();
  assert.equal(noMeta.client.state().status, "ready");
});

test("F6 13.6 a protocol failure of one tool keeps the session (no reconnect)", async () => {
  const { stub, timer, client } = setup();
  await client.start();
  const answer = await client.call("not_a_tool", {});
  assert.deepEqual(answer, { ok: false, error: { code: "INTERNAL_ERROR", message: "Conduit gave an answer the dashboard cannot read" } });
  assert.equal(client.state().status, "ready");
  assert.deepEqual(timer.delays(), []);
  assert.equal(stub.control.opened, 1);
});

test("F6 13.6 close stops the timer and later attempts", async () => {
  const { stub, timer, client } = setup();
  stub.control.connectFailure = "network";
  await client.start();
  assert.equal(timer.delays().length, 1);
  await client.close();
  assert.deepEqual(timer.delays(), []);
  await client.retry();
  assert.equal(stub.control.opened, 0);
});

test("F6 13.6 SDK errors are classified: 404 session-gone, 403 forbidden, 401 unauthorized, socket errors network", () => {
  const http = (status: number) => new SdkHttpError("CLIENT_HTTP_NOT_IMPLEMENTED" as never, "x", { status, statusText: "" });
  assert.equal(classifyError(http(404)), "session-gone");
  assert.equal(classifyError(http(403)), "forbidden");
  assert.equal(classifyError(http(401)), "unauthorized");
  assert.equal(classifyError(http(503)), "network");
  assert.equal(classifyError(http(400)), "protocol");
  assert.equal(classifyError(new UnauthorizedError()), "unauthorized");
  const refused = new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" }) });
  assert.equal(classifyError(refused), "network");
  assert.equal(classifyError(new SdkError("CONNECTION_CLOSED" as never, "closed")), "network");
  assert.equal(classifyError(new SdkError("REQUEST_TIMEOUT" as never, "timeout")), "network");
  assert.equal(classifyError(new TransportFailure("forbidden", "x")), "forbidden");
  assert.equal(classifyError(new Error("something else")), "protocol");
});

test("F6 13.6 tool results: JSON text, Conduit errors with details, and non-Conduit errors", () => {
  assert.deepEqual(readToolResult({ content: [{ type: "text", text: "{\"a\":1}" }] }), { ok: true, value: { a: 1 } });
  assert.deepEqual(readToolResult({ content: [{ type: "text", text: JSON.stringify({ code: "HASH_CONFLICT", message: "changed", details: { current: "h2" } }) }], isError: true }), {
    ok: false,
    error: { code: "HASH_CONFLICT", message: "changed", details: { current: "h2" } },
  });
  assert.throws(() => readToolResult({ content: [{ type: "text", text: "MCP error -32602: Tool dash_meta not found" }], isError: true }), (e: unknown) => e instanceof TransportFailure && e.kind === "protocol");
  assert.throws(() => readToolResult({ content: [] }), TransportFailure);
});

test("F6 13.6 D1R 7 the real SDK session maps a refused port to network and an HTTP 404 to session-gone", async (t) => {
  const { sdkSessionFactory } = await import("../sdkSession.js");
  const http = await import("node:http");
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null }));
    });
  });
  // Closed even when an assertion fails (the test closes it itself halfway, to get a refused port).
  t.after(() => new Promise<void>((resolve) => (server.listening ? server.close(() => resolve()) : resolve())));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const info = { name: "test", version: "0.0.0" };
  await assert.rejects(sdkSessionFactory(new URL(`http://127.0.0.1:${port}/mcp`), "fake-token", info)(), (e: unknown) => e instanceof TransportFailure && e.kind === "session-gone");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  // The same port, now closed.
  await assert.rejects(sdkSessionFactory(new URL(`http://127.0.0.1:${port}/mcp`), "fake-token", info)(), (e: unknown) => e instanceof TransportFailure && e.kind === "network");
});

test("F6 13.6 D1R 2 the API sends the current configHash with every answer (no sticky process flag)", async () => {
  const { handleApi, HEADER_CONFIG_HASH } = await import("../api.js");
  const { stub, timer, client } = setup();
  await client.start();
  const before = await handleApi(client, { tool: "status", body: "{}", retry: false });
  assert.deepEqual(before?.headers, { [HEADER_CONFIG_HASH]: META_HASH_A });
  stub.control.callFailure = "session-gone";
  await client.call("status", {});
  stub.control.callFailure = null;
  stub.control.configHash = META_HASH_B;
  await timer.fire();
  const after = await handleApi(client, { tool: "status", body: "{}", retry: false });
  assert.equal(after?.status, 200);
  assert.deepEqual(after?.headers, { [HEADER_CONFIG_HASH]: META_HASH_B }, "the hash now, which a page loaded after the change also has");
  assert.ok(!JSON.stringify(after?.headers).includes("config-changed"), "no config-changed flag header");
});

// ---------- The end of a session at Conduit (the real SDK client over HTTP) ----------

/** A minimal MCP endpoint on a free port: it opens a session per `initialize` and notes every DELETE. It knows no tool. */
async function sessionServer(t: TestContext, onDelete: (res: http.ServerResponse) => void = (res) => void res.writeHead(200).end(), initialized = 202) {
  const seen = { opened: [] as string[], deleted: [] as (string | undefined)[] };
  const server = http.createServer(async (req, res) => {
    const id = req.headers["mcp-session-id"];
    if (req.method === "DELETE") {
      seen.deleted.push(typeof id === "string" ? id : undefined);
      return onDelete(res);
    }
    if (req.method !== "POST") return void res.writeHead(405).end();
    let text = "";
    for await (const chunk of req) text += String(chunk);
    const message = JSON.parse(text) as { id?: number; method: string; params?: { protocolVersion?: string } };
    if (message.id === undefined) return void res.writeHead(initialized).end();
    if (message.method === "initialize") {
      const session = `synthetic-session-${seen.opened.length + 1}`;
      seen.opened.push(session);
      const result = { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "synthetic", version: "1" } };
      return void res.writeHead(200, { "content-type": "application/json", "mcp-session-id": session }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "unknown tool" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as { port: number };
  return { seen, connect: sdkSessionFactory(new URL(`http://127.0.0.1:${port}/mcp`), "synthetic", { name: "test", version: "1" }) };
}

test("session: close() ends the session at Conduit with one DELETE that names it", async (t) => {
  const { seen, connect } = await sessionServer(t);
  const session = await connect();
  await session.close();
  assert.deepEqual(seen, { opened: ["synthetic-session-1"], deleted: ["synthetic-session-1"] });
});

test("session: attempts that find no dash_meta leave no session open at Conduit", async (t) => {
  const { seen, connect } = await sessionServer(t);
  const timer = new ManualTimer();
  const client = new ConduitClient({ connect, timer, log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  await timer.fire();
  await timer.fire();
  assert.equal(client.state().status, "no-dashboard");
  assert.equal(seen.opened.length, 3);
  assert.deepEqual(seen.deleted, seen.opened);
});

test("session: close() does not wait for a Conduit that never answers the DELETE", async (t) => {
  const { seen, connect } = await sessionServer(t, () => {});
  const session = await connect();
  const from = performance.now();
  await session.close();
  assert.ok(performance.now() - from < 5_000);
  assert.equal(seen.deleted.length, 1);
});

test("session: a connect that fails after initialize is a failure at once and sends no DELETE", async (t) => {
  const { seen, connect } = await sessionServer(t, undefined, 500);
  await assert.rejects(connect(), (e: unknown) => e instanceof TransportFailure);
  assert.deepEqual(seen, { opened: ["synthetic-session-1"], deleted: [] });
});

test("session: close() does not fail when Conduit no longer knows the session (404)", async (t) => {
  const { seen, connect } = await sessionServer(t, (res) => void res.writeHead(404).end());
  const session = await connect();
  await session.close();
  assert.equal(seen.deleted.length, 1);
});

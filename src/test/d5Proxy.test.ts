import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { ADDON_TOOLS, HEADER_ERROR, MESSAGE_NOT_ALLOWED, READ_TOOLS, handleApi } from "../api.js";
import { ConduitClient } from "../mcpClient.js";
import { sdkSessionFactory } from "../sdkSession.js";
import { MAX_BODY_BYTES, startServer } from "../server.js";
import { JOBS_ADDON_ID as addon, JOBS_ADDON_TITLE, JOBS_VIEW_EXAMPLE } from "./apiExamples.js";
import { fakeConduit } from "./fakeConduit.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_TOKEN, request, spyFiles } from "./stub.js";

const { action, checkAction, draftAction } = JOBS_VIEW_EXAMPLE;
const requestKey = "synthetic-0";
const start = { addon, action, requestKey, args: { decision: "start" } };

test("D6 2 the SDK receives the long timeout only for task and dash_addon_input", async (t) => {
  t.mock.method(Client.prototype, "connect", async () => {});
  const sdkCall = t.mock.method(Client.prototype, "callTool", async () => ({ content: [{ type: "text", text: "{}" }] }));
  const session = await sdkSessionFactory(new URL("http://127.0.0.1/mcp"), "synthetic", { name: "d6", version: "1" })();
  t.after(() => session.close());
  const tools = [...READ_TOOLS, ...ADDON_TOOLS, "add_task"];
  for (const name of tools) await session.callTool(name, {});
  assert.deepEqual(sdkCall.mock.calls.map(({ arguments: args }) => args), tools.map((name) => [
    { name, arguments: {} }, name === "task" || name === "dash_addon_input" ? { timeout: 310_000 } : undefined,
  ]));
});

test("D6 1 fake jobs follow Conduit's transitions and repeated replies", async (t) => {
  const fake = fakeConduit({ jobs: true });
  const session = await fake.factory();
  t.after(() => session.close());
  const call = (op: "start" | "check", key: string) => session.callTool("task", op === "start"
    ? { ...start, requestKey: key }
    : { addon, action: checkAction, requestKey: key, args: {} });
  const invalid = async (op: "start" | "check", key: string) => {
    const reply = await call(op, key);
    assert.equal(reply.ok, false);
    assert.equal(!reply.ok && reply.error.code, "INVALID_STATE");
  };
  const reply = (key: string, state: string, answer: unknown) => ({ ok: true, value: { requestKey: key, state, answer } });
  const job = fake.jobs[0]!;
  assert.deepEqual(await call("check", requestKey), reply(requestKey, "draft", null));
  const finish = fake.holdJobStart();
  const started = call("start", requestKey);
  assert.equal(job.state, "pending");
  await invalid("start", requestKey);
  await invalid("check", requestKey);
  finish();
  const submitted = await started;
  assert.deepEqual(submitted, reply(requestKey, "submitted", { detail: "Accepted by the service." }));
  const stored = structuredClone(job);
  assert.deepEqual(await call("start", requestKey), submitted);
  fake.jobCheck = "running";
  const running = call("check", requestKey);
  const whileBusy = invalid("start", requestKey);
  const checkWhileBusy = invalid("check", requestKey);
  await Promise.all([whileBusy, checkWhileBusy]);
  assert.deepEqual(await running, reply(requestKey, "submitted", { detail: "Still rendering." }));
  assert.deepEqual(job, stored);

  fake.jobCheck = "done";
  const done = await call("check", requestKey);
  assert.deepEqual(done, reply(requestKey, "done", { detail: "Video saved." }));
  const finished = structuredClone(job);
  assert.deepEqual(await call("check", requestKey), done);
  assert.deepEqual(await call("start", requestKey), done);
  assert.deepEqual(job, finished);

  for (const entry of fake.jobs.filter((item) => item.state === "uncertain" || item.state === "discarded")) {
    const before = structuredClone(entry);
    await invalid("start", entry.requestKey);
    if (entry.state === "uncertain") await invalid("check", entry.requestKey);
    else assert.deepEqual(await call("check", entry.requestKey), reply(entry.requestKey, "discarded", null));
    assert.deepEqual(entry, before);
  }
});

test("D6 1 fake job lists include disabled addons in draft-time order and refuse their inputs", async (t) => {
  const fake = fakeConduit({ jobs: true });
  const session = await fake.factory();
  t.after(() => session.close());
  fake.addons.find((item) => item.id === addon)!.enabled = false;
  fake.jobs.reverse();
  const list = await session.callTool("dash_addon_jobs", { addon, limit: 2 });
  assert.deepEqual(list, { ok: true, value: { items: fake.jobs.slice(-2).reverse(), truncated: false, total: fake.jobs.length } });
  const input = await session.callTool("dash_addon_input", { addon, requestKey });
  assert.deepEqual(input, { ok: false, error: { code: "NOT_FOUND", message: "no such job" } });
});

test("D5 2 the proxy refuses every unsupported jobs shape without an MCP call", async (t) => {
  const fake = fakeConduit({ jobs: true });
  fake.addons.push({ id: "malformed", title: "Malformed", version: "1.0.0", description: "Synthetic", enabled: true, actions: [],
    views: [{ ...JOBS_VIEW_EXAMPLE, draftAction: null }] });
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  const rejected = async (tool: string, args: object) => {
    const reply = await handleApi(client, { tool, body: JSON.stringify(args), retry: false });
    assert.equal(reply?.status, 200);
    assert.equal(reply.headers[HEADER_ERROR], "1");
    assert.deepEqual(reply.body, { error: { code: "INVALID_REQUEST", message: MESSAGE_NOT_ALLOWED } });
    assert.deepEqual(fake.calls, []);
  };
  await client.start();
  fake.calls.length = 0;
  for (const id of [undefined, 1, "missing", "malformed", "synth"]) {
    await rejected("dash_addon_jobs", { addon: id });
    await rejected("dash_addon_input", { addon: id, requestKey });
    await rejected("task", { ...start, addon: id });
  }
  for (const args of [{ extra: true }, { state: "unknown" }, { state: null }, { limit: 0 }, { limit: 201 }, { limit: "5" }, { limit: 2.5 }]) {
    await rejected("dash_addon_jobs", { addon, ...args });
  }
  await rejected("dash_addon_input", { addon, requestKey, action });
  for (const bad of [null, 12345678, "short", "a".repeat(65), "synthetic/0", "synthetic-0\n"]) {
    await rejected("dash_addon_input", { addon, requestKey: bad });
    await rejected("task", { ...start, requestKey: bad });
  }
  await rejected("dash_addon_input", { addon });
  for (const args of [undefined, null, [], "start", {}, { decision: "retry" }, { decision: true }, { decision: "start", extra: false }]) {
    await rejected("task", { ...start, args });
  }
  for (const args of [undefined, null, [], { decision: "start" }]) await rejected("task", { ...start, action: checkAction, args });
  for (const name of [undefined, null, draftAction, "missing_action"]) await rejected("task", { ...start, action: name });
  await rejected("task", { ...start, addon: "synth", action: "overview" });
  await rejected("task", { ...start, session: "extra" });
  await rejected("task", { addon, action, args: { decision: "start" } });
  await rejected("task_help", { addon, action, requestKey });

  fake.addons.find((item) => item.id === addon)!.enabled = false;
  await client.call("dash_meta", {});
  fake.calls.length = 0;
  await rejected("task", start);
  await rejected("dash_addon_jobs", { addon });
  await rejected("dash_addon_input", { addon, requestKey });
});

test("D6 5 all addon tools return 503 before the first metadata answer", async (t) => {
  const fake = fakeConduit({ jobs: true });
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  for (const [tool, args] of [
    ["task", start], ["task", { addon, action }], ["task_help", { addon, action }],
    ["dash_addon_jobs", { addon }], ["dash_addon_input", { addon, requestKey }],
  ] as const) {
    for (const retry of [false, true]) {
      const reply = await handleApi(client, { tool, body: JSON.stringify(args), retry });
      assert.equal(reply?.status, 503);
      assert.equal(reply.headers[HEADER_ERROR], "1");
      assert.deepEqual(reply.body, { error: { code: "UNAVAILABLE", message: "Conduit is not reachable" } });
    }
  }
  assert.deepEqual(fake.calls, []);
});

test("D6 5 proxy retry rechecks the addon after reconnecting with it disabled", async (t) => {
  const fake = fakeConduit({ jobs: true });
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  fake.down = true;
  assert.equal((await client.call("status", {})).ok, false);
  fake.addons.find((item) => item.id === addon)!.enabled = false;
  fake.down = false;
  fake.calls.length = 0;
  const reply = await handleApi(client, { tool: "task", body: JSON.stringify(start), retry: true });
  assert.equal(reply?.status, 200);
  assert.equal(reply.headers[HEADER_ERROR], "1");
  assert.deepEqual(reply.body, { error: { code: "INVALID_REQUEST", message: MESSAGE_NOT_ALLOWED } });
  assert.deepEqual(fake.calls, [{ tool: "dash_meta", args: {} }]);
  assert.equal(fake.jobs[0]!.state, "draft");
});

test("D5 2 each allowed jobs shape reaches the fake once", async (t) => {
  const fake = fakeConduit({ jobs: true });
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  for (const [tool, args] of [
    ["dash_addon_jobs", { addon }], ["dash_addon_jobs", { addon, state: "draft", limit: 5 }],
    ["dash_addon_input", { addon, requestKey }], ["task", start], ["task", { addon, action: checkAction, requestKey, args: {} }],
    ["task", { ...start, requestKey: "synthetic-1", args: { decision: "discard" } }],
    ...[undefined, draftAction, action, checkAction].map((name) => ["task_help", name === undefined ? { addon } : { addon, action: name }] as const),
  ] as const) {
    fake.calls.length = 0;
    const reply = await handleApi(client, { tool, body: JSON.stringify(args), retry: false });
    assert.equal(reply?.status, 200);
    assert.equal(reply.headers[HEADER_ERROR], undefined);
    assert.deepEqual(fake.calls, [{ tool, args }]);
  }
});

test("D5 2 the SDK and HTTP proxy pass the largest documented input response and keep the request bound", { timeout: 60_000 }, async (t) => {
  // Conduit config/config.schema.json caps maxAddonInputBytes at 64 MiB (2026-12-10).
  const bytes = 64 * 1024 * 1024;
  const base64Length = Math.ceil(bytes / 3) * 4;
  const source = http.createServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params?: { name?: string; protocolVersion?: string } };
    if (id === undefined) { res.writeHead(202).end(); return; }
    if (params?.name === "dash_addon_input") {
      // The SDK receives one Streamable HTTP SSE message, including the JSON-RPC envelope and the tool's JSON text block.
      const prefix = `event: message\ndata: {"jsonrpc":"2.0","id":${id},"result":{"content":[{"type":"text","text":"{\\"base64\\":\\"`;
      const tail = `==\\",\\"sha256\\":\\"${"9".repeat(64)}\\",\\"bytes\\":${bytes},\\"matches\\":true}"}]}}\n\n`;
      res.writeHead(200, { "content-type": "text/event-stream", "content-length": prefix.length + base64Length - 2 + tail.length });
      res.write(prefix);
      const block = "A".repeat(1024 * 1024);
      for (let remaining = base64Length - 2; remaining > 0; remaining -= block.length) res.write(block.slice(0, remaining));
      res.end(tail);
      return;
    }
    const meta = { addons: [{ id: addon, title: JOBS_ADDON_TITLE, views: [JOBS_VIEW_EXAMPLE] }], limits: { maxAddonInputBytes: bytes } };
    const result = method === "initialize" ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "synthetic", version: "1" } }
      : { content: [{ type: "text", text: JSON.stringify(meta) }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise<void>((resolve) => source.listen(0, "127.0.0.1", resolve));
  t.after(() => { source.closeAllConnections(); source.close(); });
  const port = (source.address() as { port: number }).port;
  const log = memoryLog();
  const client = new ConduitClient({ connect: sdkSessionFactory(new URL(`http://127.0.0.1:${port}/mcp`), "synthetic", { name: "d5", version: "1" }), timer: new ManualTimer(), log });
  t.after(() => client.close());
  await client.start();
  assert.equal(client.state().status, "ready");
  const server = await startServer({ port: 0, mode: "app", files: spyFiles(""), log, api: (req) => handleApi(client, req), pageToken: PAGE_TOKEN });
  t.after(() => server.close());
  const headers = apiHeaders(server.port);
  const reply = await fetch(`http://127.0.0.1:${server.port}/api/dash_addon_input`, { method: "POST", headers, body: JSON.stringify({ addon, requestKey }) });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get(HEADER_ERROR), null);
  const preview = await reply.json() as { base64: string; bytes: number; matches: boolean };
  assert.equal(preview.base64.length, base64Length);
  assert.ok(preview.base64.endsWith("AA=="));
  assert.equal(preview.bytes, bytes);
  assert.equal(preview.matches, true);
  const oversized = await request(server.port, { method: "POST", path: "/api/dash_addon_input", headers: { ...headers, "content-length": String(MAX_BODY_BYTES + 1) } });
  assert.equal(oversized.status, 413);
});

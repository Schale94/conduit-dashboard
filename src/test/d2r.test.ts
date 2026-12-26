/**
 * Fixes from a code review. One test per point, named `D2R <n>`.
 * Where no DOM is available the wiring in `app.ts` is checked on the source text. Synthetic data only. The numbers have gaps:
 * the points about a plugin's own views are not tested here. Point 1 is checked with the shell's synthetic test plugin.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADDON_TOOLS, handleApi, READ_TOOLS } from "../api.js";
import { Connection } from "../client/connection.js";
import type { LogAnswer } from "../client/types.js";
import { ConduitClient, MESSAGE_UNREADABLE, TransportFailure, type McpSession } from "../mcpClient.js";
import { readToolResult } from "../sdkSession.js";
import { DASH_CALLS_EXAMPLE, DASH_CONTEXTS_EXAMPLE, DASH_HOURS_EXAMPLE, DASH_META_EXAMPLE, DASH_RECORDS_EXAMPLE } from "./apiExamples.js";
import { NULLABLE_PATHS, shapeProblems, writeShapeProblems } from "./contract/shape.js";
import { fakeConduit, FAKE_LOCAL_DATE } from "./fakeConduit.js";
import { dashMeta } from "./fixtures.js";
import { PROBE_TOOL } from "./probe/server.js";
import { ManualTimer, memoryLog, probePluginSet } from "./stub.js";

/** The fields of a `dash_hours` answer test 11 reads. */
type HoursReport = { total: { blocks: unknown[]; blocksOmitted: number }; omitted: { sessions: number; clients: number }; bySession: { name: string | null }[] };

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const YESTERDAY = "2026-12-07";

// ---------- 1: a protocol failure of one tool is not UNAVAILABLE ----------

test("D2R 1: an answer that fails readToolResult is INTERNAL_ERROR with a fixed message; one call, no banner, no poll, no reconnect", async () => {
  let pluginCalls = 0;
  let opened = 0;
  const timer = new ManualTimer();
  const client = new ConduitClient({
    timer,
    log: memoryLog(),
    connect: async () => {
      opened++;
      const session: McpSession = {
        async callTool(tool) {
          if (tool === "dash_meta") return { ok: true, value: dashMeta() };
          pluginCalls++;
          // The fake answer: text that is not JSON, as a Conduit that cannot be read would send.
          return readToolResult({ content: [{ type: "text", text: "<html>not json</html>" }] });
        },
        // A plugin's read tool (the synthetic plugin's), routed while the session advertises it.
        async listTools() {
          return ["dash_meta", PROBE_TOOL];
        },
        async close() {},
      };
      return session;
    },
  });
  await client.start();
  const reply = await handleApi(client, { tool: PROBE_TOOL, body: "{}", retry: false }, probePluginSet());
  assert.ok(reply !== null);
  assert.equal(reply.status, 200, "not the 503 of a lost connection");
  assert.deepEqual(reply.body, { error: { code: "INTERNAL_ERROR", message: "Conduit gave an answer the dashboard cannot read" } });
  assert.equal(MESSAGE_UNREADABLE, "Conduit gave an answer the dashboard cannot read");
  assert.equal(pluginCalls, 1, "one call");
  assert.equal(opened, 1, "the session stays");
  assert.equal(client.state().status, "ready");
  assert.deepEqual(timer.delays(), [], "no reconnect timer");

  // The page: no banner, nothing to poll for.
  const conn = new Connection();
  const body = (reply.body as { error: { code: string; message: string } }).error;
  assert.equal(conn.note({ ok: false, error: body, configHash: null }), false, "no banner is drawn");
  assert.equal(conn.unavailable, null);
  assert.equal(conn.pollWanted, false, "no poll");
  assert.deepEqual(conn.recovered(false, "ext"), { redraw: false, toast: false }, "and nothing to recover");
  await client.close();
});

// ---------- 2: a successful answer ends the recovery; a changed banner message is a change ----------

test("D2R 2: any successful answer clears the memory of UNAVAILABLE and the poll; a new banner message redraws the banner", () => {
  const down = (message: string) => ({ ok: false as const, error: { code: "UNAVAILABLE", message }, configHash: null });
  const conn = new Connection();
  conn.noteMetaHash("a");
  assert.equal(conn.note(down("Conduit is not reachable")), true);
  assert.equal(conn.pollWanted, true);
  assert.equal(conn.note(down("Conduit is not reachable")), false, "the same message is not drawn again");
  // The message changes while the connection stays down.
  assert.equal(conn.note(down("Conduit has no dashboard client for this token")), true, "a new message redraws the banner");
  assert.equal(conn.unavailable?.message, "Conduit has no dashboard client for this token");
  // A successful answer of an ordinary call (not the recovery probe).
  assert.equal(conn.note({ ok: true, configHash: "a" }), true, "the banner goes");
  assert.equal(conn.pollWanted, false);
  assert.deepEqual(conn.recovered(false, "ext"), { redraw: false, toast: false }, "a later poll answer redraws nothing and says nothing");

  // The recovery's own dash_meta (a probe) keeps the memory for recovered().
  const probe = new Connection();
  probe.noteMetaHash("a");
  probe.note(down("x"));
  probe.note({ ok: true, configHash: "a" }, { probe: true });
  assert.deepEqual(probe.recovered(false, "records"), { redraw: true, toast: true });

  // The app wiring: the poll is cancelled when the connection is back, and the recovery's meta is the probe.
  const app = read("../../src/client/app.ts");
  const noteBody = app.slice(app.indexOf("function noteResult("), app.indexOf("/** Takes a `dash_meta` answer"));
  assert.match(noteBody, /if \(conn\.pollWanted\) schedulePoll\(\);\s*else cancelPoll\(\);/);
  assert.match(app, /function cancelPoll\(\): void \{[^}]*window\.clearTimeout\(pollHandle\)/);
  assert.match(app, /noteResult\("dash_meta", r, true\)/);
});

// ---------- 9: null only where the contract allows it ----------

test("D2R 9: shapeProblems accepts null only at the listed paths; the examples still pass against themselves", () => {
  const problems = (example: unknown, actual: unknown, name: string): string[] => {
    const out: string[] = [];
    shapeProblems(example, actual, name, out);
    return out;
  };
  for (const [name, ex] of [["dash_meta", DASH_META_EXAMPLE], ["dash_calls", DASH_CALLS_EXAMPLE], ["dash_contexts", DASH_CONTEXTS_EXAMPLE], ["dash_hours", DASH_HOURS_EXAMPLE], ["dash_records", DASH_RECORDS_EXAMPLE]] as const) {
    assert.deepEqual(problems(ex, clone(ex), name), [], `${name} example against itself`);
  }
  assert.ok(NULLABLE_PATHS.length > 0);

  // dash_hours: null on required fields, and a wrong type where the example holds null.
  const hours = clone(DASH_HOURS_EXAMPLE) as unknown as Record<string, unknown>;
  for (const k of ["total", "byCategory", "bySession", "byClient", "omitted", "excluded", "declared"]) {
    const h = clone(hours);
    h[k] = null;
    assert.notDeepEqual(problems(DASH_HOURS_EXAMPLE, h, "dash_hours"), [], `${k}: null is a problem`);
  }
  const named = clone(hours) as { byCategory: { name: unknown }[] };
  assert.equal(named.byCategory[0]?.name, null, "the example's first group has name null");
  (named.byCategory[0] as { name: unknown }).name = 7;
  assert.deepEqual(problems(DASH_HOURS_EXAMPLE, named, "dash_hours"), ["dash_hours/byCategory/0/name: number, expected string or null"]);
  (named.byCategory[0] as { name: unknown }).name = null;
  assert.deepEqual(problems(DASH_HOURS_EXAMPLE, named, "dash_hours"), [], "a null name is allowed");

  // dash_contexts sources and dash_meta write.
  const ctx = clone(DASH_CONTEXTS_EXAMPLE) as unknown as { items: { sources: Record<string, unknown>[] }[] };
  const rules = ctx.items[0]?.sources[0] as Record<string, unknown>;
  rules.trace = null;
  rules.ruleIds = null;
  assert.notDeepEqual(problems(DASH_CONTEXTS_EXAMPLE, ctx, "dash_contexts"), []);
  const meta = clone(DASH_META_EXAMPLE) as unknown as { kinds: { write: Record<string, unknown> | null }[] };
  const kind = meta.kinds.find((k) => k.write !== null && k.write.lifecycle !== null);
  assert.ok(kind?.write);
  kind.write.noun = null;
  // The example's first kind has write null, so dash_meta's kinds are checked through writeShapeProblems (D1R 6).
  assert.ok(writeShapeProblems(meta).some((p) => p.endsWith("/write/noun: null, expected string; the contract allows null only at the paths of NULLABLE_PATHS")), "write.noun null");
  kind.write.noun = "task";
  assert.deepEqual(writeShapeProblems(meta), []);
  kind.write.lifecycle = null;
  assert.deepEqual(writeShapeProblems(meta), [], "lifecycle may be null");
  kind.write.lifecycle = { field: null, initial: "open", closed: "done" };
  assert.ok(writeShapeProblems(meta).some((p) => p.endsWith("/write/lifecycle/field: null, expected string; the contract allows null only at the paths of NULLABLE_PATHS")), "a null inside a lifecycle");
});

// ---------- 10: the D1R 1 wiring check ----------

test("D2R 10: the wiring check of D1R 1 fails when recover() draws without asking recovered()", () => {
  const app = read("../../src/client/app.ts");
  const body = app.slice(app.indexOf("async function recover("), app.indexOf("async function retryNow("));
  const holds = (b: string): boolean => /if \(next\.redraw \|\| screen\) void render\(\);/.test(b) && b.match(/render\(\)/g)?.length === 1;
  assert.equal(holds(body), true);
  assert.equal(holds(body.replace("if (next.redraw || screen) void render();", "void render();")), false, "an unconditional redraw is caught");
  assert.equal(holds(body.replace("if (next.redraw || screen) void render();", "if (next.redraw || screen) void render();\n  void render();")), false, "a second redraw is caught");
  // The old assertions of D1R 1 over its local variables are gone.
  const d1r = read("../../src/test/d1r.test.ts");
  assert.doesNotMatch(d1r, /valuesBefore|the field values are the same/);
});

// ---------- 11: the fake follows Conduit ----------

test("D2R 11: the fake serves yesterday's lines in dash_calls, refuses today except for lte/gte, and omits blocks and groups on request", async () => {
  const fake = fakeConduit();
  const s = await fake.factory();
  const hours = (await s.callTool("dash_hours", { date: YESTERDAY })) as { ok: true; value: HoursReport };
  const calls = (await s.callTool("dash_calls", { date: YESTERDAY, limit: 500 })) as { ok: true; value: LogAnswer<{ session: string | null; client: string | null }> };
  assert.ok(hours.ok && calls.ok);
  assert.ok(calls.value.items.length > 0, "yesterday has lines");
  const callSessions = new Set(calls.value.items.map((l) => l.session).filter((x) => x !== null));
  for (const g of hours.value.bySession) if (g.name !== null) assert.ok(callSessions.has(g.name), `session ${g.name} has call lines`);
  const none = (await s.callTool("dash_calls", { date: "2026-12-01" })) as { ok: true; value: LogAnswer<unknown> };
  assert.equal(none.value.items.length, 0, "an older day has none");

  for (const op of ["eq", "in", "contains", "exists"]) {
    const r = await s.callTool("dash_records", { kind: "deadlines", where: [{ field: "due", op, value: { today: 0 } }] });
    assert.equal(r.ok ? "ok" : r.error.code, "INVALID_REQUEST", `today with ${op}`);
  }
  for (const op of ["lte", "gte"]) assert.equal((await s.callTool("dash_records", { kind: "deadlines", where: [{ field: "due", op, value: { today: 0 } }] })).ok, true, op);

  // The fake source: a non-finite duration is refused (the file check says `Number.isFinite(d)`), and the omission switch works.
  assert.match(read("../../src/test/fakeConduit.ts"), /typeof d !== "number" \|\| !Number\.isFinite\(d\)/);
  fake.hours.blocksOmitted = 1440;
  fake.hours.omitted = { sessions: 3, clients: 2 };
  const cut = (await s.callTool("dash_hours", { date: YESTERDAY })) as { ok: true; value: HoursReport };
  assert.deepEqual(cut.value.total.blocks, []);
  assert.equal(cut.value.total.blocksOmitted, 1440);
  assert.deepEqual(cut.value.omitted, { sessions: 3, clients: 2 });
  assert.ok(cut.value.bySession.length > 0, "only the total's blocks are left out");
  assert.equal(FAKE_LOCAL_DATE, "2026-12-08");
});

// ---------- 12: the contract test ----------

// dash_hours and dash_contexts belong to a plugin
// (the shell answers 404 for them, boundary.test.ts); the contract test covers only the tools the shell forwards.
test("D2R 12: the contract test calls no dash_hours or dash_contexts, and checks every read and addon tool the shell owns (except task)", () => {
  const c = read("../../src/test/contract/contract.test.ts");
  const called = new Set([...c.matchAll(/\b(?:call|callTool)\(\s*"([a-z_]+)"/g)].map((m) => m[1] as string));
  assert.ok(called.size > 0, "the call pattern finds the contract test's calls");
  for (const tool of ["dash_hours", "dash_contexts"]) assert.equal(called.has(tool), false, `${tool} is not called`);
  assert.doesNotMatch(c, /DASH_(HOURS|CONTEXTS)_EXAMPLE|gapMinutes/, "no dash_hours or dash_contexts shape check is left");
  const owned = new Set([...READ_TOOLS, ...ADDON_TOOLS]);
  for (const tool of called) assert.ok(owned.has(tool), `${tool} is a tool the shell forwards`);
  for (const tool of owned) if (tool !== "task") assert.ok(called.has(tool), `${tool} is checked`);
  assert.equal(called.has("task"), false, "no addon action is run");
});

// ---------- 13: the static D2 tests ----------

test("D2R 13: the call regex takes a call without a type argument; dash_hours is in the stub", () => {
  const re = /ctx\.call(?:<[^>]+>)?\("([a-z_]+)"/g;
  assert.deepEqual([...'await ctx.call("add_daily", {}); ctx.call<X>("get", {})'.matchAll(re)].map((m) => m[1]), ["add_daily", "get"]);
  assert.match(read("../../src/test/stub.ts"), /dash_hours: \{ ok: true/);
});

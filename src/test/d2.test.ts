/**
 * The fake Conduit's `dash_hours` and the contract check of its shape. Synthetic data only.
 * The Hours view and the routing of `dash_hours` through the dashboard belong to a plugin. This file tests this repository's test tooling: the fake
 * models a full Conduit, whose session advertises and answers `dash_hours` (the public shell must never forward it).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { READ_TOOLS } from "../api.js";
import { DASH_HOURS_EXAMPLE, DASH_HOURS_EXAMPLE_ARGS } from "./apiExamples.js";
import { shapeProblems } from "./contract/shape.js";
import { fakeConduit, FAKE_LOCAL_DATE, type FakeConduit } from "./fakeConduit.js";

const YESTERDAY = "2026-12-07";

/** The fields of a `dash_hours` answer these tests read (Conduit docs/DASHBOARD_API.md). */
type Declared = { state: string; kind?: string; items?: { id: string; hours: number | null }[]; more?: number };
type Block = { start: string; startLocal: string; endLocal: string; calls: number };
type Group = { name: string | null; calls: number; role?: string };
type HoursReport = {
  gapMinutes: number;
  log: string;
  partial: boolean;
  total: { ms: number; first: string | null; blocks: Block[] };
  excluded: { recovered: number; dashboard: number };
  skipped: number;
  byCategory: Group[];
  bySession: Group[];
  byClient: Group[];
  declared: Declared;
};

function example(): HoursReport {
  return JSON.parse(JSON.stringify(DASH_HOURS_EXAMPLE)) as HoursReport;
}

/** The fake Conduit and one MCP session on it; `api` answers as the session does. */
async function setup(): Promise<{ fake: FakeConduit; client: { close(): Promise<void> }; api: (tool: string, args: Record<string, unknown>) => Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string; details?: unknown } }> }> {
  const fake = fakeConduit();
  const session = await fake.factory();
  const api = async (tool: string, args: Record<string, unknown>) => {
    const r = await session.callTool(tool, args);
    return r.ok ? { ok: true, value: r.value } : { ok: false, error: r.error as { code: string; message: string; details?: unknown } };
  };
  return { fake, client: session, api };
}

async function hours(api: Awaited<ReturnType<typeof setup>>["api"], args: Record<string, unknown>): Promise<HoursReport> {
  const r = await api("dash_hours", args);
  assert.ok(r.ok, `dash_hours ${JSON.stringify(args)} answered ${JSON.stringify(r.error)}`);
  return r.value as HoursReport;
}

function shape(answer: unknown): string[] {
  const out: string[] = [];
  shapeProblems(DASH_HOURS_EXAMPLE, answer, "dash_hours", out);
  return out;
}

// ---------- 1: plumbing ----------

test("D2 1a: dash_hours is not a core read; the fake's answer has the documented shape and takes its arguments unchanged", async () => {
  assert.equal(READ_TOOLS.has("dash_hours"), false, "the shell never forwards it on its own");
  const { fake, client, api } = await setup();
  assert.deepEqual(DASH_HOURS_EXAMPLE_ARGS, { date: "2026-12-07" });
  assert.deepEqual(shape(DASH_HOURS_EXAMPLE), [], "the copied example passes its own check");
  for (const date of [FAKE_LOCAL_DATE, YESTERDAY, "2026-11-01"]) {
    const r = await api("dash_hours", { date });
    assert.equal(r.ok, true);
    assert.deepEqual(shape(r.value), [], `${date}: documented shape`);
  }
  assert.deepEqual(fake.calls.filter((c) => c.tool === "dash_hours").map((c) => c.args), [{ date: FAKE_LOCAL_DATE }, { date: YESTERDAY }, { date: "2026-11-01" }], "the arguments pass through unchanged");
  await client.close();
});

test("D2 1b: the contract check reads declared by its state (every state passes; a missing kind, items or a bad hours value is reported)", () => {
  const states: Declared[] = [
    { state: "not-configured" },
    { state: "none", kind: "daily" },
    { state: "blocked", kind: "daily" },
    { state: "unavailable", kind: "daily" },
    { state: "found", kind: "daily", items: [{ id: "y0001", hours: 2 }, { id: "y0002", hours: null }], more: 0 },
  ];
  for (const d of states) assert.deepEqual(shape({ ...example(), declared: d }), [], d.state);
  assert.deepEqual(shape({ ...example(), declared: { state: "none" } }), ["dash_hours/declared/kind: missing or not a string"]);
  assert.deepEqual(shape({ ...example(), declared: { state: "found", kind: "daily", more: 0 } }), ["dash_hours/declared/items: missing or not an array"]);
  assert.deepEqual(shape({ ...example(), declared: { state: "found", kind: "daily", items: [{ id: "y1", hours: "2" }], more: 0 } }), ["dash_hours/declared/items/0/hours: not a number or null"]);
  assert.deepEqual(shape({ ...example(), declared: { state: "guess" } }), ["dash_hours/declared/state: not one of the documented states"]);
});

test("D2 1c: fake date check and gapMinutes 1..240 as Conduit (INVALID_REQUEST with the path); the answer states the gap it used", async () => {
  const { client, api } = await setup();
  const code = async (args: Record<string, unknown>) => {
    const r = await api("dash_hours", args);
    return r.ok ? "ok" : `${r.error?.code} ${JSON.stringify(r.error?.details)}`;
  };
  assert.equal(await code({ date: "2026-12-09" }), 'INVALID_REQUEST [{"path":"/date","message":"must not be in the future"}]');
  assert.equal(await code({ date: "2025-11-02" }), 'INVALID_REQUEST [{"path":"/date","message":"must be within the last 400 days"}]');
  assert.equal(await code({ date: "2025-11-03" }), "ok", "exactly 400 days back is allowed");
  assert.equal(await code({ date: "2026-02-30" }), 'INVALID_REQUEST [{"path":"/date","message":"must be a valid date (YYYY-MM-DD)"}]');
  assert.equal(await code({ date: YESTERDAY, gapMinutes: 0 }), 'INVALID_REQUEST [{"path":"/gapMinutes","message":"must be >= 1"}]');
  assert.equal(await code({ date: YESTERDAY, gapMinutes: 241 }), 'INVALID_REQUEST [{"path":"/gapMinutes","message":"must be <= 240"}]');
  assert.equal(await code({ date: YESTERDAY, gapMinutes: 1.5 }), 'INVALID_REQUEST [{"path":"/gapMinutes","message":"must be integer"}]');
  assert.equal((await hours(api, { date: YESTERDAY })).gapMinutes, 15, "without gapMinutes: the config value");
  assert.equal((await hours(api, { date: YESTERDAY, gapMinutes: 1 })).gapMinutes, 1);
  assert.equal((await hours(api, { date: YESTERDAY, gapMinutes: 240 })).gapMinutes, 240);
  assert.equal((await hours(api, { date: YESTERDAY })).gapMinutes, 15, "the next call without it uses the config again");
  await client.close();
});

test("D2 1d: fake measure: midnight cut, gap join, exclusions by reason, skipped lines, the category of a session_start line, unknown client role, orders, log none", async () => {
  const { client, api } = await setup();
  const y = await hours(api, { date: YESTERDAY });
  assert.equal(y.log, "found");
  assert.equal(y.partial, false);
  assert.deepEqual(y.total.blocks.map((b) => `${b.startLocal}-${b.endLocal}/${b.calls}`), ["00:00-00:00/1", "07:57-08:20/4", "08:49-09:02/2", "12:52-13:30/5", "16:44-16:45/1"]);
  assert.equal(y.total.blocks[0]?.start, `${YESTERDAY}T00:00:00.000Z`, "a call that started before midnight is cut at 00:00");
  assert.deepEqual(y.excluded, { recovered: 1, dashboard: 1 });
  assert.equal(y.skipped, 2, "a category outside the config and a missing durationMs");
  assert.equal(y.byCategory.find((g) => g.name === "n8n")?.calls, 9, "the session_start line took its session's one category");
  assert.deepEqual(y.byClient.map((g) => [g.name, g.role]), [["claude-code", "model"], ["codex", "model"], ["old-client", "unknown"], ["claude-code-hook", "hook"]]);
  assert.deepEqual(y.byCategory.map((g) => g.name), ["n8n", "content", null], "ms desc, null last");
  assert.deepEqual(y.bySession.map((g) => g.name), [null, "sess-morning", "sess-afternoon", "sess-legacy"], "first asc (the midnight line has no session)");
  const wide = await hours(api, { date: YESTERDAY, gapMinutes: 240 });
  assert.equal(wide.total.blocks.length, 2, "a larger gap joins blocks");
  assert.ok(wide.total.ms > y.total.ms, "and changes the measured time of a past day (R6)");
  const none = await hours(api, { date: "2026-11-01" });
  assert.equal(none.log, "none");
  assert.equal(none.total.first, null);
  const t = await hours(api, { date: FAKE_LOCAL_DATE });
  assert.equal(t.partial, true);
  assert.deepEqual(t.excluded, { recovered: 1, dashboard: 2 });
  await client.close();
});

test("D2 1e: fake IO_ERROR has Conduit's fixed messages; every declared state, compareIds order, null hours and the cut at 20", async () => {
  const { fake, client, api } = await setup();
  fake.hours.ioError = "read";
  assert.deepEqual((await api("dash_hours", { date: YESTERDAY })).error, { code: "IO_ERROR", message: "reading the log failed" });
  fake.hours.ioError = "too-large";
  assert.deepEqual((await api("dash_hours", { date: YESTERDAY })).error, { code: "IO_ERROR", message: "a log file of this day is larger than the limit" });
  fake.hours.ioError = false;

  for (const mode of ["not-configured", "blocked", "unavailable"] as const) {
    fake.hours.declared = mode;
    assert.deepEqual((await hours(api, { date: YESTERDAY })).declared, mode === "not-configured" ? { state: mode } : { state: mode, kind: "daily" });
  }
  fake.hours.declared = "configured";
  assert.deepEqual((await hours(api, { date: "2026-12-05" })).declared, { state: "none", kind: "daily" });
  assert.deepEqual((await hours(api, { date: YESTERDAY })).declared, { state: "found", kind: "daily", items: [{ id: "y0002", hours: 2 }], more: 0 });

  const daily = fake.records.get("daily");
  assert.ok(daily !== undefined);
  const put = (id: string, hours: unknown) => daily.set(id, { record: { schemaVersion: 1, id, kind: "daily", date: "2026-12-04", hours }, hash: id });
  put("y10000", 1);
  put("y9999", -2);
  const two = (await hours(api, { date: "2026-12-04" })).declared;
  assert.deepEqual(two, { state: "found", kind: "daily", items: [{ id: "y9999", hours: null }, { id: "y10000", hours: 1 }], more: 0 }, "y9999 before y10000; a negative value is null");
  for (let i = 0; i < 23; i++) put(`y2${String(i).padStart(3, "0")}`, 0.5);
  const many = (await hours(api, { date: "2026-12-04" })).declared;
  assert.ok(many.state === "found" && many.items?.length === 20 && many.more === 5, "25 found: 20 listed, more 5");
  await client.close();
});

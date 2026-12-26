/**
 * Fixes from a code review. One test per point; some points only strengthened tests in other files (contract.test.ts,
 * mcpClient.test.ts, spike.test.ts), so the numbers have gaps. Synthetic data only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { handleApi, HEADER_CONFIG_HASH, type ApiReply } from "../api.js";
import { Connection } from "../client/connection.js";
import { buildArgs, formFor, initialState, RequestKeys, type FormSpec } from "../client/forms.js";
import type { Meta } from "../client/types.js";
import { ConduitClient, type ToolAnswer } from "../mcpClient.js";
import { DASH_META_EXAMPLE } from "./apiExamples.js";
import { EXAMPLE_WRITE, writeShapeProblems } from "./contract/shape.js";
import { fakeConduit } from "./fakeConduit.js";
import { META_HASH_B } from "./fixtures.js";
import { ManualTimer, memoryLog, stubSessions } from "./stub.js";

function meta(): Meta {
  return JSON.parse(JSON.stringify(DASH_META_EXAMPLE)) as Meta;
}

const fixedRandom = (seed = 7) => {
  let x = seed;
  return (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      out[i] = x & 0xff;
    }
    return out;
  };
};

/** What the browser's `callTool` makes of a dashboard API reply (`src/client/api.ts`). */
function asBrowserResult(r: ApiReply | null): { ok: boolean; value?: unknown; error?: { code: string; message: string }; configHash: string | null } {
  assert.ok(r !== null, "a known route");
  const body = r.body as { error?: { code: string; message: string } };
  const configHash = r.headers[HEADER_CONFIG_HASH] ?? null;
  return body !== null && typeof body === "object" && body.error !== undefined ? { ok: false, error: body.error, configHash } : { ok: true, value: r.body, configHash };
}

// ---------- 1: recovery never redraws an open form ----------

test("D1R 1: after UNAVAILABLE on submit, recovery keeps the open form: banner goes, no redraw, same field values and request key", async () => {
  const fake = fakeConduit();
  const timer = new ManualTimer();
  const client = new ConduitClient({ connect: fake.factory, timer, log: memoryLog() });
  await client.start();
  const api = async (tool: string, args: Record<string, unknown>) => asBrowserResult(await handleApi(client, { tool, body: JSON.stringify(args), retry: false }));

  // The page: meta loaded, a form open with input.
  const conn = new Connection();
  const first = await api("dash_meta", {});
  conn.note(first);
  conn.noteMetaHash((first.value as Meta).configHash);
  assert.deepEqual(conn.recovered(true, "form"), { redraw: true, toast: false }, "the first meta draws the page");
  conn.renderStarted();
  const spec = formFor(meta(), "add_deadline") as FormSpec;
  assert.ok(spec !== null);
  const state = initialState(spec);
  state["body:what"] = { text: "Check the digest", list: [], none: false, remove: false };
  state["body:due"] = { text: "2026-12-20", list: [], none: false, remove: false };
  const keys = new RequestKeys(fixedRandom(5));
  const built = buildArgs(spec, state);
  assert.ok(built.ok);
  const key = keys.keyFor(built.args);

  // Submit while Conduit is down: UNAVAILABLE, the banner shows.
  fake.down = true;
  const failed = await api("add_deadline", { ...built.args, requestKey: key });
  assert.equal(failed.error?.code, "UNAVAILABLE");
  assert.equal(conn.note(failed), true, "the banner is drawn");
  assert.notEqual(conn.unavailable, null);

  // Conduit answers again; the page's poll gets dash_meta.
  fake.down = false;
  await timer.fire();
  const again = await api("dash_meta", {});
  assert.equal(conn.note(again, { probe: true }), true, "the banner goes");
  assert.equal(conn.unavailable, null);
  assert.deepEqual(conn.recovered(false, "form"), { redraw: false, toast: true }, "an open form is not drawn again");

  // The wiring (D2R 10): the app draws again only when `recovered(...).redraw` is true, and tells it the current view.
  const app = readFileSync(fileURLToPath(new URL("../../src/client/app.ts", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const recoverBody = app.slice(app.indexOf("async function recover("), app.indexOf("async function retryNow("));
  assert.match(recoverBody, /noteResult\("dash_meta", r, true\)/, "the recovery's own dash_meta keeps the memory of UNAVAILABLE for recovered()");
  assert.match(recoverBody, /conn\.recovered\(first, parseHash\(window\.location\.hash\)\.view\)/, "recovery names the current view");
  assert.match(recoverBody, /if \(next\.redraw \|\| screen\) void render\(\);/, "a redraw only when recovered() says so (or an open plugin screen changed visibility)");
  assert.equal(recoverBody.match(/render\(\)/g)?.length, 1, "recover() has no other way to draw the view again");

  // The resubmit after recovery carries the kept key and is written once.
  const ok = await api("add_deadline", { ...built.args, requestKey: key });
  assert.equal(ok.ok, true);
  const retry = await api("add_deadline", { ...built.args, requestKey: key });
  assert.deepEqual(retry.value, ok.value, "a second submit with the kept key is the same write, not a duplicate");

  // Other views are drawn again as before.
  const other = new Connection();
  other.noteMetaHash("a");
  other.note({ ok: false, error: { code: "UNAVAILABLE", message: "x" }, configHash: null });
  assert.deepEqual(other.recovered(false, "records"), { redraw: true, toast: true });
  await client.close();
});

// ---------- 2: config changed is judged per page load ----------

test("D1R 2: config hash H1 then H2 shows the banner once; after a reload with H2 there is no banner", async () => {
  const stub = stubSessions();
  const timer = new ManualTimer();
  const client = new ConduitClient({ connect: stub.factory, timer, log: memoryLog() });
  await client.start();
  const api = async (tool: string) => asBrowserResult(await handleApi(client, { tool, body: "{}", retry: false }));
  async function loadPage(): Promise<Connection> {
    const conn = new Connection();
    const m = await api("dash_meta");
    assert.equal(conn.note(m), false);
    assert.equal(conn.noteMetaHash((m.value as { configHash: string }).configHash), false);
    return conn;
  }

  // Page 1 loads with H1.
  const page1 = await loadPage();
  assert.equal(page1.note(await api("status")), false);
  assert.equal(page1.configChanged, false);

  // Conduit restarts with H2.
  stub.control.callFailure = "session-gone";
  await client.call("status", {});
  stub.control.callFailure = null;
  stub.control.configHash = META_HASH_B;
  await timer.fire();
  assert.equal(page1.note(await api("status")), true, "the banner is drawn once");
  assert.equal(page1.configChanged, true);
  assert.equal(page1.note(await api("status")), false, "not rebuilt on every API call");
  assert.equal(page1.note(await api("dash_records")), false);

  // Reload: the new page starts from H2.
  const page2 = await loadPage();
  assert.equal(page2.note(await api("status")), false);
  assert.equal(page2.note(await api("dash_records")), false);
  assert.equal(page2.configChanged, false, "no banner after a reload with the new config");
  await client.close();
});

// ---------- 6: the fake follows Conduit; the contract checks kinds[].write ----------

test("D1R 6: fakeConduit truncates, sorts null last both ways, refuses eq today and an empty edit, answers no-ticket", async () => {
  const cut = await (await fakeConduit({ pageItems: 2 }).factory()).callTool("dash_records", { kind: "notes", limit: 5 });
  assert.ok(cut.ok);
  const v = cut.value as { items: unknown[]; total: number; truncated: boolean };
  assert.deepEqual([v.items.length, v.truncated, v.total], [2, true, 18]);

  const s = await fakeConduit().factory();
  const ordered = async (dir: string): Promise<(string | undefined)[]> => {
    const a = (await s.callTool("dash_records", { kind: "notes", order: [{ field: "date", dir }], limit: 50 })) as { ok: true; value: { items: { record: { date?: string } }[] } };
    return a.value.items.map((i) => i.record.date);
  };
  for (const dir of ["asc", "desc"]) {
    const dates = await ordered(dir);
    const firstMissing = dates.indexOf(undefined);
    assert.ok(firstMissing > 0, dir);
    assert.ok(dates.slice(firstMissing).every((d) => d === undefined), `${dir}: missing dates come last`);
  }

  const today = await s.callTool("dash_records", { kind: "deadlines", where: [{ field: "due", op: "eq", value: { today: 0 } }] });
  assert.equal(today.ok ? "ok" : today.error.code, "INVALID_REQUEST");
  assert.match(JSON.stringify(!today.ok && today.error.details), /\/where\/0/);
  const gte = await s.callTool("dash_records", { kind: "deadlines", where: [{ field: "due", op: "gte", value: { today: 0 } }] });
  assert.equal(gte.ok, true, "today stays allowed for gte and lte");

  const d = (await s.callTool("get", { kind: "deadlines", ids: ["d0001"] })) as { ok: true; value: { items: { hash: string }[] } };
  const hash = d.value.items[0]?.hash;
  const empty = await s.callTool("edit_deadline", { id: "d0001", expectedHash: hash, changes: {}, requestKey: "dash-emptyeditaaaaaa" });
  assert.deepEqual(empty.ok ? "ok" : [empty.error.code, empty.error.message], ["INVALID_REQUEST", "an edit needs at least one change or one field to remove"]);
  const added = (await s.callTool("add_deadline", { data: { what: "Synthetic", due: "2026-12-20" }, requestKey: "dash-noticketaaaaaaa" })) as ToolAnswer;
  assert.ok(added.ok);
  assert.deepEqual((added.value as { session: unknown }).session, { resolved: false, reason: "no-ticket" });
});

test("D1R 6: the contract shape check compares kinds[].write with an example kind whose write is not null", () => {
  assert.ok(EXAMPLE_WRITE !== null && typeof EXAMPLE_WRITE === "object", "the example has a kind with write");
  assert.deepEqual(writeShapeProblems(DASH_META_EXAMPLE), [], "the example itself fits");
  const broken = JSON.parse(JSON.stringify(DASH_META_EXAMPLE)) as { kinds: { write: Record<string, unknown> | null }[] };
  const k = broken.kinds.find((x) => x.write !== null);
  assert.ok(k?.write);
  k.write.tools = "add";
  delete k.write.noun;
  const problems = writeShapeProblems(broken);
  assert.ok(problems.some((p) => p.endsWith("/write/tools: string, expected array")), problems.join("; "));
  assert.ok(problems.some((p) => p.endsWith("/write/noun: missing")), problems.join("; "));
});

/**
 * The write tools through the dashboard's own API (in process, the fake Conduit): routes come from `dash_meta.kinds[].write`
 * (`<verb>_<noun>`), and Conduit's write answers and errors pass through unchanged for the form to map.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runDashboard } from "../run.js";
import { fakeConduit } from "./fakeConduit.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_ENV, request, spyFiles } from "./stub.js";

async function start(t: { after(fn: () => Promise<void>): void }) {
  const fake = fakeConduit();
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { CONDUIT_DASHBOARD_TEST_TOKEN: "fake-token-routes-test-000000", ...PAGE_ENV },
    makeFiles: () => spyFiles(JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: "CONDUIT_DASHBOARD_TEST_TOKEN" })),
    makeSessions: () => fake.factory,
    log: memoryLog(),
    timer: new ManualTimer(),
    portOverride: 0,
  });
  assert.ok(result.ok && result.client !== null);
  t.after(() => result.stop());
  await result.client.retry();
  const port = result.server.port;
  const post = async (tool: string, body: unknown) => {
    const r = await request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: JSON.stringify(body) });
    return { status: r.status, body: r.body === "" ? null : (JSON.parse(r.body) as Record<string, unknown>) };
  };
  return { fake, post };
}

test("F6 13.12 API: write routes are <verb>_<noun> of dash_meta; others are 404", async (t) => {
  const { post } = await start(t);
  for (const tool of ["add_task", "edit_deadline", "close_post", "add_handoff"]) {
    const r = await post(tool, {});
    assert.equal(r.status, 200, tool);
    assert.equal((r.body?.error as { code: string }).code, "INVALID_REQUEST", `${tool} reached the tool`);
  }
  for (const tool of ["add_tasks", "edit_daily", "close_metrics", "propose", "add_unknown"]) assert.equal((await post(tool, {})).status, 404, tool);
});

test("F6 13.12 API: add, edit with expectedHash, HASH_CONFLICT, KEY_MISMATCH and the same answer on a retry", async (t) => {
  const { post } = await start(t);
  const add = await post("add_post", { requestKey: "dash-aaaaaaaaaaaaaaaa", data: { title: "Synthetic post", plannedOn: "2026-12-20" } });
  assert.equal(add.status, 200);
  const result = add.body as { id: string; hash: string; derived: { kind: string }[]; closed: unknown[] };
  assert.equal(result.derived[0]?.kind, "deadlines", "the derived record comes back");
  assert.deepEqual(result.closed, []);
  // A retry with the same key and data gives the same answer and writes nothing new.
  assert.deepEqual((await post("add_post", { requestKey: "dash-aaaaaaaaaaaaaaaa", data: { title: "Synthetic post", plannedOn: "2026-12-20" } })).body, add.body);
  // The same key with other data is KEY_MISMATCH.
  const mismatch = await post("add_post", { requestKey: "dash-aaaaaaaaaaaaaaaa", data: { title: "Other", plannedOn: "2026-12-20" } });
  assert.equal((mismatch.body?.error as { code: string }).code, "KEY_MISMATCH");

  const edit = await post("edit_post", { requestKey: "dash-bbbbbbbbbbbbbbbb", id: result.id, expectedHash: result.hash, changes: { title: "Renamed" } });
  assert.equal(edit.status, 200);
  const stale = await post("edit_post", { requestKey: "dash-cccccccccccccccc", id: result.id, expectedHash: result.hash, changes: { title: "Again" } });
  assert.equal((stale.body?.error as { code: string }).code, "HASH_CONFLICT");

  const secret = await post("add_task", { requestKey: "dash-dddddddddddddddd", data: { title: "fake-secret-abcdefgh12" } });
  assert.deepEqual(secret.body?.error, { code: "SECRET", message: "a value looks like a secret (pattern fake-secret) at /data/title; it was not written", details: { path: "/data/title", patternId: "fake-secret" } });
});

test("F6 setup: examples/dashboard.config.json passes the dashboard's own config schema and names a variable, not a token", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(new URL("../../examples/dashboard.config.json", import.meta.url), "utf8");
  const { parseConfig } = await import("../config.js");
  const parsed = await parseConfig(text);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.error);
  assert.match(parsed.value.tokenEnv, /^[A-Z][A-Z0-9_]{0,63}$/);
});

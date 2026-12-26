/**
 * The bare core through the public entry, and the component sheet's module graph. The refusals and call counts of the bare core are
 * in `p6a1.test.ts` ("P6-B1 6 …"), the plugin's routes in `p6a0.test.ts` ("P6-A0 3", "P6-A0 4", "P6-A0 5").
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { assetTable } from "../assets.js";
import { defaultColumns, recordsQuery } from "../client/records.js";
import type { Meta } from "../client/types.js";
import { runDashboard } from "../run.js";
import { BARE_ADDON, BARE_KIND, FAKE_LOCAL_DATE, fakeConduit } from "./fakeConduit.js";
import { apiHeaders, ManualTimer, memoryLog, PAGE_ENV, request, spyFiles } from "./stub.js";

const TOKEN_ENV = "CONDUIT_DASHBOARD_TEST_TOKEN";
const CONFIG = JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: TOKEN_ENV });

test("P6-B1 7 bare core, one writable kind and an addon: sort and pages with the default columns and no order of their own, a close and an addon report through the public entry", async () => {
  const fake = fakeConduit({ bare: "one-kind", pageItems: 3 });
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { [TOKEN_ENV]: "fake-token-p6b1-test-000000000000", ...PAGE_ENV },
    makeFiles: () => spyFiles(CONFIG),
    makeSessions: () => fake.factory,
    log: memoryLog(),
    timer: new ManualTimer(),
    portOverride: 0,
    plugins: [],
  });
  assert.ok(result.ok, result.ok ? "" : result.error);
  try {
    await result.client?.retry();
    const port = result.server.port;
    const post = async (tool: string, args: unknown = {}) => {
      const r = await request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: JSON.stringify(args) });
      assert.equal(r.status, 200, tool);
      return JSON.parse(r.body) as Record<string, unknown>;
    };
    const meta = (await post("dash_meta")) as unknown as Meta;
    const kind = meta.kinds[0];
    assert.ok(kind !== undefined && kind.name === BARE_KIND);
    // Changed 2026-12-21: was ["id", "what", "due", "status", "post", "topic"] (id plus the first five scalars).
    assert.deepEqual(defaultColumns(kind), ["id", "what", "due", "status", "post", "topic", "who", "closedOn", "closeReason"]);

    type Page = { items: { record: { id: string; what: string }; hash: string }[]; total: number; truncated: boolean };
    const page = async (q: Record<string, unknown>) => (await post("dash_records", q)) as unknown as Page;
    const plain = recordsQuery({ kind: BARE_KIND, base: [], filters: [], sort: null, baseOrder: [], offset: 0 });
    assert.equal(Object.hasOwn(plain, "order"), false, "no order without a sort or a template");
    const first = await page({ ...plain });
    assert.deepEqual([first.items.length, first.total, first.truncated], [3, 9, true]);

    const sorted = (offset: number) => recordsQuery({ kind: BARE_KIND, base: [], filters: [], sort: { field: "what", dir: "asc" }, baseOrder: [], offset });
    const names: string[] = [];
    for (const offset of [0, 3, 6]) names.push(...(await page({ ...sorted(offset) })).items.map((i) => i.record.what));
    assert.equal(new Set(names).size, 9, "three pages, no row twice");
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "in the sorted order across pages");

    const open = (await post("get", { kind: BARE_KIND, ids: ["d0001"] })) as unknown as { items: { hash: string }[] };
    const closed = await post("close_deadline", { requestKey: "bare-core-close-0001", id: "d0001", expectedHash: open.items[0]?.hash });
    assert.equal(closed.id, "d0001");
    const after = (await post("get", { kind: BARE_KIND, ids: ["d0001"] })) as unknown as { items: { record: { status: string } }[] };
    assert.equal(after.items[0]?.record.status, "done");

    const report = await post("task", { addon: BARE_ADDON, action: "overview", args: { date: FAKE_LOCAL_DATE } });
    assert.equal(report.state, "ok", "the addon's report view runs");
  } finally {
    await result.stop();
  }
});

/** Every module the built page module reaches by relative static import. */
function moduleGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const name = queue.pop() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const text = readFileSync(fileURLToPath(new URL(`../public/${name}`, import.meta.url)), "utf8");
    for (const m of text.matchAll(/(?:^|[\s;])(?:import|export)\s[^"'`]*?from\s*["']\.\/([^"']+)["']/g)) queue.push(m[1] as string);
    for (const m of text.matchAll(/(?:^|[\s;])import\s*["']\.\/([^"']+)["']/g)) queue.push(m[1] as string);
  }
  return seen;
}

test("P6-B1 7 the component sheet shows shell components only: its module graph is shell modules of the sheet table, without the plugin bootstrap", () => {
  const list = readFileSync(fileURLToPath(new URL("../public/assets.json", import.meta.url)), "utf8");
  const sheet = new Set([...assetTable(list, "sheet").values()].map((e) => e.name));
  const graph = moduleGraph("components.js");
  assert.ok(graph.size > 5, "the graph was followed");
  for (const name of graph) assert.ok(sheet.has(name), `${name} is served in sheet mode`);
  for (const name of ["app.js", "plugins.js", "pluginBoot.js", "pluginState.js", "shellApiImpl.js"]) assert.equal(graph.has(name), false, `the sheet does not load ${name}`);
});

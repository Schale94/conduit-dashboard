/**
 * `npm run test:contract`: the real contract against a running Conduit, never part of `npm test`.
 *
 * It reads the dashboard config named by CONDUIT_DASHBOARD_CONFIG, takes the token from the variable the config names (the value is
 * never printed), connects with the real SDK client and compares the answers of the read tools with the shape of the examples copied
 * from Conduit's docs/DASHBOARD_API.md. It calls read tools only (`dash_meta`, `dash_records`, `dash_calls`, `status`, `get`,
 * `task_help`, `dash_addon_jobs` and `dash_addon_input`): it runs no addon action. Each call writes one call-log line as the dashboard
 * client. It covers only the tools the shell itself forwards: `dash_contexts` and `dash_hours` belong to a plugin,
 * the shell answers 404 for them (boundary.test.ts), and their contract belongs to that plugin's repository.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CONFIG_PATH_ENV, parseConfig, resolveToken } from "../../config.js";
import { createFiles } from "../../files.js";
import type { McpSession, ToolAnswer } from "../../mcpClient.js";
import { sdkSessionFactory } from "../../sdkSession.js";
import { DASH_CALLS_EXAMPLE, DASH_META_EXAMPLE, DASH_RECORDS_EXAMPLE } from "../apiExamples.js";
import type { JobList } from "../../client/jobs.js";
import { addonsShapeProblems, assertShape, EXAMPLE_WRITE, jobInputShapeProblems, jobsShapeProblems, taskHelpShapeProblems, writeShapeProblems } from "./shape.js";

let session: McpSession | null = null;

before(async () => {
  const configPath = process.env[CONFIG_PATH_ENV];
  if (configPath === undefined || configPath === "") throw new Error(`set ${CONFIG_PATH_ENV} to the dashboard config of the running Conduit`);
  const config = await parseConfig(await createFiles(configPath).readConfig());
  if (!config.ok) throw new Error(`config: ${config.error}`);
  const token = resolveToken(config.value, process.env);
  if (!token.ok) throw new Error(token.error);
  session = await sdkSessionFactory(new URL(config.value.conduitUrl), token.value, { name: "conduit-dashboard-contract", version: "0.0.0" })();
});

after(async () => {
  await session?.close();
});

async function call(tool: string, args: Record<string, unknown> = {}): Promise<unknown> {
  assert.ok(session !== null, "connected");
  const a: ToolAnswer = await session.callTool(tool, args);
  if (!a.ok) assert.fail(`${tool} answered ${a.error.code}: ${a.error.message}`);
  return a.value;
}

interface MetaLike {
  localDate: string;
  limits: { maxGetIds: number };
  kinds: { name: string; state: string; write: { noun: string; tools: string[] } | null }[];
}

test("F6 contract D1R 6: dash_meta answers in the documented shape (kinds[].write included), without token names or paths", async () => {
  const meta = await call("dash_meta");
  assertShape("dash_meta", DASH_META_EXAMPLE, meta);
  assert.ok(EXAMPLE_WRITE !== undefined, "the example has a kind with write");
  assert.deepEqual(writeShapeProblems(meta), [], "every kinds[].write answers in the documented shape");
  const text = JSON.stringify(meta);
  assert.doesNotMatch(text, /tokenEnv|CONDUIT_TOKEN|[A-Za-z]:\\\\|\/home\//, "no token name and no path");
  const m = meta as MetaLike;
  for (const k of m.kinds) if (k.write !== null) assert.ok(k.write.tools.every((t) => ["add", "edit", "close"].includes(t)), `${k.name}: write tools are verbs`);
});

test("F6 contract: dash_records, get, dash_calls and status answer in the documented shape", async () => {
  const m = (await call("dash_meta")) as MetaLike;
  const kind = m.kinds.find((k) => k.state === "ok");
  assert.ok(kind !== undefined, "at least one kind is loaded");
  const records = (await call("dash_records", { kind: kind.name, limit: 5 })) as { items: { record: { id: string } }[] };
  assertShape("dash_records", DASH_RECORDS_EXAMPLE, records);
  const ids = records.items.map((i) => i.record.id).slice(0, m.limits.maxGetIds);
  if (ids.length > 0) {
    const got = (await call("get", { kind: kind.name, ids })) as Record<string, unknown>;
    for (const key of ["blocked", "items", "notFound", "omitted"]) assert.ok(key in got, `get has ${key}`);
  }
  assertShape("dash_calls", DASH_CALLS_EXAMPLE, await call("dash_calls", { date: m.localDate, limit: 20 }));
  const status = (await call("status")) as Record<string, unknown>;
  for (const key of ["serverVersion", "kinds", "degraded", "connections", "warnings"]) assert.ok(key in status, `status has ${key}`);
});

test("F6 contract: an unknown kind is UNKNOWN_KIND and a future date is INVALID_REQUEST with the /date path", async () => {
  assert.ok(session !== null);
  const unknown = await session.callTool("dash_records", { kind: "no-such-kind-in-any-config" });
  assert.equal(unknown.ok ? "ok" : unknown.error.code, "UNKNOWN_KIND");
  const future = await session.callTool("dash_calls", { date: "2999-01-01" });
  assert.equal(future.ok ? "ok" : future.error.code, "INVALID_REQUEST");
  if (!future.ok) assert.match(JSON.stringify(future.error.details), /\/date/);
});

test("F8 contract D3 1: dash_meta.addons has the documented shape; with addon views enabled, task_help answers in the documented shape", async () => {
  const meta = (await call("dash_meta")) as { addons?: unknown };
  assert.ok(Array.isArray(meta.addons), "dash_meta has addons");
  assert.deepEqual(addonsShapeProblems(meta.addons), [], "every addon and view in the documented shape");
  const withViews = (meta.addons as { id: string; views: { action: string; type: string }[] }[]).filter((a) => a.views.length > 0);
  if (withViews.length === 0) {
    // Addons disabled (the first run of the live check): task and task_help are not offered to the dashboard, nothing more to check.
    console.log("dash_meta.addons has no addon with views: task_help not checked");
    return;
  }
  // Read only: task_help describes an action, it never runs one. `task` is not called here.
  const a = withViews[0]!;
  assert.deepEqual(taskHelpShapeProblems(await call("task_help", { addon: a.id }), false), [], "task_help({ addon })");
  const firstView = a.views[0]!;
  const firstHelp = await call("task_help", { addon: a.id, action: firstView.action });
  assert.deepEqual(taskHelpShapeProblems(firstHelp, true), [], "task_help({ addon, action })");
  for (const addon of withViews) {
    for (const view of addon.views) {
      if (view.type !== "upload") continue;
      const help = addon === a && view === firstView ? firstHelp : await call("task_help", { addon: addon.id, action: view.action });
      const name = `${addon.id}.${view.action}`;
      assert.deepEqual(taskHelpShapeProblems(help, true), [], `${name} task_help`);
      const upload = (help as { upload: unknown }).upload;
      assert.ok(upload !== null && typeof upload === "object", `${name} task_help includes an upload object`);
    }
  }
});

test("D5 7 jobs and an available draft input answer in the documented shape through read tools", async (t) => {
  assert.ok(session !== null, "connected");
  const meta = await call("dash_meta") as { addons: { id: string; views: { type: string }[] }[] };
  const addons = meta.addons.filter((addon) => addon.views.some((view) => view.type === "jobs"));
  if (addons.length === 0) return t.skip("dash_meta has no jobs view");
  let checkedInput = false;
  for (const { id: addon } of addons) {
    const list = await call("dash_addon_jobs", { addon, limit: 5 });
    assert.deepEqual(jobsShapeProblems(list), [], "dash_addon_jobs answers in the documented shape");
    const { items } = list as JobList;
    assert.ok(items.length <= 5, "dash_addon_jobs respects limit");
    const draft = items.find((job) => job.state === "draft");
    if (draft === undefined) continue;
    const input = await session.callTool("dash_addon_input", { addon, requestKey: draft.requestKey });
    if (!input.ok) assert.fail(`dash_addon_input answered ${input.error.code}`);
    assert.deepEqual(jobInputShapeProblems(input.value), [], "dash_addon_input answers in the documented shape");
    checkedInput = true;
  }
  if (!checkedInput) t.diagnostic("No draft in the limited jobs lists. The input shape was not checked.");
});

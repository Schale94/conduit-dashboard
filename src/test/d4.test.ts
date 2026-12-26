import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HEADER_ERROR, handleApi } from "../api.js";
import { addonSet, encodeBase64, findView, prepareView, runView, type CallFn, type ControlSpec } from "../client/addons.js";
import { LOCAL_TIMEOUT, readAnswer } from "../client/api.js";
import type { Meta } from "../client/types.js";
import { ConduitClient } from "../mcpClient.js";
import { MAX_BODY_BYTES } from "../server.js";
import { JOBS_VIEW_EXAMPLE, TASK_HELP_ACTION_EXAMPLE, UPLOAD_HELP_EXAMPLE, UPLOAD_VIEW_EXAMPLE } from "./apiExamples.js";
import { addonsShapeProblems, taskHelpShapeProblems } from "./contract/shape.js";
import { fakeConduit, syntheticUploadAddon } from "./fakeConduit.js";
import { ManualTimer, memoryLog } from "./stub.js";

test("D5 1 the sidebar and routes keep valid jobs views and the proxy refuses unsupported actions without a call", async (t) => {
  const fake = fakeConduit({ addons: false });
  const display = { type: "cards", cards: [{ label: "Value", pointer: "/value", format: "text" }] };
  const report = { id: "report_view", title: "Report", type: "report", action: "read_data", display };
  const upload = { id: "upload_view", title: "Upload", type: "upload", action: "import_data", display, accept: [".xlsx"] };
  const jobs = JOBS_VIEW_EXAMPLE;
  const { checkAction: _missing, ...malformed } = { ...jobs, id: "malformed_view", action: "start_malformed" };
  const other = { id: "other_view", title: "Other", type: "other", action: "other_action" };
  fake.addons.push(
    { id: "mixed", title: "Mixed views", description: "Synthetic.", version: "1.0.0", enabled: true, views: [report, upload, jobs, malformed, other], actions: [] },
    { id: "future", title: "Future views", description: "Synthetic.", version: "1.0.0", enabled: true, views: [malformed, other], actions: [] },
  );
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  const meta = client.meta() as Meta;
  assert.deepEqual(addonSet(meta).map(({ id, views }) => [id, views.map((view) => view.id)]), [["mixed", [report.id, upload.id, jobs.id]]]);
  const app = readFileSync(new URL("../../src/client/app.ts", import.meta.url), "utf8");
  assert.match(app, /const set = addonSet\(meta\);[\s\S]*?set\.map\(\(a\) =>[\s\S]*?a\.views\.map\(\(v\) => navItem/);
  assert.deepEqual(findView(meta, "mixed", report.id)?.view, report);
  assert.deepEqual(findView(meta, "mixed", upload.id)?.view, upload);
  assert.deepEqual(findView(meta, "mixed", jobs.id)?.view, jobs);

  fake.calls.length = 0;
  for (const addon of ["mixed", "future"]) {
    for (const view of [malformed, other]) {
      assert.equal(findView(meta, addon, view.id), null);
      const prepared = await prepareView(meta, { addon, viewId: view.id, values: [] }, async () => assert.fail("Unsupported view made a call"));
      assert.deepEqual(prepared, { kind: "not-found" });
      for (const tool of ["task", "task_help"]) {
        const reply = await handleApi(client, { tool, body: JSON.stringify({ addon, action: view.action }), retry: false });
        assert.equal(reply?.status, 200);
        assert.equal(reply.headers[HEADER_ERROR], "1");
        assert.deepEqual(reply.body, { error: { code: "INVALID_REQUEST", message: "unknown or not allowed action" } });
      }
    }
  }
  assert.deepEqual(fake.calls, []);
});

test("D4 2 the contract accepts upload and jobs views and checks their required fields", () => {
  const problems = (...views: unknown[]) => addonsShapeProblems([{ id: "sample", title: "Sample", version: "1.0.0", views }]);
  assert.deepEqual(problems(UPLOAD_VIEW_EXAMPLE, JOBS_VIEW_EXAMPLE), []);
  for (const accept of [undefined, [], Array(6).fill(".xlsx"), [1]]) {
    assert.match(problems({ ...UPLOAD_VIEW_EXAMPLE, accept }).join("\n"), /\/accept:/);
  }
  for (const field of ["action", "cost", "draftAction", "checkAction", "draft"]) {
    assert.match(problems({ ...JOBS_VIEW_EXAMPLE, [field]: undefined }).join("\n"), new RegExp(`/${field}:`));
  }
  assert.match(problems({ ...JOBS_VIEW_EXAMPLE, draft: [{ label: "Cost", pointer: "/cost", format: 1 }] }).join("\n"), /\/draft:/);
  assert.match(problems({ ...UPLOAD_VIEW_EXAMPLE, type: "other" }).join("\n"), /\/type:/);
});

test("D4 2 action help checks effect, upload and the types of optional external fields", () => {
  const read = TASK_HELP_ACTION_EXAMPLE;
  assert.deepEqual(taskHelpShapeProblems(read, true), []);
  const upload = UPLOAD_HELP_EXAMPLE;
  assert.deepEqual(taskHelpShapeProblems(upload, true), []);
  const start = { ...read, effect: "external-start", result: undefined, results: { accepted: {} }, starts: "draft_job", caps: {}, outputs: {}, requestKey: "Required for this action." };
  assert.deepEqual(taskHelpShapeProblems(start, true), []);
  for (const [field, value] of Object.entries({ effect: 0, upload: undefined, starts: [], checks: null, requestKey: 0, note: [], results: [], caps: [], outputs: [] })) {
    assert.match(taskHelpShapeProblems({ ...start, [field]: value }, true).join("\n"), new RegExp(`/${field}:`));
  }
  assert.deepEqual(taskHelpShapeProblems({ ...upload, upload: { argument: 5, maxBytes: "262144" } }, true), [
    "task_help/upload/argument: missing or not a string",
    "task_help/upload/maxBytes: missing or not a number",
  ]);
});

test("D4 3 chunked base64 matches Buffer for lengths zero through five and 300 KiB", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 24577, 300 * 1024]) {
    const bytes = randomBytes(length);
    assert.equal(encodeBase64(bytes), bytes.toString("base64"), `length ${length}`);
  }
});

test("D4 3 local validation reads once at most and checks the exact UTF-8 request size", async () => {
  const view = { action: "import_post", display: { type: "list", pointer: "/items" } } as const;
  const rules = { argument: "file", maxBytes: 1024 };
  let reads = 0;
  let sends = 0;
  const file = { size: rules.maxBytes, arrayBuffer: async () => { reads++; return new ArrayBuffer(rules.maxBytes); } };
  const call: CallFn = async (tool, args) => {
    assert.equal(tool, "task");
    assert.equal(Buffer.byteLength(JSON.stringify(args)), MAX_BODY_BYTES);
    sends++;
    return { ok: true, value: { items: [] } };
  };
  const controls: ControlSpec[] = [{ kind: "text", name: "post", label: "Post", maxLength: MAX_BODY_BYTES, required: true, pattern: null }];
  assert.equal((await runView("synthetic", view, controls, new Map(), call, { rules, file })).kind, "invalid");
  const sizeError = await runView("synthetic", view, [], new Map(), call, { rules, file: { ...file, size: rules.maxBytes + 1 } });
  assert.deepEqual(sizeError, { kind: "invalid-file", message: "The file is larger than 1 KiB" });
  assert.equal(reads, 0);
  const failedRead = await runView("synthetic", view, [], new Map(), call, { rules, file: { ...file, arrayBuffer: async () => { throw new Error("private OS message"); } } });
  assert.deepEqual(failedRead, { kind: "invalid-file", message: "The file could not be read" });
  const overhead = Buffer.byteLength(JSON.stringify({ addon: "synthetic", action: view.action, args: { post: "", file: Buffer.alloc(file.size).toString("base64") } }));
  const remaining = MAX_BODY_BYTES - overhead;
  const exact = "č".repeat(Math.floor(remaining / 2)) + "x".repeat(remaining % 2);
  const bodyError = await runView("synthetic", view, controls, new Map([["post", `${exact}x`]]), call, { rules, file });
  assert.deepEqual(bodyError, { kind: "invalid-file", message: "The file is too large to send" });
  assert.equal(reads, 1);
  assert.equal(sends, 0);
  assert.equal((await runView("synthetic", view, controls, new Map([["post", exact]]), call, { rules, file })).kind, "result");
  assert.equal(reads, 2);
  assert.equal(sends, 1);
});

test("D4 3 upload preparation is read-only and an import sends bytes once, keeping only control values in the hash", async (t) => {
  const fake = fakeConduit({ addons: false });
  fake.addons.push(syntheticUploadAddon());
  const client = new ConduitClient({ connect: fake.factory, timer: new ManualTimer(), log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  const call: CallFn = async (tool, args) => {
    const reply = await handleApi(client, { tool, body: JSON.stringify(args), retry: false });
    assert.ok(reply);
    return readAnswer(reply.status, reply.status < 400, reply.headers[HEADER_ERROR] === "1", reply.body, null);
  };
  const { addon, action, upload } = UPLOAD_HELP_EXAMPLE;
  const bytes = Uint8Array.of(0, 255, 13, 10, 7);
  const file = new File([bytes], "synthetic.xlsx");
  fake.calls.length = 0;
  const p = await prepareView(client.meta() as Meta, { addon, viewId: UPLOAD_VIEW_EXAMPLE.id, values: [["post", "p0001"], ["file", "ignored"]] }, call);
  assert.equal(p.kind, "ready");
  assert.deepEqual(p.upload, upload);
  assert.deepEqual([...p.values], [["post", "p0001"], ["window", ""]]);
  assert.deepEqual(fake.calls, [{ tool: "task_help", args: { addon, action } }]);
  const out = await runView(addon, p.view, p.controls, p.values, call, { rules: upload, file });
  assert.equal(out.kind, "result");
  assert.deepEqual(out.hashValues, [["post", "p0001"]]);
  assert.equal(out.model.type, "cards");
  assert.deepEqual(out.model.cards.find((c) => c.label === "Impressions")?.cell, { kind: "value", text: "1,234" });
  assert.deepEqual(fake.calls.slice(1), [{ tool: "task", args: { addon, action, args: { post: "p0001", file: Buffer.from(bytes).toString("base64") } } }]);

  for (const [sent, message] of [["", "file missing"], ["Zm9v\n", "not base64"], [Buffer.alloc(upload.maxBytes + 1).toString("base64"), "file too large"]] as const) {
    const rejected = await call("task", { addon, action, args: { file: sent } });
    assert.equal(rejected.ok, false);
    assert.deepEqual(rejected.error.details, [{ path: "/args/file", message }]);
    const shown = await runView(addon, p.view, p.controls, p.values, async () => rejected, { rules: upload, file });
    assert.equal(shown.kind, "error");
    assert.deepEqual(shown.error, { kind: "form", fields: new Map([["file", message]]), form: null });
  }
  for (const code of [LOCAL_TIMEOUT, "UNAVAILABLE"]) {
    let attempts = 0;
    const failure = await runView(addon, p.view, p.controls, p.values, async () => {
      attempts++;
      return { ok: false, error: { code, message: "Synthetic failure" } };
    }, { rules: upload, file });
    assert.equal(failure.kind, "error");
    assert.equal(failure.error.kind, code === LOCAL_TIMEOUT ? "timeout" : "unavailable");
    assert.equal(attempts, 1);
  }
});

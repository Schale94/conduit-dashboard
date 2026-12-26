import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ConduitClient, TransportFailure } from "../mcpClient.js";
import { handleApi, HEADER_ERROR } from "../api.js";
import { displayModel, formatCell, INTERNAL_TEXT } from "../client/addons.js";
import { callTool, readAnswer } from "../client/api.js";
import { Connection } from "../client/connection.js";
import type { AppContext } from "../client/context.js";
import { parseHash } from "../client/hash.js";
import { jobAnswer, jobGroups, jobImage } from "../client/jobs.js";
import { isJobsView, type Meta } from "../client/types.js";
import { JOBS_ADDON_ID as addon, JOBS_ADDON_TITLE, JOBS_LIST_EXAMPLE, JOBS_VIEW_EXAMPLE, JOB_INPUT_PNG } from "./apiExamples.js";
import { jobInputShapeProblems, jobsShapeProblems } from "./contract/shape.js";
import { fakeConduit } from "./fakeConduit.js";
import { ManualTimer, memoryLog } from "./stub.js";

/** Minimal elements for testing the route, card contents and interaction handlers without a browser dependency. */
class Element {
  attrs = new Map<string, string>();
  children: (Element | string)[] = [];
  listeners = new Map<string, (event: unknown) => void>();
  private classes = new Set<string>();
  classList = {
    add: (value: string) => this.classes.add(value),
    remove: (value: string) => this.classes.delete(value),
    contains: (value: string) => this.classes.has(value),
  };
  checked = false;
  disabled = false;
  hidden = false;
  src = "";
  constructor(readonly tag: string) {}
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  getAttribute(key: string) { return this.attrs.get(key) ?? null; }
  removeAttribute(key: string) { this.attrs.delete(key); }
  append(...children: (Element | string)[]) { this.children.push(...children); }
  appendChild(child: Element | string) { this.append(child); }
  get firstChild(): Element | string | null { return this.children[0] ?? null; }
  removeChild(child: Element | string) { this.children.splice(this.children.indexOf(child), 1); }
  set textContent(value: string) { this.children = [value]; }
  focus() {}
  replaceChildren(...children: (Element | string)[]) { this.children = children; }
  addEventListener(type: string, listener: (event: unknown) => void) { this.listeners.set(type, listener); }
  get text(): string { return this.children.map((child) => typeof child === "string" ? child : child.text).join(" "); }
  findAll(tag: string): Element[] {
    return [...(this.tag === tag ? [this] : []), ...this.children.flatMap((child) => typeof child === "string" ? [] : child.findAll(tag))];
  }
}

Object.assign(globalThis, { document: {
  createElement: (tag: string) => new Element(tag), createElementNS: (_ns: string, tag: string) => new Element(tag), createTextNode: (text: string) => text,
} });

async function setup(t: TestContext, pageItems?: number) {
  const fake = fakeConduit({ jobs: true, pageItems });
  const timer = new ManualTimer();
  let loseAnswer = false;
  const client = new ConduitClient({ connect: async () => {
    const session = await fake.factory();
    return { close: () => session.close(), async callTool(tool, args) {
      const answer = await session.callTool(tool, args);
      if (loseAnswer && tool === "task") {
        loseAnswer = false;
        throw new TransportFailure("network", "synthetic lost answer");
      }
      return answer;
    } };
  }, timer, log: memoryLog() });
  t.after(() => client.close());
  await client.start();
  fake.calls.length = 0;
  let leave = () => {};
  let reconnect = () => {};
  let dialog: Parameters<AppContext["panel"]["open"]>[0] | null = null;
  let closed: (() => void) | undefined;
  const messages: string[] = [];
  async function dispatch(tool: string, body: string, retry: boolean) {
    const reply = await handleApi(client, { tool, body, retry });
    assert.ok(reply);
    return reply;
  }
  const ctx = {
    meta: client.meta() as Meta,
    current: () => true,
    header() {},
    onLeave(cleanup: () => void) { leave = cleanup; },
    onReconnect(refresh: () => void) { reconnect = refresh; },
    panel: {
      open(content: NonNullable<typeof dialog>, _opener: unknown, onClose?: () => void) {
        closed?.();
        dialog = content;
        closed = onClose;
      },
      close() { dialog = null; closed?.(); closed = undefined; },
    },
    toasts: { show(message: string) { messages.push(message); } },
    async call<T>(tool: string, args: Record<string, unknown>, _opts?: { localTimeout?: boolean }) {
      const reply = await dispatch(tool, JSON.stringify(args), false);
      return readAnswer<T>(reply.status, reply.status < 400, reply.headers[HEADER_ERROR] === "1", reply.body, null);
    },
  };
  const root = new Element("main");
  const route = parseHash(`#/addon/${addon}/${JOBS_VIEW_EXAMPLE.id}`);
  assert.equal(route.view, "addon");
  const { renderAddon } = await import("../client/viewAddon.js");
  return { fake, root, ctx, messages, dispatch, timer, loseNextAnswer: () => { loseAnswer = true; },
    dialog: () => dialog, reconnect: () => reconnect(), leave: () => leave(),
    render: () => renderAddon(ctx as unknown as AppContext, root as unknown as HTMLElement, route) };
}

test("D5 3 the route loads jobs once, groups newest first, toggles discarded, and renders only the declared fields", async (t) => {
  const { fake, root, render } = await setup(t);
  await render();
  assert.deepEqual(fake.calls, [{ tool: "dash_addon_jobs", args: { addon } }]);
  assert.deepEqual(root.findAll("h2").map((node) => node.text), ["Drafts", "In progress", "Finished", "Other"]);
  assert.ok(root.text.indexOf("Drifting clouds") < root.text.indexOf("Changed image"));
  for (const shown of ["$0.1234", "Estimated cost", "Drafted", "Started", "Last changed", "Service job id", "synthetic-ref", "jobdemo-0123456789abcdef.mp4", "2048 bytes", "No",
    "Video saved.", "The estimate expired.", "The image could not be read at start; nothing was sent", "The image changed since the draft; nothing was sent",
    "The start is uncertain. Check the service's activity page before a new draft."]) assert.ok(root.text.includes(shown), shown);
  for (const omitted of ["synthetic-0", "9".repeat(64), "A stored answer from before K4."]) assert.ok(!root.text.includes(omitted), omitted);
  assert.doesNotMatch(root.text, /\bdiscarded\b.*\bdiscarded\b/s);
  const toggle = root.findAll("input")[0]!;
  toggle.checked = true;
  toggle.listeners.get("change")!({ target: toggle });
  assert.match(root.text, /\bdiscarded\b.*\bdiscarded\b/s);
  assert.equal(fake.calls.length, 1);
  const groups = jobGroups(fake.jobs, false);
  assert.deepEqual(groups.map((group) => group.jobs.map((job) => job.state)), [
    ["draft", "draft"], ["pending", "submitted"], ["done"], ["failed", "rejected", "refused", "refused", "refused", "uncertain", "rejected", "rejected"],
  ]);
});

test("D5 3 cut, empty and failed job lists have visible states", async (t) => {
  const cut = await setup(t, 1);
  const pending = cut.render();
  assert.equal(cut.root.findAll("div").some((node) => node.attrs.get("aria-busy") === "true"), true);
  await pending;
  assert.ok(cut.root.text.includes(`Showing the newest 1 of ${cut.fake.jobs.length} jobs. Older jobs, also paid ones, are not listed.`));
  assert.doesNotMatch(cut.root.text, /The list was shortened/);
  // A Conduit that sends no total: the earlier note.
  const noTotal = await setup(t, 1);
  const call = noTotal.ctx.call;
  noTotal.ctx.call = async <T>(tool: string, args: Record<string, unknown>) => {
    const r = await call<Record<string, unknown>>(tool, args);
    if (r.ok) delete r.value.total;
    return r as Awaited<ReturnType<typeof call<T>>>;
  };
  await noTotal.render();
  assert.match(noTotal.root.text, /The list was shortened\. Some jobs are missing\./);
  const empty = await setup(t);
  empty.fake.jobs.length = 0;
  await empty.render();
  assert.match(empty.root.text, /No jobs to show/);
  const failed = await setup(t);
  failed.fake.down = true;
  await failed.render();
  assert.match(failed.root.text, /Jobs could not be loaded/);
});

test("D5 3 USD and boolean work in every display and job answers follow their branch", async (t) => {
  const cell = (value: unknown, format: "usd" | "boolean") => formatCell({ found: true, value }, format);
  assert.deepEqual(cell(0.12, "usd"), { kind: "value", text: "$0.12" });
  assert.deepEqual(cell(0.12999, "usd"), { kind: "value", text: "$0.1299" });
  assert.deepEqual(cell(0.0000999, "usd"), { kind: "value", text: "<$0.0001" });
  assert.deepEqual(cell(0.1, "usd"), { kind: "value", text: "$0.10" });
  assert.deepEqual(cell("0.10", "usd"), { kind: "invalid" });
  assert.deepEqual(cell(true, "boolean"), { kind: "value", text: "Yes" });
  assert.deepEqual(cell(false, "boolean"), { kind: "value", text: "No" });
  assert.deepEqual(cell(1, "boolean"), { kind: "invalid" });
  const columns = [{ label: "USD", pointer: "/cost", format: "usd" }, { label: "Included", pointer: "/included", format: "boolean" }] as const;
  const table = displayModel({ type: "table", pointer: "", columns: [...columns] }, [{ cost: 0.12349, included: true }]);
  assert.ok(table.type === "table" && table.state === "rows");
  assert.deepEqual([...table.rows[0]!.values()], [{ kind: "value", text: "$0.1234" }, { kind: "value", text: "Yes" }]);
  const { fake } = await setup(t);
  const view = JOBS_VIEW_EXAMPLE;
  assert.ok(isJobsView(view));
  const accepted = fake.jobs.find((job) => job.answerOf === "accepted")!;
  assert.deepEqual(jobAnswer({ ...view, answers: { running: columns.slice() } }, { ...accepted, answerOf: "running", answer: { cost: 0.12, included: true } }), {
    type: "cards", cards: [{ label: "USD", cell: { kind: "value", text: "$0.12" } }, { label: "Included", cell: { kind: "value", text: "Yes" } }],
  });
  assert.equal(jobAnswer(view, { ...accepted, answerWithheld: true }), null);
  assert.equal(jobAnswer(view, { ...accepted, answerOf: undefined }), null);
});

function click(node: Element): void {
  if (!node.disabled) node.listeners.get("click")?.({ currentTarget: node });
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

test("D5 4 previews check matches and PNG, JPEG and WebP signatures", async () => {
  for (const [type, bytes] of [
    ["image/png", JOB_INPUT_PNG], ["image/jpeg", Buffer.from([255, 216, 255, 224])], ["image/webp", Buffer.from("RIFF1234WEBP")],
  ] as const) {
    const result = jobImage({ matches: true, base64: bytes.toString("base64"), type: "text/plain" });
    assert.ok(result.kind === "image");
    assert.equal(result.blob.type, type);
    assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), bytes);
  }
  assert.deepEqual(jobImage({ matches: false, base64: "invalid" }), { kind: "changed" });
  for (const value of [null, {}, { matches: true, base64: "!" }, { matches: true, base64: "R0lGODlh" },
    { matches: true, base64: Buffer.from("RIFF1234WAVE").toString("base64") }]) {
    assert.deepEqual(jobImage(value), { kind: "none" });
  }
});

test("D5 4 one preview call per card and blob URLs are revoked on replacement and departure", async (t) => {
  const { fake, root, render, leave } = await setup(t);
  await render();
  const [preview, changed] = root.findAll("button").filter((node) => node.text === "Show image");
  click(preview!);
  click(preview!);
  await settled();
  assert.deepEqual(fake.calls.slice(1), [{ tool: "dash_addon_input", args: { addon, requestKey: fake.jobs[0]!.requestKey } }]);
  const image = root.findAll("img")[0]!;
  assert.ok(image.src.startsWith("blob:"));
  assert.equal((await fetch(image.src)).headers.get("content-type"), "image/png");
  click(changed!);
  await settled();
  assert.match(root.text, /The image changed since the draft/);
  const toggle = root.findAll("input")[0]!;
  toggle.checked = true;
  toggle.listeners.get("change")!({ target: toggle });
  await assert.rejects(fetch(image.src));
  assert.match(root.text, /The image changed since the draft/);
  click(root.findAll("button").find((node) => node.text === "Show image")!);
  await settled();
  const next = root.findAll("img")[0]!;
  leave();
  await assert.rejects(fetch(next.src));
});

test("D5 4 a browser decode error shows No preview and revokes the blob URL", async (t) => {
  const { fake, root, render } = await setup(t);
  await render();
  click(root.findAll("button").find((node) => node.text === "Show image")!);
  await settled();
  const image = root.findAll("img")[0]!;
  image.listeners.get("error")!({ currentTarget: image });
  assert.match(root.text, /No preview/);
  assert.equal(root.findAll("img").length, 0);
  await assert.rejects(fetch(image.src));
  assert.equal(fake.calls.filter((call) => call.tool === "dash_addon_input").length, 1);
});

type JobPage = Awaited<ReturnType<typeof setup>>;

function dialogButton(page: JobPage, label: string): Element {
  const foot = page.dialog()?.foot as Element[] | undefined;
  const control = foot?.find((node) => node.text === label);
  assert.ok(control);
  return control;
}

function jobButton(page: JobPage, label: string): Element {
  const control = page.root.findAll("button").find((node) => node.text.trim() === label && !node.hidden);
  assert.ok(control);
  return control;
}

function jobCardText(page: JobPage, prompt: string): string {
  const card = page.root.findAll("section").find((node) => node.getAttribute("class") === "card job-card" && node.text.includes(prompt));
  assert.ok(card);
  return card.text;
}

function startRequest(requestKey: string) {
  return { addon, action: JOBS_VIEW_EXAMPLE.action, requestKey, args: { decision: "start" } };
}

function mockBrowserRequests(t: TestContext, page: JobPage, hash = "") {
  const pending = new Map<number, () => void>();
  let nextTimer = 0;
  Object.assign(globalThis, { window: {
    location: { hash },
    addEventListener() {},
    setTimeout: (callback: () => void) => { pending.set(++nextTimer, callback); return nextTimer; },
    clearTimeout: (id: number) => pending.delete(id),
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const network: { tool: string; args: Record<string, unknown>; retry: boolean }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const tool = url.slice("/api/".length);
    const body = String(init.body);
    const retry = new Headers(init.headers).get("x-dashboard-retry") === "1";
    network.push({ tool, args: JSON.parse(body), retry });
    const reply = await Promise.race([
      page.dispatch(tool, body, retry),
      new Promise<never>((_, reject) => {
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      }),
    ]);
    return Response.json(reply.body, { status: reply.status, headers: reply.headers });
  });
  return { network, expire: () => { assert.equal(pending.size, 1); pending.values().next().value!(); } };
}

function useBrowserApi(t: TestContext, page: JobPage) {
  const browser = mockBrowserRequests(t, page);
  const conn = new Connection();
  page.ctx.call = async <T>(tool: string, args: Record<string, unknown>, opts?: { localTimeout?: boolean }) => {
    const response = await callTool<T>(tool, args, opts);
    conn.note(response);
    return response;
  };
  return {
    ...browser, conn,
    async recover() {
      await page.timer.fire();
      const meta = await callTool("dash_meta", {}, { retry: true });
      assert.equal(meta.ok, true);
      conn.note(meta, { probe: true });
      assert.deepEqual(conn.recovered(false, "addon"), { redraw: false, toast: true });
      page.reconnect();
      await settled();
    },
  };
}

test("D5 5 cancel sends nothing and confirmation sends one start with all card buttons disabled", async (t) => {
  const page = await setup(t);
  const browser = useBrowserApi(t, page);
  await page.render();
  const generate = jobButton(page, "Generate");
  click(generate);
  assert.equal(page.dialog()?.title, `Generate with ${JOBS_ADDON_TITLE}?`);
  const body = page.dialog()?.body;
  assert.ok(body instanceof Element);
  assert.match(body.text, /\$0\.1234/);
  click(dialogButton(page, "Cancel"));
  assert.equal(page.dialog(), null);
  assert.deepEqual(browser.network.map(({ tool }) => tool), ["dash_addon_jobs"]);
  click(generate);
  const confirm = dialogButton(page, "Generate");
  const cardButtons = ["Show image", "Generate", "Discard"].map((label) => jobButton(page, label));
  click(confirm);
  assert.ok(cardButtons.every((node) => node.disabled));
  click(confirm);
  for (const control of cardButtons) click(control);
  await settled();
  const args = startRequest(page.fake.jobs[0]!.requestKey);
  assert.deepEqual(browser.network.slice(1), [{ tool: "task", args, retry: false }, { tool: "dash_addon_jobs", args: { addon }, retry: false }]);
  assert.deepEqual(page.fake.calls.filter(({ tool }) => tool === "task"), [{ tool: "task", args }]);
  assert.equal(page.fake.jobs[0]!.state, "submitted");
});

for (const failure of ["error", "local timeout", "UNAVAILABLE"] as const) {
  test(`D5 5 ${failure} reloads jobs and never repeats a start or sets retry`, async (t) => {
    const page = await setup(t);
    const browser = useBrowserApi(t, page);
    const job = page.fake.jobs[0]!;
    await page.render();
    if (failure === "error") page.fake.addonFault = "UPSTREAM";
    const finish = failure === "local timeout" ? page.fake.holdJobStart() : undefined;
    if (finish !== undefined) t.after(finish);
    if (failure === "UNAVAILABLE") page.loseNextAnswer();
    click(jobButton(page, "Generate"));
    click(dialogButton(page, "Generate"));
    await settled();
    if (failure === "local timeout") {
      browser.expire();
      await settled();
      assert.equal(browser.conn.pollWanted, false);
      assert.match(page.messages.join(), /No answer within 10 s/);
      assert.equal(job.state, "pending");
      assert.match(jobCardText(page, "Drifting clouds"), /The start is still running\. Refresh in a minute\./);
    }
    assert.deepEqual(browser.network.map(({ tool }) => tool), ["dash_addon_jobs", "task", "dash_addon_jobs"]);
    if (failure === "UNAVAILABLE") {
      assert.equal(browser.conn.pollWanted, true);
      assert.match(page.root.text, /Jobs could not be loaded/);
      await browser.recover();
      assert.deepEqual(browser.network.slice(3).map(({ tool, retry }) => [tool, retry]), [["dash_meta", true], ["dash_addon_jobs", false]]);
    }
    if (finish !== undefined) {
      finish();
      await settled();
      assert.equal(job.state, "submitted");
      assert.match(jobCardText(page, "Drifting clouds"), /The start is still running/);
      click(jobButton(page, "Refresh"));
      await settled();
      assert.deepEqual(browser.network[3], { tool: "dash_addon_jobs", args: { addon }, retry: false });
    }
    const args = startRequest(job.requestKey);
    assert.deepEqual(browser.network.filter(({ tool }) => tool === "task"), [{ tool: "task", args, retry: false }]);
    assert.deepEqual(page.fake.calls.filter(({ tool }) => tool === "task"), [{ tool: "task", args }]);
    assert.equal(job.state, failure === "error" ? "draft" : "submitted");
    assert.match(jobCardText(page, "Drifting clouds"), failure === "error" ? /draft/ : /Accepted by the service/);
  });
}

test("D5 5 a changed preview hides Generate for its card and closes any open confirmation", async (t) => {
  const page = await setup(t);
  await page.render();
  const generate = page.root.findAll("button").filter((node) => node.text === "Generate");
  const last = generate[1]!;
  click(page.root.findAll("button").filter((node) => node.text === "Show image")[1]!);
  click(last);
  const confirm = dialogButton(page, "Generate");
  await settled();
  assert.equal(last.hidden, true);
  assert.equal(generate[0]!.hidden, false);
  assert.equal(page.dialog(), null);
  click(confirm);
  assert.deepEqual(page.fake.calls.map(({ tool }) => tool), ["dash_addon_jobs", "dash_addon_input"]);
});

test("D5 5 Discard and Check send their exact shapes once on click and refresh the list", async (t) => {
  const page = await setup(t);
  const draft = page.fake.jobs.find((job) => job.state === "draft")!;
  const submitted = page.fake.jobs.find((job) => job.state === "submitted")!;
  await page.render();
  click(jobButton(page, "Discard"));
  assert.equal(page.dialog(), null);
  await settled();
  click(jobButton(page, "Check"));
  await settled();
  assert.deepEqual(page.fake.calls, [
    { tool: "dash_addon_jobs", args: { addon } },
    { tool: "task", args: { addon, action: JOBS_VIEW_EXAMPLE.action, requestKey: draft.requestKey, args: { decision: "discard" } } },
    { tool: "dash_addon_jobs", args: { addon } },
    { tool: "task", args: { addon, action: JOBS_VIEW_EXAMPLE.checkAction, requestKey: submitted.requestKey, args: {} } },
    { tool: "dash_addon_jobs", args: { addon } },
  ]);
  assert.equal(draft.state, "discarded");
  assert.equal(submitted.state, "done");
});

test("D6 3 Check shows the running cards until the next check or departure", async (t) => {
  const page = await setup(t);
  page.fake.jobCheck = "running";
  const submitted = page.fake.jobs.find((job) => job.state === "submitted")!;
  const before = structuredClone(submitted);
  await page.render();
  click(jobButton(page, "Check"));
  await settled();
  assert.match(page.root.text, /Still rendering\. Current progress/);
  assert.doesNotMatch(page.root.text, /Accepted by the service/);
  assert.deepEqual(submitted, before);
  click(jobButton(page, "Refresh"));
  await settled();
  assert.match(page.root.text, /Still rendering\. Current progress/);
  page.fake.addonFault = "UPSTREAM";
  click(jobButton(page, "Check"));
  await settled();
  assert.doesNotMatch(page.root.text, /Still rendering/);
  assert.match(page.root.text, /Accepted by the service/);
  page.fake.addonFault = null;
  click(jobButton(page, "Check"));
  await settled();
  assert.match(page.root.text, /Still rendering/);
  page.leave();
  page.root.replaceChildren();
  await page.render();
  assert.doesNotMatch(page.root.text, /Still rendering/);
  assert.match(page.root.text, /Accepted by the service/);
});

for (const kind of ["missing", "invalid"] as const) {
  test(`D6 4 ${kind} cost leaves only Cancel in the confirmation`, async (t) => {
    const page = await setup(t);
    const draft = page.fake.jobs[0]!.draft;
    if (kind === "missing") delete draft.cost;
    else draft.cost = "unknown";
    await page.render();
    click(jobButton(page, "Generate"));
    const dialog = page.dialog();
    assert.equal(dialog?.title, `Generate with ${JOBS_ADDON_TITLE}?`);
    assert.ok(dialog.body instanceof Element);
    assert.match(dialog.body.text, /The cost is unknown\./);
    assert.ok(Array.isArray(dialog.foot));
    assert.deepEqual(dialog.foot.map((node) => node.text), ["Cancel"]);
    click(dialogButton(page, "Cancel"));
    assert.equal(page.dialog(), null);
    assert.equal(page.fake.calls.some(({ tool }) => tool === "task"), false);
  });
}

test("D5 7 the jobs contract checks a limited list, optional fields and input without reporting values", async (t) => {
  const { fake, dispatch } = await setup(t);
  const list = await dispatch("dash_addon_jobs", JSON.stringify({ addon, limit: 5 }), false);
  assert.deepEqual(jobsShapeProblems(list.body), []);
  assert.deepEqual(jobsShapeProblems(JOBS_LIST_EXAMPLE), []);
  const draft = fake.jobs[0]!;
  const input = await dispatch("dash_addon_input", JSON.stringify({ addon, requestKey: draft.requestKey }), false);
  assert.deepEqual(jobInputShapeProblems(input.body), []);
  assert.deepEqual(jobInputShapeProblems({ ...(input.body as object), bytes: "opaque", matches: undefined }), [
    "dash_addon_input/bytes: string, expected number", "dash_addon_input/matches: missing",
  ]);
  assert.deepEqual(jobsShapeProblems({ truncated: false, items: [{ ...draft, state: "opaque", answerOf: "opaque", answer: [], file: { output: "opaque", name: "opaque", bytes: "opaque" } }] }), [
    "dash_addon_jobs/items/0/answer: array, expected object or null",
    "dash_addon_jobs/items/0/state: not one of the documented states",
    "dash_addon_jobs/items/0/answerOf: not one of the documented branches",
    "dash_addon_jobs/items/0/file/bytes: string, expected number",
  ]);
  assert.deepEqual(fake.calls, [
    { tool: "dash_addon_jobs", args: { addon, limit: 5 } },
    { tool: "dash_addon_input", args: { addon, requestKey: draft.requestKey } },
  ]);
});

test("D6 6 malformed job lists show a read error", async (t) => {
  const page = await setup(t);
  let value: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(value));
  page.ctx.call = callTool;
  Object.assign(globalThis, { window: { setTimeout, clearTimeout } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  for (const bad of [null, 1, [], {}, { items: {} }]) {
    value = bad;
    page.root.replaceChildren();
    await page.render();
    assert.match(page.root.text, /Jobs could not be read/);
  }
});

for (const part of ["item", "answer", "file"] as const) {
  test(`D6 6 a malformed ${part} shows a visible card read error`, async (t) => {
    const page = await setup(t);
    const valid = page.fake.jobs[0]!;
    const malformed = part === "item" ? null : { ...valid, [part]: part === "file" ? { name: 7 } : [] };
    page.ctx.call = async <T>() => ({ ok: true, value: { items: [malformed, valid], truncated: false } as T, configHash: null });
    await page.render();
    assert.match(page.root.text, /This job could not be read/);
    assert.match(page.root.text, /Drifting clouds/);
    assert.equal(page.root.findAll("button").filter((node) => node.text === "Generate").length, 1);
  });
}

for (const code of ["TIMEOUT", "UNAVAILABLE"] as const) {
  test(`D6 6 image preview can be retried after ${code}`, async (t) => {
    const page = await setup(t);
    const call = page.ctx.call;
    let attempts = 0;
    page.ctx.call = async <T>(tool: string, args: Record<string, unknown>, opts?: { localTimeout?: boolean }) => {
      if (tool === "dash_addon_input" && ++attempts === 1) return { ok: false, error: { code, message: "Synthetic preview failure" }, configHash: null };
      return call<T>(tool, args, opts);
    };
    await page.render();
    const show = jobButton(page, "Show image");
    click(show);
    await settled();
    assert.match(page.root.text, /No preview/);
    assert.equal(show.disabled, false);
    click(show);
    await settled();
    assert.equal(attempts, 2);
    assert.equal(page.root.findAll("img").length, 1);
    page.leave();
  });
}

test("D6 6 a task INTERNAL_ERROR displays the fixed message", async (t) => {
  const page = await setup(t);
  await page.render();
  page.fake.addonFault = "INTERNAL_ERROR";
  click(jobButton(page, "Discard"));
  await settled();
  assert.deepEqual(page.messages, [INTERNAL_TEXT]);
});

test("jobs: a card shows the service's job id only when there is one, and a submitted job says how to get its result", async (t) => {
  const { fake } = await setup(t);
  const { jobCard } = await import("../client/viewJobs.js");
  const view = JOBS_VIEW_EXAMPLE;
  assert.ok(isJobsView(view));
  const card = (state: string) => (jobCard(view, fake.jobs.find((job) => job.state === state)!) as unknown as Element).text;
  const hint = "Press Check until the job is done. The service may delete the result after a while.";
  assert.match(card("submitted"), /Service job id\s+synthetic-ref/);
  assert.ok(card("submitted").includes(hint));
  assert.match(card("done"), /Service job id\s+synthetic-ref/);
  assert.ok(!card("done").includes(hint));
  assert.ok(!card("draft").includes("Service job id"));
  assert.ok(!card("draft").includes(hint));
});

test("jobs: an output file that cannot be written has its own message; other internal errors keep the fixed one", async (t) => {
  for (const [message, shown] of [
    ["the output file cannot be written", "The output file could not be written. Check the output folder and free disk space (Conduit's log has the reason), then press Check again soon."],
    ["the output file cannot be written: C:/private", INTERNAL_TEXT],
  ] as const) {
    const page = await setup(t);
    const call = page.ctx.call;
    page.ctx.call = async <T>(tool: string, args: Record<string, unknown>, opts?: { localTimeout?: boolean }) =>
      tool === "task" ? { ok: false, error: { code: "INTERNAL_ERROR", message }, configHash: null } : call<T>(tool, args, opts);
    await page.render();
    click(jobButton(page, "Check"));
    await settled();
    assert.deepEqual(page.messages, [shown]);
  }
});

test("jobs: with more jobs than the page asks for, it says how many are shown", async (t) => {
  const page = await setup(t);
  const first = page.fake.jobs[0]!;
  while (page.fake.jobs.length < 50) page.fake.jobs.push({ ...structuredClone(first), requestKey: `synthetic-more-${page.fake.jobs.length}` });
  await page.render();
  assert.doesNotMatch(page.root.text, /Showing the newest|shortened/, "exactly 50: nothing is missing");
  page.fake.jobs.push({ ...structuredClone(first), requestKey: "synthetic-more-last" });
  const more = await setup(t);
  more.fake.jobs.splice(0, more.fake.jobs.length, ...structuredClone(page.fake.jobs));
  await more.render();
  assert.ok(more.root.text.includes("Showing the newest 50 of 51 jobs. Older jobs, also paid ones, are not listed."));
});

test("D6 6 USD truncates toward zero and labels a positive amount below the display precision", () => {
  const usd = (value: number) => formatCell({ found: true, value }, "usd");
  assert.deepEqual(usd(-0.12999), { kind: "value", text: "-$0.1299" });
  assert.deepEqual(usd(0.0000999), { kind: "value", text: "<$0.0001" });
  assert.deepEqual(usd(0.0001), { kind: "value", text: "$0.0001" });
  assert.deepEqual(usd(0), { kind: "value", text: "$0.00" });
});

test("D6 7 the real app recovers from UNAVAILABLE without retrying or repeating Start", async (t) => {
  const page = await setup(t);
  const app = new Element("div");
  Object.assign(document, { getElementById: (id: string) => id === "app" ? app : null, documentElement: new Element("html") });
  Object.assign(globalThis, { requestAnimationFrame: (draw: () => void) => draw() });
  t.after(() => {
    Reflect.deleteProperty(document, "getElementById");
    Reflect.deleteProperty(document, "documentElement");
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  });
  const { network } = mockBrowserRequests(t, page, `#/addon/${addon}/${JOBS_VIEW_EXAMPLE.id}`);
  const button = (root: Element, label: string) => {
    const node = root.findAll("button").find((control) => control.text.trim() === label);
    assert.ok(node, label);
    return node;
  };
  await import("../client/app.js");
  await settled();
  page.loseNextAnswer();
  click(button(app, "Generate"));
  const panel = app.findAll("aside")[0]!;
  assert.equal(panel.classList.contains("open"), true);
  click(button(panel, "Generate"));
  await settled();
  assert.match(app.text, /Jobs could not be loaded/);
  click(button(app, "Retry"));
  await settled();
  assert.match(app.text, /Connected to Conduit again/);
  assert.match(app.text, /Drifting clouds.*Accepted by the service/s);
  const args = startRequest(page.fake.jobs[0]!.requestKey);
  assert.deepEqual(network.map(({ tool, retry }) => [tool, retry]), [
    ["dash_meta", false], ["dash_addon_jobs", false], ["task", false], ["dash_addon_jobs", false],
    ["dash_meta", true], ["dash_addon_jobs", false],
  ]);
  assert.deepEqual(network.filter(({ tool }) => tool === "task"), [{ tool: "task", args, retry: false }]);
  assert.deepEqual(page.fake.calls.filter(({ tool }) => tool === "task"), [{ tool: "task", args }]);
});

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isAllowedAttr, makeEl, makeIcon, type DocLike, type ElementLike } from "../client/el.js";

const CLIENT = fileURLToPath(new URL("../../src/client/", import.meta.url));
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
// The shell's synthetic test plugins (the probe's client and CSS, the synthetic registration) are scanned as the shell's are.
const PROBE = fileURLToPath(new URL("../../src/test/probe/", import.meta.url));
const SYNTHETIC = fileURLToPath(new URL("../../src/test/shellPlugin.ts", import.meta.url));

/** A minimal DOM stand-in: records elements, attributes, listeners and text nodes. No parsing of any kind. */
interface FakeText {
  kind: "text";
  data: string;
}
interface FakeElement extends ElementLike {
  kind: "element";
  tag: string;
  ns: string | null;
  attrs: Map<string, string>;
  children: (FakeElement | FakeText)[];
  listeners: string[];
}

function fakeDoc(): DocLike & { created: string[] } {
  const created: string[] = [];
  const make = (tag: string, ns: string | null): FakeElement => {
    created.push(tag);
    const node: FakeElement = {
      kind: "element",
      tag,
      ns,
      attrs: new Map(),
      children: [],
      listeners: [],
      setAttribute(name, value) {
        node.attrs.set(name, value);
      },
      appendChild(child: never) {
        node.children.push(child as FakeElement | FakeText);
        return child;
      },
      addEventListener(type) {
        node.listeners.push(type);
      },
    };
    return node;
  };
  return {
    created,
    createElement: (tag) => make(tag, null),
    createElementNS: (ns, tag) => make(tag, ns),
    createTextNode: (data): FakeText => ({ kind: "text", data }),
  };
}

const SINKS: [string, RegExp][] = [
  ["innerHTML", /\binnerHTML\b/],
  ["outerHTML", /\bouterHTML\b/],
  ["insertAdjacentHTML", /\binsertAdjacentHTML\b/],
  ["document.write", /\bdocument\s*\.\s*write(ln)?\b/],
  ["eval", /\beval\s*\(/],
  ["new Function", /\bnew\s+Function\b/],
  ["DOMParser", /\bDOMParser\b/],
  ["createContextualFragment", /\bcreateContextualFragment\b/],
  ["srcdoc", /\bsrcdoc\b/],
  ["setTimeout with a string", /\bset(Timeout|Interval)\s*\(\s*["'`]/],
];

test("F6 13.10 static sink test: no HTML sink, eval or new Function in src/client/, the synthetic plugin clients or the pages", () => {
  const pluginFiles = [SYNTHETIC, ...["client", "public"].flatMap((d) => readdirSync(path.join(PROBE, d)).map((f) => path.join(PROBE, d, f)))];
  assert.ok(pluginFiles.some((f) => f.endsWith("index.ts")) && pluginFiles.some((f) => f.endsWith("probe.css")), "the synthetic plugin sources were found");
  const files = [...readdirSync(CLIENT).filter((f) => f.endsWith(".ts")).map((f) => path.join(CLIENT, f)), ...readdirSync(PUBLIC).map((f) => path.join(PUBLIC, f)), ...pluginFiles];
  assert.ok(files.length >= 10, "the client sources were found");
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const [name, re] of SINKS) assert.doesNotMatch(text, re, `${name} in ${path.basename(f)}`);
  }
  // The pages have no inline script, inline style or event attribute (the CSP allows none).
  for (const page of ["index.html", "components.html"]) {
    const html = readFileSync(path.join(PUBLIC, page), "utf8");
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${page}: inline script`);
    assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, `${page}: inline style or handler`);
  }
});

test("F6 13.10 element helper: record values with <script>, <img onerror> and entities render as text", () => {
  const doc = fakeDoc();
  const el = makeEl(doc);
  const hostile = ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "&lt;b&gt; &amp; &#x3C;svg onload=alert(1)&#x3E;", "\" onmouseover=\"alert(1)"];
  const node = el("td", { title: hostile[3] }, [hostile[0], el("span", {}, hostile[1]), hostile[2], 42]) as unknown as FakeElement;
  assert.deepEqual([...doc.created].sort(), ["span", "td"], "only the two requested elements were created");
  const texts = node.children.filter((c): c is FakeText => c.kind === "text").map((c) => c.data);
  assert.deepEqual(texts, [hostile[0], hostile[2], "42"]);
  const span = node.children.find((c): c is FakeElement => c.kind === "element");
  assert.deepEqual(span?.children, [{ kind: "text", data: hostile[1] }]);
  assert.equal(node.attrs.get("title"), hostile[3], "attribute values are set as data, unchanged");
});

test("F6 13.10 element helper: attribute allowlist, no on* attributes, hash links only, no dangerous tags", () => {
  const doc = fakeDoc();
  const el = makeEl(doc);
  for (const name of ["onclick", "onerror", "onload", "style", "src", "srcdoc", "formaction", "action", "xlink:href", "innerHTML"]) {
    assert.throws(() => el("div", { [name]: "x" }), /attribute not allowed/, name);
    assert.equal(isAllowedAttr(name), false, name);
  }
  for (const href of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,<script>", "https://evil.example", "//evil.example", " #x"]) {
    assert.throws(() => el("a", { href }), /hash link/, href);
  }
  assert.doesNotThrow(() => el("a", { href: "#/records/task?id=tsk-0001" }));
  for (const tag of ["script", "style", "iframe", "object", "embed", "link", "meta", "base", "template", "svg", "SCRIPT", "img onerror", "a b"]) {
    assert.throws(() => el(tag as "div"), /tag not allowed/, tag);
  }
  assert.throws(() => el("div", { title: { toString: () => "x" } as never }), /must be text/);
  // Listeners go through addEventListener, never through an attribute.
  const button = el("button", { type: "button", on: { click: () => undefined } }) as unknown as FakeElement;
  assert.deepEqual(button.listeners, ["click"]);
  assert.equal([...button.attrs.keys()].some((k) => k.startsWith("on")), false);
  // Booleans and empty values.
  const input = el("input", { disabled: true, required: false, value: null, "aria-invalid": "true", "data-row": 3 }) as unknown as FakeElement;
  assert.deepEqual([...input.attrs.entries()], [["disabled", ""], ["aria-invalid", "true"], ["data-row", "3"]]);
});

test("F6 13.10 icons are SVG built with createElementNS from path data", () => {
  const doc = fakeDoc();
  const icon = makeIcon(doc, { x: ["M6 6l12 12", "M18 6 6 18"] });
  const svg = icon("x") as unknown as FakeElement;
  assert.equal(svg.ns, "http://www.w3.org/2000/svg");
  assert.equal(svg.attrs.get("aria-hidden"), "true");
  assert.deepEqual(
    svg.children.map((c) => (c as FakeElement).attrs.get("d")),
    ["M6 6l12 12", "M18 6 6 18"],
  );
  assert.throws(() => icon("missing"), /unknown icon/);
});

// ---------- Keyboard focus after sort and paging ----------

/**
 * A small DOM with what a user click and a key press do in a browser: events go from the target up through its ancestors
 * (`currentTarget` set per node); `mousedown` focuses the nearest focusable ancestor; Enter (keydown) and Space (keyup) on a button
 * fire `click`; a disabled button gets no `click`; when the focused element leaves the document, focus falls to `body`.
 * Selectors: `[name]` and `[name="value"]` only.
 */
interface DomEvent {
  type: string;
  key?: string;
  target: DomNode | null;
  currentTarget: DomNode | null;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopped: boolean;
}

class DomText {
  parentNode: DomNode | null = null;
  constructor(readonly data: string) {}
}

class DomNode {
  parentNode: DomNode | null = null;
  readonly children: (DomNode | DomText)[] = [];
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, ((e: DomEvent) => void)[]>();
  constructor(readonly dom: Dom, readonly tag: string) {}
  get firstChild(): DomNode | DomText | null {
    return this.children[0] ?? null;
  }
  get isConnected(): boolean {
    let n: DomNode | null = this;
    while (n !== null && n !== this.dom.body) n = n.parentNode;
    return n === this.dom.body;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  addEventListener(type: string, fn: (e: DomEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  appendChild<T extends DomNode | DomText>(child: T): T {
    child.parentNode?.removeChild(child);
    this.children.push(child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends DomNode | DomText>(child: T): T {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentNode = null;
    this.dom.dropLostFocus();
    return child;
  }
  replaceChildren(...nodes: (DomNode | DomText)[]): void {
    for (const c of [...this.children]) this.removeChild(c);
    for (const n of nodes) this.appendChild(n);
  }
  matches(selector: string): boolean {
    const m = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
    if (m === null) throw new Error(`selector not supported by the test DOM: ${selector}`);
    const v = this.attrs.get(m[1] as string);
    return v !== undefined && (m[2] === undefined || v === m[2]);
  }
  closest(selector: string): DomNode | null {
    let n: DomNode | null = this;
    while (n !== null && !n.matches(selector)) n = n.parentNode;
    return n;
  }
  querySelectorAll(selector: string): DomNode[] {
    const out: DomNode[] = [];
    const walk = (n: DomNode): void => {
      for (const c of n.children) {
        if (!(c instanceof DomNode)) continue;
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  get focusable(): boolean {
    if (this.attrs.has("disabled")) return false;
    return ["button", "a", "input", "select", "textarea"].includes(this.tag) || this.attrs.has("tabindex");
  }
  focus(): void {
    if (this.focusable && this.isConnected) this.dom.activeElement = this;
  }
  /** Dispatch as the browser does for a trusted event, with the default action afterwards. */
  dispatchEvent(init: { type: string; key?: string }): void {
    const ev: DomEvent = {
      ...init,
      target: this,
      currentTarget: null,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
    };
    const button = this.closest("[data-test-tag-button]") ?? (this.tag === "button" ? this : null);
    if (init.type === "click" && button?.hasAttribute("disabled") === true) return;
    for (let n: DomNode | null = this; n !== null && !ev.stopped; n = n.parentNode) {
      ev.currentTarget = n;
      for (const fn of n.listeners.get(init.type) ?? []) fn(ev);
    }
    if (ev.defaultPrevented) return;
    if (init.type === "mousedown") {
      let n: DomNode | null = this;
      while (n !== null && !n.focusable) n = n.parentNode;
      if (n !== null) n.focus();
      else this.dom.activeElement = this.dom.body;
    }
    const activates = (init.type === "keydown" && init.key === "Enter") || (init.type === "keyup" && init.key === " ");
    if (activates && this.tag === "button") this.dispatchEvent({ type: "click" });
  }
}

class Dom {
  body: DomNode;
  activeElement: DomNode;
  constructor() {
    this.body = new DomNode(this, "body");
    this.activeElement = this.body;
  }
  /** A fresh, empty page (ui.js binds the document once, at its first import, so the tests share one Dom). */
  reset(): void {
    this.body = new DomNode(this, "body");
    this.activeElement = this.body;
  }
  createElement(tag: string): DomNode {
    return new DomNode(this, tag);
  }
  createElementNS(_ns: string, tag: string): DomNode {
    return new DomNode(this, tag);
  }
  createTextNode(data: string): DomText {
    return new DomText(data);
  }
  dropLostFocus(): void {
    if (!this.activeElement.isConnected) this.activeElement = this.body;
  }
}

/** A user click: mousedown (focus), mouseup, click. */
function userClick(n: DomNode): void {
  n.dispatchEvent({ type: "mousedown" });
  n.dispatchEvent({ type: "mouseup" });
  n.dispatchEvent({ type: "click" });
}

/** A user key press on the focused element. */
function userKey(dom: Dom, key: string): void {
  dom.activeElement.dispatchEvent({ type: "keydown", key });
  dom.activeElement.dispatchEvent({ type: "keyup", key });
}

/** A gate the test opens: the answer of the re-render's call arrives only then. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

/**
 * The records table as the app draws it: the real `table()` and `pager()` of ui.ts inside a content region, a change of the
 * address that is handled after the click (as `hashchange` is), the content cleared and drawn again once the answer arrives, with
 * the same `focusKeeper` the app's hashchange listener uses.
 */
const DOM = new Dom();

async function recordsPage() {
  const dom = DOM;
  dom.reset();
  Object.assign(globalThis, { document: dom });
  const ui = await import("../client/ui.js");
  const { focusKeeper } = await import("../client/focusKeep.js");
  const content = dom.body.appendChild(dom.createElement("div"));
  content.setAttribute("id", "main");
  content.setAttribute("tabindex", "-1");
  const focus = focusKeeper(dom as never, content as never);
  const PAGE = 2;
  const ALL = ["a", "b", "c", "d", "e"].map((t, i) => ({ id: `tsk-000${i + 1}`, title: t }));
  const state = { sort: { key: "id", dir: "asc" as "asc" | "desc" }, offset: 0 };
  let answer = gate();
  let changes: Promise<void>[] = [];
  let current = 0;
  const draw = (): void => {
    const rows = [...ALL].sort((x, y) => (x[state.sort.key as "id"] < y[state.sort.key as "id"] ? -1 : 1) * (state.sort.dir === "asc" ? 1 : -1)).slice(state.offset, state.offset + PAGE);
    content.replaceChildren(
      ui.table({
        caption: "task records",
        columns: [{ key: "id", label: "id", sortable: true }, { key: "title", label: "title", sortable: true }],
        rows,
        sort: state.sort,
        onSort: (key) => navigate({ sort: { key, dir: state.sort.key === key && state.sort.dir === "asc" ? "desc" : "asc" }, offset: 0 }),
      }) as unknown as DomNode,
      ui.pager({
        from: state.offset + 1,
        to: state.offset + rows.length,
        total: ALL.length,
        onPrev: state.offset > 0 ? () => navigate({ offset: state.offset - PAGE }) : null,
        onNext: state.offset + PAGE < ALL.length ? () => navigate({ offset: state.offset + PAGE }) : null,
      }) as unknown as DomNode,
    );
  };
  /** What the app does on a change inside the same page: a later task runs the render with focus kept. */
  const navigate = (patch: Partial<typeof state>): void => {
    const next = { ...state, ...patch };
    const mine = ++current;
    const thisAnswer = answer;
    changes.push(
      Promise.resolve().then(() =>
        focus.change(async () => {
          content.replaceChildren(dom.createElement("p"));
          await thisAnswer.wait;
          if (mine !== current) return false;
          Object.assign(state, next);
          draw();
          return true;
        }),
      ),
    );
  };
  draw();
  return {
    dom,
    content,
    keyed: (key: string): DomNode => {
      const n = content.querySelectorAll(`[data-focus-key="${key}"]`)[0];
      assert.ok(n !== undefined, `a control with focus key ${key}`);
      return n;
    },
    /** Lets the queued change start (the content is cleared), then answers and waits until it is drawn. */
    async settle(): Promise<void> {
      await Promise.resolve();
      await Promise.resolve();
      answer.open();
      await Promise.all(changes);
      changes = [];
      answer = gate();
    },
    async cleared(): Promise<void> {
      await Promise.resolve();
      await Promise.resolve();
    },
    get state() {
      return state;
    },
  };
}

test("sort: after a real click on a column's sort button, focus returns to that column's new sort button", async (t) => {
  const page = await recordsPage();
  const before = page.keyed("sort:title");
  userClick(before);
  assert.equal(page.dom.activeElement, before, "the click focused the button, as a browser does");
  await page.cleared();
  assert.equal(page.dom.activeElement, page.dom.body, "while the page is drawn again the old button is gone and focus is on body");
  await page.settle();
  assert.deepEqual(page.state.sort, { key: "title", dir: "asc" });
  const after = page.keyed("sort:title");
  assert.notEqual(after, before, "the button was replaced");
  assert.equal(page.dom.activeElement, after, "focus is on the same column's new sort button");
  // Enter on it sorts again (descending) and keeps focus on the same column.
  userKey(page.dom, "Enter");
  await page.settle();
  assert.deepEqual(page.state.sort, { key: "title", dir: "desc" });
  assert.equal(page.dom.activeElement, page.keyed("sort:title"));
});

test("pager: Space on Next keeps focus on Next; on the last page (Next disabled) focus goes to Previous", async (t) => {
  const page = await recordsPage();
  page.keyed("pager:next").focus();
  userKey(page.dom, " ");
  await page.settle();
  assert.equal(page.state.offset, 2);
  assert.equal(page.dom.activeElement, page.keyed("pager:next"), "page 2: focus on the new Next button");
  userKey(page.dom, " ");
  await page.settle();
  assert.equal(page.state.offset, 4);
  assert.ok(page.keyed("pager:next").hasAttribute("disabled"), "last page: Next is disabled");
  assert.equal(page.dom.activeElement, page.keyed("pager:prev"), "focus on the nearest pager control, Previous");
  userClick(page.keyed("pager:prev"));
  await page.settle();
  assert.equal(page.state.offset, 2);
  assert.equal(page.dom.activeElement, page.keyed("pager:prev"), "a click on Previous keeps focus on Previous");
});

test("focus the user moved during the load is kept; a superseded render passes its key on; no keyed control falls back to the content", async (t) => {
  const page = await recordsPage();
  userClick(page.keyed("sort:id"));
  await page.cleared();
  const elsewhere = page.dom.body.appendChild(page.dom.createElement("button"));
  userClick(elsewhere);
  await page.settle();
  assert.equal(page.dom.activeElement, elsewhere, "the user's new focus is not taken away");

  // Two changes in a row (Enter while the first is loading, focus already on body): the first drawing is superseded; the key read
  // before it carries over, so focus still returns to Next.
  userClick(page.keyed("pager:next"));
  userKey(page.dom, "Enter");
  await page.settle();
  assert.equal(page.state.offset, 2, "only the later change was drawn");
  assert.equal(page.dom.activeElement, page.keyed("pager:next"));

  // A re-render without any keyed control (an error state): focus goes to the content region, not body.
  const { restoreFocus } = await import("../client/focusKeep.js");
  page.content.replaceChildren(page.dom.createElement("p"));
  assert.equal(page.dom.activeElement, page.dom.body);
  assert.equal(restoreFocus(page.dom as never, page.content as never, "pager:next"), page.content);
  assert.equal(page.dom.activeElement, page.content);
  assert.equal(restoreFocus(page.dom as never, page.content as never, null), null, "no key: nothing is moved");
});

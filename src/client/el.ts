/**
 * The element helper. Every node of the UI is built here with `createElement`, text nodes and
 * `setAttribute` for a fixed attribute allowlist. Icons are SVG built with `createElementNS` from path data in code.
 * No HTML string is ever parsed. The document is passed in, so tests run it with a minimal node stand-in.
 */

/** The part of `Document` the helper uses. */
export interface DocLike {
  createElement(tag: string): ElementLike;
  createElementNS(ns: string, tag: string): ElementLike;
  createTextNode(text: string): unknown;
}

/** The part of `Element` the helper uses. */
export interface ElementLike {
  setAttribute(name: string, value: string): void;
  appendChild(child: never): unknown;
  addEventListener(type: string, listener: (e: never) => void): void;
}

export type AttrValue = string | number | boolean | null | undefined;
export type Handlers = Record<string, (e: Event) => void>;
/** Attribute values by name; the key `on` holds event listeners, which are added with addEventListener, never as attributes. */
export type Attrs = { [name: string]: AttrValue | Handlers | undefined; on?: Handlers | undefined };
export type Child = ElementLike | Node | string | number | null | undefined | false | readonly Child[];

/** Attributes the helper sets. `aria-*` and `data-*` are allowed as well; `on*` attributes never are. */
const ALLOWED_ATTRS: ReadonlySet<string> = new Set([
  "id", "class", "role", "tabindex", "title", "lang", "dir", "hidden",
  "type", "name", "value", "placeholder", "for", "href", "disabled", "checked", "selected", "readonly", "required",
  "min", "max", "step", "minlength", "maxlength", "pattern", "autocomplete", "spellcheck", "inputmode", "rows",
  "colspan", "rowspan", "scope", "datetime", "open", "novalidate", "alt",
]);

/** Tags the helper never creates: anything that runs, loads or styles content. */
const FORBIDDEN_TAGS: ReadonlySet<string> = new Set(["script", "style", "iframe", "frame", "object", "embed", "link", "meta", "base", "template", "svg", "math"]);

const TAG = /^[a-z][a-z0-9-]*$/;
const SAFE_ATTR = /^(aria|data)-[a-z][a-z0-9-]*$/;

export function isAllowedAttr(name: string): boolean {
  return ALLOWED_ATTRS.has(name) || SAFE_ATTR.test(name);
}

function setAttrs(node: ElementLike, attrs: Attrs | undefined): void {
  if (attrs === undefined) return;
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "on") continue;
    if (!isAllowedAttr(name)) throw new Error(`attribute not allowed: ${name}`);
    if (value === undefined || value === null || value === false) continue;
    if (typeof value === "object" || typeof value === "function") throw new Error(`attribute value must be text: ${name}`);
    const text = value === true ? "" : String(value);
    // Links are in-app hash links only: no javascript:, data: or other schemes.
    if (name === "href" && !text.startsWith("#")) throw new Error("href must be a hash link");
    node.setAttribute(name, text);
  }
  const on = attrs.on;
  if (on !== undefined) for (const [type, fn] of Object.entries(on)) node.addEventListener(type, fn as (e: never) => void);
}

function append(doc: DocLike, node: ElementLike, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child as readonly Child[]) append(doc, node, c);
    return;
  }
  if (typeof child === "string" || typeof child === "number") {
    node.appendChild(doc.createTextNode(String(child)) as never);
    return;
  }
  node.appendChild(child as never);
}

export type El = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs, children?: Child) => HTMLElementTagNameMap[K];

/** Makes `el(tag, attrs, children)` for one document. Strings and numbers become text nodes, never markup. */
export function makeEl(doc: DocLike): El {
  return ((tag: string, attrs?: Attrs, children?: Child) => {
    if (!TAG.test(tag) || FORBIDDEN_TAGS.has(tag)) throw new Error(`tag not allowed: ${tag}`);
    const node = doc.createElement(tag);
    setAttrs(node, attrs);
    append(doc, node, children);
    return node;
  }) as El;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** Makes an icon builder: an `<svg>` with one `<path>` per path data string. Decorative unless a label is given. */
export function makeIcon(doc: DocLike, paths: Readonly<Record<string, readonly string[]>>) {
  return (name: string, extraClass = "", label?: string): SVGSVGElement => {
    const data = paths[name];
    if (data === undefined) throw new Error(`unknown icon: ${name}`);
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", extraClass === "" ? "ico" : `ico ${extraClass}`);
    svg.setAttribute("focusable", "false");
    if (label === undefined) svg.setAttribute("aria-hidden", "true");
    else {
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", label);
    }
    for (const d of data) {
      const p = doc.createElementNS(SVG_NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p as never);
    }
    return svg as unknown as SVGSVGElement;
  };
}

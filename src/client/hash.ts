/**
 * The URL hash holds the view and its arguments. `parseHash` is pure and total: any input gives a route, and
 * a value it cannot read gives the "not found" route or drops that argument. Hash values are only used as arguments and text
 * (never as markup, a URL or a property path): every name is checked against a strict pattern, and the parser builds no object
 * from the input's keys.
 *
 * Forms:
 *   #/home
 *   #/records/<kind>[?menu=<preset>][&f=<field>:<value>]...[&sort=<field>:<asc|desc>][&offset=<n>][&open=<id>]
 *   #/form/<tool>[?id=<record id>]
 *   #/addon/<addon id>/<view id>[?<control name>=<value>]...   (the values only fill the view's controls)
 *   #/<screen>[/<arg>][?<query>]   a plugin screen: the screen's own `parse` reads it
 *
 * The Records parameter `menu` is kept in the address for compatibility; the shell reads it as a generic `preset` that a plugin
 * resolves and writes it back on every format (sorting, paging).
 */
import type { ExtRoute, QueryPairs, ScreenSpec } from "./pluginTypes.js";

export interface Filter {
  field: string;
  value: string;
}

export type Route =
  | { view: "home" }
  | { view: "records"; kind: string; preset: string | null; filters: Filter[]; sort: { field: string; dir: "asc" | "desc" } | null; offset: number; open: string | null }
  | { view: "form"; tool: string; id: string | null }
  | { view: "addon"; addon: string; viewId: string; values: [string, string][] }
  | ExtRoute
  | { view: "notfound" };

export const MAX_HASH_LENGTH = 4096;
export const MAX_FILTERS = 8;
const MAX_VALUE_LENGTH = 500;
const MAX_OFFSET = 1_000_000;

/** Kind, field, tool and preset names: what Conduit's config allows, and nothing that could be a path or markup. */
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** Record ids (Conduit's RECORD_ID_PATTERN). */
const RECORD_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Addon ids, view ids and control names (Conduit config/addon.schema.json and config/view.schema.json). */
export const ADDON_ID = /^[a-z][a-z0-9]{1,11}$/;
export const VIEW_ID = /^[a-z][a-z0-9_]{1,40}$/;
export const CONTROL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** At most this many control values (a view has at most 12 controls); a value longer than `MAX_VALUE_LENGTH` is dropped. */
export const MAX_CONTROL_VALUES = 12;

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** Query pairs in order; a pair that does not decode is dropped. No object keyed by input is ever built. */
function pairs(query: string): [string, string][] {
  const out: [string, string][] = [];
  if (query === "") return out;
  for (const part of query.split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    const k = decode(eq < 0 ? part : part.slice(0, eq));
    const v = decode(eq < 0 ? "" : part.slice(eq + 1));
    if (k !== null && v !== null) out.push([k, v]);
  }
  return out;
}

function first(ps: [string, string][], key: string): string | null {
  const hit = ps.find(([k]) => k === key);
  return hit === undefined ? null : hit[1];
}

const NOT_FOUND: Route = { view: "notfound" };

/** Names a plugin screen cannot take: the core views. */
export const RESERVED_SCREENS: ReadonlySet<string> = new Set(["home", "records", "form", "addon", "notfound"]);
/** A plugin screen name: the first path segment of its address. */
export const SCREEN_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** The plugin screens by name. Filled only by the bootstrap (`pluginBoot.ts`), before the first route is parsed. */
const screens = new Map<string, ScreenSpec>();

function isScreenSpec(s: unknown): s is ScreenSpec {
  const o = s as Partial<ScreenSpec> | null;
  return (
    typeof o === "object" && o !== null && typeof o.name === "string" &&
    typeof o.parse === "function" && typeof o.format === "function" && typeof o.render === "function" && typeof o.navKey === "function"
  );
}

/**
 * Checks one plugin's screens before any is added: the shape, the name grammar, reserved names and duplicates (in the list and
 * against screens already added). Returns the first problem, or null.
 */
export function checkScreens(list: unknown): string | null {
  if (!Array.isArray(list)) return "screens is not a list";
  const names = new Set<string>();
  for (const s of list as unknown[]) {
    if (!isScreenSpec(s)) return "a screen is not { name, parse, format, render, navKey }";
    if (!SCREEN_NAME.test(s.name)) return `screen name "${s.name}" does not match ${SCREEN_NAME.source}`;
    if (RESERVED_SCREENS.has(s.name)) return `screen name "${s.name}" is reserved`;
    if (names.has(s.name) || screens.has(s.name)) return `screen name "${s.name}" is taken`;
    names.add(s.name);
  }
  return null;
}

/** Adds checked screens (`checkScreens` returned null for this list). */
export function registerScreens(list: readonly ScreenSpec[]): void {
  for (const s of list) screens.set(s.name, s);
}

/** The installed screen of this name. */
export function extScreen(name: string): ScreenSpec | undefined {
  return screens.get(name);
}

/** A plugin screen's route, or not found: the screen's own `parse` decides; a throw or a malformed answer is not found. */
function parseExt(spec: ScreenSpec, arg: string | undefined, ps: QueryPairs): Route {
  let parsed: unknown;
  try {
    parsed = spec.parse(arg, ps);
  } catch {
    return NOT_FOUND;
  }
  if (typeof parsed !== "object" || parsed === null || !Object.hasOwn(parsed, "args")) return NOT_FOUND;
  return { view: "ext", screen: spec.name, args: (parsed as { args: unknown }).args };
}

export function parseHash(hash: unknown): Route {
  if (typeof hash !== "string") return NOT_FOUND;
  if (hash.length > MAX_HASH_LENGTH) return NOT_FOUND;
  let h = hash.startsWith("#") ? hash.slice(1) : hash;
  if (h === "" || h === "/") return { view: "home" };
  if (!h.startsWith("/")) return NOT_FOUND;
  h = h.slice(1);
  const q = h.indexOf("?");
  const pathPart = q < 0 ? h : h.slice(0, q);
  const ps = pairs(q < 0 ? "" : h.slice(q + 1));
  const segs = pathPart.split("/").map(decode);
  if (segs.some((s) => s === null)) return NOT_FOUND;
  const [view, arg, ...rest] = segs as string[];
  if (view === "addon") {
    const [viewId, ...more] = rest;
    if (arg === undefined || viewId === undefined || more.length > 0 || !ADDON_ID.test(arg) || !VIEW_ID.test(viewId)) return NOT_FOUND;
    // The first value of each name, in order; the view keeps only the names of its controls and values that fit them.
    const values: [string, string][] = [];
    for (const [k, v] of ps) {
      if (values.length >= MAX_CONTROL_VALUES) break;
      if (CONTROL_NAME.test(k) && v.length <= MAX_VALUE_LENGTH && !values.some(([n]) => n === k)) values.push([k, v]);
    }
    return { view: "addon", addon: arg, viewId, values };
  }
  if (rest.length > 0) return NOT_FOUND;

  switch (view) {
    case "home":
      return arg === undefined ? { view: "home" } : NOT_FOUND;
    case "records": {
      if (arg === undefined || !NAME.test(arg)) return NOT_FOUND;
      const preset = first(ps, "menu");
      const filters: Filter[] = [];
      for (const [k, v] of ps) {
        if (k !== "f" || filters.length >= MAX_FILTERS) continue;
        const colon = v.indexOf(":");
        if (colon < 1) continue;
        const field = v.slice(0, colon);
        const value = v.slice(colon + 1);
        if (NAME.test(field) && value.length <= MAX_VALUE_LENGTH) filters.push({ field, value });
      }
      const sortRaw = first(ps, "sort");
      let sort: { field: string; dir: "asc" | "desc" } | null = null;
      if (sortRaw !== null) {
        const [field, dir, extra] = sortRaw.split(":");
        if (extra === undefined && field !== undefined && NAME.test(field) && (dir === "asc" || dir === "desc")) sort = { field, dir };
      }
      const offRaw = first(ps, "offset");
      const offset = offRaw !== null && /^\d{1,7}$/.test(offRaw) ? Math.min(Number(offRaw), MAX_OFFSET) : 0;
      const open = first(ps, "open");
      return {
        view: "records",
        kind: arg,
        preset: preset !== null && NAME.test(preset) ? preset : null,
        filters,
        sort,
        offset,
        open: open !== null && RECORD_ID.test(open) ? open : null,
      };
    }
    case "form": {
      if (arg === undefined || !NAME.test(arg)) return NOT_FOUND;
      const id = first(ps, "id");
      if (id !== null && !RECORD_ID.test(id)) return NOT_FOUND;
      return { view: "form", tool: arg, id };
    }
    default: {
      const spec = view === undefined ? undefined : screens.get(view);
      return spec === undefined ? NOT_FOUND : parseExt(spec, arg, ps);
    }
  }
}

function enc(s: string): string {
  return encodeURIComponent(s);
}

/** The hash of a route; `parseHash(formatHash(r))` gives `r` back for every valid route. */
export function formatHash(r: Route): string {
  switch (r.view) {
    case "home":
    case "notfound":
      return "#/home";
    case "records": {
      const q: string[] = [];
      if (r.preset !== null) q.push(`menu=${enc(r.preset)}`);
      for (const f of r.filters) q.push(`f=${enc(`${f.field}:${f.value}`)}`);
      if (r.sort !== null) q.push(`sort=${enc(`${r.sort.field}:${r.sort.dir}`)}`);
      if (r.offset > 0) q.push(`offset=${r.offset}`);
      if (r.open !== null) q.push(`open=${enc(r.open)}`);
      return `#/records/${enc(r.kind)}${q.length > 0 ? `?${q.join("&")}` : ""}`;
    }
    case "form":
      return `#/form/${enc(r.tool)}${r.id === null ? "" : `?id=${enc(r.id)}`}`;
    case "addon":
      return addonHash(r.addon, r.viewId, r.values);
    case "ext": {
      let h: unknown;
      try {
        h = screens.get(r.screen)?.format(r);
      } catch {
        h = undefined;
      }
      return typeof h === "string" && h.startsWith("#/") ? h : "#/home";
    }
  }
}

/** The hash of an addon view; `values` are written in the given order, empty values left out. */
export function addonHash(addon: string, viewId: string, values: readonly (readonly [string, string])[] = []): string {
  const q = values.filter(([, v]) => v !== "").map(([k, v]) => `${enc(k)}=${enc(v)}`);
  return `#/addon/${enc(addon)}/${enc(viewId)}${q.length > 0 ? `?${q.join("&")}` : ""}`;
}

/** Shorthands for links. */
export function recordsHash(kind: string, open: string | null = null): string {
  return formatHash({ view: "records", kind, preset: null, filters: [], sort: null, offset: 0, open });
}

export function formHash(tool: string, id: string | null = null): string {
  return formatHash({ view: "form", tool, id });
}

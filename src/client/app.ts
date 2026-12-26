/**
 * The dashboard page: the layout shell, the hash router, the connection banners and the views.
 * State lives in memory; the URL hash holds the view and its arguments (`hash.ts`).
 *
 * The only bootstrap: `boot(plugins)` at the end of this module installs the plugins of `/plugins.js`
 * and then calls `start()` (the listener, the first parse and the first render).
 */
import { addonSet } from "./addons.js";
import { callTool, type ApiResult } from "./api.js";
import { Connection } from "./connection.js";
import type { AppContext, PresetAnswer } from "./context.js";
import { clear, el, icon } from "./dom.js";
import type { Child } from "./el.js";
import { addonHash, extScreen, formatHash, parseHash, recordsHash, type Route } from "./hash.js";
import { focusKeeper } from "./focusKeep.js";
import { ICONS } from "./icons.js";
import { browserEnv, clearUnpaired, isUnpaired, pairOnHashChange, takePairing, UNPAIRED, unpairedText } from "./pairing.js";
import { installPlugins } from "./pluginBoot.js";
import { answerEffect, type PluginView } from "./pluginState.js";
import plugins from "./plugins.js";
import type { NavItem, NavSection, PresetTemplate, Registration, ViewContext } from "./pluginTypes.js";
import { createShellApi } from "./shellApiImpl.js";
import { themeSwitch } from "./themeSwitch.js";
import type { CallLine, Meta } from "./types.js";
import { banner, button, card, emptyState, link, setLoading, sidePanel, toaster } from "./ui.js";
import { openAddonHelp, renderAddon } from "./viewAddon.js";
import { renderForm } from "./viewForm.js";
import { renderHome, type HomeExtras } from "./viewHome.js";
import { renderRecords } from "./viewRecords.js";

const POLL_MS = 5_000;

const toasts = toaster();
const panel = sidePanel();
const navSlot = el("div", { class: "nav-scroll" });
const findSlot = el("div", { class: "actions" });
const crumbEl = el("span", { class: "crumb" });
const titleEl = el("h1", {});
const headerActions = el("div", { class: "header-actions" });
const bannerSlot = el("div", { class: "banner-area" });
const content = el("div", { class: "content", id: "main", tabindex: -1 });

let meta: Meta | null = null;
/** The due marks each plugin set through its view context's `setDue`, for its `nav(meta, state)`. */
const due = new Map<string, ReadonlySet<string>>();
let renderToken = 0;
let leaveView: (() => void) | null = null;
let refreshView: (() => void) | null = null;
const conn = new Connection();
let pollHandle: number | null = null;
let retrying = false;
/**
 * Installed plugins by id, the plugin of each screen, the warnings for Home, and the plugin view: the ids of the last
 * `x-dashboard-plugins` and the installed plugins visible with them and the current meta.
 */
let installed = new Map<string, Registration>();
const screenOwner = new Map<string, string>();
let pluginWarnings: string[] = [];
let pluginView: PluginView = { active: new Set(), visible: new Set() };

// ---------- Banners and recovery ----------

function drawBanners(): void {
  clear(bannerSlot);
  const nodes: HTMLElement[] = [];
  const unavailable = conn.unavailable;
  if (unavailable !== null) {
    const retryBtn = button({ label: "Retry", icon: "refresh", size: "sm", variant: "secondary" });
    setLoading(retryBtn, retrying);
    retryBtn.addEventListener("click", () => void retryNow(retryBtn));
    nodes.push(banner({ tone: "warn", title: `${unavailable.message}.`, text: "The dashboard keeps retrying and recovers by itself.", action: retryBtn }));
  }
  if (isUnpaired() && meta !== null) nodes.push(banner({ tone: "warn", title: "This browser is not paired.", text: unpairedText(browserEnv(), window.location.port) }));
  if (conn.configChanged) {
    nodes.push(banner({ tone: "info", title: "Server config changed:", text: "reload the page.", action: button({ label: "Reload", size: "sm", variant: "secondary", onClick: () => window.location.reload() }) }));
  }
  if (nodes.length > 0) bannerSlot.appendChild(el("div", { class: "content banner-slot stack" }, nodes));
}

/**
 * Notes one answer: the connection state, then the meta of a `dash_meta` answer, then its `x-dashboard-plugins` (an answer without
 * the header keeps the active set). The meta comes first, so plugin visibility is never judged, and a plugin screen never drawn,
 * with the meta of an earlier answer. A visibility change redraws the navigation. Returns true when the open plugin screen must be
 * drawn again: its own plugin's visibility changed (it then shows "Not available" and makes no call, or comes back). The caller draws.
 */
function noteResult(tool: string, r: ApiResult<unknown>, probe = false): boolean {
  const redraw = conn.note(r, { probe });
  if (!r.ok && r.error.code === UNPAIRED) drawBanners();
  else if (r.ok && isUnpaired()) {
    // Paired again, also from another tab of this browser.
    clearUnpaired();
    drawBanners();
  }
  if (conn.pollWanted) schedulePoll();
  else cancelPoll();
  if (redraw) drawBanners();
  if (tool === "dash_meta" && r.ok) takeMeta(r.value as Meta);
  const route = parseHash(window.location.hash);
  const openOwner = route.view === "ext" ? (screenOwner.get(route.screen) ?? null) : null;
  const effect = answerEffect(installed, pluginView, meta, r.plugins, openOwner);
  pluginView = { active: effect.active, visible: effect.visible };
  if (effect.nav) drawNav();
  return effect.screen && meta !== null;
}

/** True when the plugin of a screen may show it now. */
function screenVisible(screen: string): boolean {
  const id = screenOwner.get(screen);
  return id !== undefined && pluginView.visible.has(id);
}

/** Takes a `dash_meta` answer: the meta, and its configHash for the "config changed" check of this page load. */
function takeMeta(value: Meta): void {
  meta = value;
  if (conn.noteMetaHash(value.configHash)) drawBanners();
}

function schedulePoll(): void {
  if (pollHandle !== null) return;
  pollHandle = window.setTimeout(() => {
    pollHandle = null;
    void recover(false);
  }, POLL_MS);
}

function cancelPoll(): void {
  if (pollHandle === null) return;
  window.clearTimeout(pollHandle);
  pollHandle = null;
}

/** Checks the connection; on success loads what failed before and redraws the page. */
async function recover(retry: boolean): Promise<boolean> {
  const r = await callTool<Meta>("dash_meta", {}, { retry });
  const first = meta === null;
  // The answer's meta is applied before its plugin header. `screen`: the open plugin screen's visibility changed with this answer.
  const screen = noteResult("dash_meta", r, true);
  const next = r.ok ? conn.recovered(first, parseHash(window.location.hash).view) : { redraw: false, toast: false };
  if (r.ok) drawNav();
  // One render for both reasons: the recovery itself, and a plugin screen whose visibility changed with this answer.
  if (next.redraw || screen) void render();
  if (!r.ok) return false;
  if (next.toast) {
    toasts.show("Connected to Conduit again", "ok");
    if (!next.redraw) refreshView?.();
  }
  return true;
}

async function retryNow(btn: HTMLButtonElement): Promise<void> {
  retrying = true;
  setLoading(btn, true);
  const ok = await recover(true);
  retrying = false;
  if (!ok) {
    drawBanners();
    toasts.show("Still no connection", "warn");
  }
}

// ---------- Shell ----------

function navItem(label: string, iconName: string, href: string, current: boolean, extra?: Child): HTMLAnchorElement {
  return el("a", { class: "nav-item", href, "aria-current": current ? "page" : undefined }, [icon(iconName), el("span", { class: "nav-text" }, label), extra]);
}

/** A plugin's answer, or the fallback when it throws: a plugin never breaks the shell. */
function safe<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** The installed plugins that are visible now, in install order. */
function visiblePlugins(): [string, Registration][] {
  return [...installed].filter(([id]) => pluginView.visible.has(id));
}

/**
 * The plugin key of a route, `[plugin id, key]`, or null: a plugin screen's `navKey`; for Records with a preset the first visible
 * plugin's `navKeyFor`; for a core form (`withForm`) the first visible plugin's `formHighlight`.
 */
function pluginKey(r: Route, withForm: boolean): [string, string] | null {
  if (r.view === "ext") {
    const id = screenOwner.get(r.screen);
    const spec = extScreen(r.screen);
    if (id === undefined || spec === undefined) return null;
    const k = safe(() => spec.navKey(r), "");
    return [id, typeof k === "string" ? k : ""];
  }
  const m = meta;
  for (const [id, reg] of visiblePlugins()) {
    let k: unknown = null;
    if (r.view === "records" && r.preset !== null) k = safe(() => reg.navKeyFor?.(r) ?? null, null);
    else if (r.view === "form" && withForm && m !== null) k = safe(() => reg.formHighlight?.(m, r.tool) ?? null, null);
    if (typeof k === "string") return [id, k];
  }
  return null;
}

/** The key of a route: a change of key is a new page (focus moves to the content); the same key is a change inside the page. */
function routeKey(r: Route): string {
  switch (r.view) {
    case "records": {
      if (r.preset === null) return `kind:${r.kind}`;
      const k = pluginKey(r, false);
      return k !== null ? `plugin:${k[0]}:${k[1]}` : `preset:${r.preset}`;
    }
    case "form":
      return `form:${r.tool}`;
    case "addon":
      return `addon:${r.addon}/${r.viewId}`;
    case "ext": {
      const k = pluginKey(r, false);
      return k !== null ? `plugin:${k[0]}:${k[1]}` : `ext:${r.screen}`;
    }
    default:
      return r.view;
  }
}

const MARK_CLASS = /^[a-z][a-z0-9-]{0,40}$/;

/** One entry of a plugin, or null when it is malformed. */
function pluginNavItem(item: NavItem, current: string | null): HTMLAnchorElement | null {
  const o = item as Partial<NavItem> | null;
  if (typeof o !== "object" || o === null || typeof o.key !== "string" || typeof o.label !== "string" || typeof o.href !== "string" || !o.href.startsWith("#/")) return null;
  const iconName = typeof o.icon === "string" && Object.hasOwn(ICONS, o.icon) ? o.icon : "layers";
  const m = o.mark;
  const mark = m !== undefined && m !== null && typeof m.className === "string" && MARK_CLASS.test(m.className) && typeof m.title === "string" && typeof m.label === "string" ? el("span", { class: m.className, title: m.title, "aria-label": m.label }) : null;
  return navItem(o.label, iconName, o.href, current !== null && o.key === current, mark);
}

/** The navigation of the visible plugins: entries without a section label, and labelled sections. */
function pluginNav(route: Route): { items: HTMLAnchorElement[]; sections: { label: string; items: HTMLAnchorElement[] }[] } {
  const out: { items: HTMLAnchorElement[]; sections: { label: string; items: HTMLAnchorElement[] }[] } = { items: [], sections: [] };
  const m = meta;
  if (m === null) return out;
  const current = pluginKey(route, true);
  for (const [id, reg] of visiblePlugins()) {
    if (reg.nav === undefined) continue;
    const state = { current: current !== null && current[0] === id ? current[1] : null, due: due.get(id) ?? new Set<string>() };
    const sections = safe(() => reg.nav?.(m, state) ?? [], [] as readonly NavSection[]);
    if (!Array.isArray(sections)) continue;
    for (const section of sections as readonly NavSection[]) {
      const items = (Array.isArray(section?.items) ? section.items : []).map((item) => pluginNavItem(item, state.current)).filter((x): x is HTMLAnchorElement => x !== null);
      if (typeof section?.label === "string" && section.label !== "") out.sections.push({ label: section.label, items });
      else out.items.push(...items);
    }
  }
  return out;
}

function drawNav(): void {
  clear(navSlot);
  const route = parseHash(window.location.hash);
  const key = routeKey(route);
  const fromPlugins = pluginNav(route);
  navSlot.appendChild(el("div", { class: "nav" }, [navItem("Home", "home", "#/home", key === "home"), ...fromPlugins.items]));
  if (meta === null) return;
  fromPlugins.sections.forEach((section, i) => {
    const labelId = `nav-plugin-${i}`;
    navSlot.appendChild(el("div", { class: "nav-label", id: labelId }, section.label));
    navSlot.appendChild(el("div", { class: "nav", role: "group", "aria-labelledby": labelId }, section.items));
  });
  // No empty "Records" section: a core without kinds has none to list.
  if (meta.kinds.length > 0) {
    navSlot.appendChild(el("div", { class: "nav-label", id: "nav-kinds" }, "Records"));
    navSlot.appendChild(
      el(
        "div",
        { class: "nav", role: "group", "aria-labelledby": "nav-kinds" },
        meta.kinds.map((k) =>
          navItem(k.name, k.part === "external" ? "external" : "table", recordsHash(k.name), key === `kind:${k.name}`, [
            k.part === "external" ? el("span", { class: "sr-only" }, " (external)") : null,
            k.state !== "ok" ? el("span", { class: "nav-state", title: k.state }, k.state === "blocked" ? "blocked" : "…") : el("span", { class: "nav-count" }, String(k.records)),
          ]),
        ),
      ),
    );
  }
  drawAddons(key);
  drawFind();
}

/** The "Addons" group: after the other entries, only when an enabled addon has views; per addon its views and "About". */
function drawAddons(key: string): void {
  const set = addonSet(meta);
  if (set.length === 0) return;
  navSlot.appendChild(el("div", { class: "nav-label", id: "nav-addons" }, "Addons"));
  navSlot.appendChild(
    el(
      "div",
      { class: "nav-addons", role: "group", "aria-labelledby": "nav-addons" },
      set.map((a) => {
        const titleId = `nav-addon-${a.id}`;
        const about = button({ label: "About", icon: "info", iconOnly: true, size: "sm", variant: "ghost", className: "nav-about" });
        about.setAttribute("aria-describedby", titleId);
        about.addEventListener("click", () => void openAddonHelp(ctx, a, about));
        return el("div", { class: "nav-addon", role: "group", "aria-labelledby": titleId }, [
          el("div", { class: "nav-addon-head" }, [el("span", { class: "nav-addon-title", id: titleId }, a.title), about]),
          el(
            "div",
            { class: "nav" },
            a.views.map((v) => navItem(v.title, "layers", addonHash(a.id, v.id), key === `addon:${a.id}/${v.id}`)),
          ),
        ]);
      }),
    ),
  );
}

function drawFind(): void {
  clear(findSlot);
  if (meta === null || meta.kinds.length === 0) return;
  const kindSel = el("select", { class: "select select-sm", id: "find-kind", "aria-label": "Kind" }, meta.kinds.map((k) => el("option", { value: k.name }, k.name)));
  const idInput = el("input", { class: "input input-sm", id: "find-id", type: "search", placeholder: "Record id", "aria-label": "Record id", autocomplete: "off", spellcheck: "false", maxlength: 64 });
  const form = el("form", { class: "find", role: "search", "aria-label": "Find a record by id" }, [
    el("span", { class: "select-wrap" }, [kindSel, icon("chevronDown", "ico-sm")]),
    idInput,
    button({ label: "Find", icon: "search", iconOnly: true, size: "sm", variant: "secondary", type: "submit" }),
  ]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = idInput.value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) {
      idInput.setAttribute("aria-invalid", "true");
      idInput.focus();
      toasts.show("Enter an exact record id, such as the one in a table row", "warn");
      return;
    }
    idInput.removeAttribute("aria-invalid");
    ctx.go(recordsHash(kindSel.value, id));
  });
  findSlot.appendChild(form);
}

function shell(): HTMLElement {
  const sidebar = el("nav", { class: "sidebar", "aria-label": "Main" }, [
    el("a", { class: "brand", href: "#/home" }, [el("span", { class: "brand-mark" }, icon("conduit", "ico-sm")), "Conduit"]),
    navSlot,
    el("div", { class: "sidebar-foot" }, [el("div", { class: "foot-label", id: "theme-label" }, "Theme"), themeSwitch(true)]),
  ]);
  const header = el("header", { class: "header" }, [el("div", { class: "title" }, [crumbEl, titleEl]), headerActions, findSlot]);
  // The address holds the route, so the link moves focus itself instead of opening `#main`.
  const skip = el("a", { class: "skip", href: "#main", on: { click: (e: Event) => { e.preventDefault(); content.focus(); } } }, "Skip to content");
  return el("div", { class: "shell" }, [skip, sidebar, el("main", { class: "main" }, [header, bannerSlot, content])]);
}

// ---------- Context and router ----------

const ctx: AppContext = {
  get meta(): Meta {
    if (meta === null) throw new Error("meta is not loaded");
    return meta;
  },
  async call<T>(tool: string, args: Record<string, unknown> = {}, opts: { localTimeout?: boolean } = {}) {
    const r = await callTool<T>(tool, args, { localTimeout: opts.localTimeout === true });
    if (noteResult(tool, r)) void render();
    return r;
  },
  panel,
  toasts,
  header(crumb, title, actions) {
    crumbEl.textContent = crumb;
    titleEl.textContent = title;
    document.title = `${title} · Conduit Dashboard`;
    clear(headerActions);
    if (actions !== undefined && actions !== null && actions !== false) headerActions.appendChild(el("div", { class: "row" }, actions));
  },
  go(hash) {
    if (window.location.hash === hash) void render();
    else window.location.hash = hash;
  },
  replace(hash) {
    history.replaceState(null, "", hash);
  },
  navigate(route) {
    history.replaceState(null, "", formatHash(route));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  },
  current: () => true,
  onLeave(cleanup) { leaveView = cleanup; },
  onReconnect(refresh) { refreshView = refresh; },
  async refreshMeta() {
    // `call` applies the meta of the answer (before its plugin header).
    const r = await ctx.call<Meta>("dash_meta");
    if (!r.ok) return false;
    drawNav();
    return true;
  },
  // The shell's own views mark nothing; each plugin's view context keeps its own marks (`pluginContext`).
  setDue() {},
  preset(kind, name) {
    const m = meta;
    if (m !== null) {
      for (const [, reg] of visiblePlugins()) {
        const t = safe(() => reg.resolvePreset?.(m, kind, name) ?? null, null);
        if (isTemplate(t)) return t;
      }
    }
    return name === null ? null : "unresolved";
  },
};

const isStrings = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A template a plugin returned, in the shape the Records view reads. */
function isTemplate(t: PresetAnswer | undefined): t is PresetTemplate {
  if (typeof t !== "object" || t === null) return false;
  const o = t as Record<string, unknown>;
  return (
    (o.crumb === undefined || typeof o.crumb === "string") && (o.label === undefined || typeof o.label === "string") &&
    (o.columns === undefined || isStrings(o.columns)) && (o.order === undefined || Array.isArray(o.order)) && (o.where === undefined || Array.isArray(o.where))
  );
}

/** The view context a plugin gets: the view's own, narrowed, with the plugin's own due marks. */
function pluginContext(view: AppContext, id: string): ViewContext {
  return Object.freeze({
    get meta(): Meta {
      return view.meta;
    },
    call: view.call,
    panel: view.panel,
    toasts: view.toasts,
    header: view.header,
    go: view.go,
    navigate: view.navigate,
    current: view.current,
    onLeave: view.onLeave,
    onReconnect: view.onReconnect,
    refreshMeta: view.refreshMeta,
    setDue(ids: ReadonlySet<string>) {
      due.set(id, new Set(ids));
      drawNav();
    },
  });
}

/** What the visible plugins add to Home (asked by Home after its fresh meta). */
function homeExtras(view: AppContext): HomeExtras {
  const out: HomeExtras = { sections: [], callsAction: null, callHash: null };
  const m = meta;
  if (m === null) return out;
  for (const [id, reg] of visiblePlugins()) {
    const home = reg.home;
    if (home === undefined) continue;
    const ctxOf = pluginContext(view, id);
    for (const section of home.sections ?? []) out.sections.push({ section, ctx: ctxOf });
    if (out.callsAction === null && home.callsAction !== undefined) {
      const a = safe(() => home.callsAction?.(m) ?? null, null);
      if (a !== null && typeof a.label === "string" && typeof a.href === "string" && a.href.startsWith("#/")) out.callsAction = { label: a.label, href: a.href };
    }
    if (out.callHash === null && home.callHash !== undefined) {
      const f = home.callHash;
      out.callHash = (line: CallLine) => {
        const h = safe(() => f(m, line), null);
        return typeof h === "string" && h.startsWith("#/") ? h : null;
      };
    }
  }
  return out;
}

/** A plugin screen whose plugin is not active: no call, no recovery. */
function notAvailable(): void {
  ctx.header("Conduit Dashboard", "Not available");
  content.appendChild(
    card({ children: emptyState({ icon: "plug", title: "Not available", text: "The plugin that draws this page is not active on the current Conduit connection.", action: link("Go to Home", "#/home", "btn btn-secondary") }) }),
  );
}

/** Home's warning for each plugin the bootstrap did not install. */
function pluginWarningBanners(): HTMLElement | null {
  if (pluginWarnings.length === 0) return null;
  return el("div", { class: "stack" }, pluginWarnings.map((w) => banner({ tone: "warn", title: "Plugin not installed.", text: w })));
}

function noConnection(): void {
  ctx.header("Conduit Dashboard", "No connection");
  if (isUnpaired()) {
    content.appendChild(card({ children: emptyState({ icon: "plug", title: "This browser is not paired", text: unpairedText(browserEnv(), window.location.port) }) }));
    return;
  }
  content.appendChild(
    card({ children: emptyState({ icon: "plug", title: "No connection to Conduit yet", text: "The dashboard keeps trying. The page fills in by itself once Conduit answers; Retry tries now." }) }),
  );
}

async function render(): Promise<void> {
  const token = ++renderToken;
  leaveView?.();
  leaveView = null;
  refreshView = null;
  conn.renderStarted();
  const route = parseHash(window.location.hash);
  panel.close();
  drawNav();
  clear(content);
  if (meta === null) {
    const ok = await recover(false);
    if (token !== renderToken) return;
    if (!ok) {
      noConnection();
      return;
    }
    // recover() started a fresh render.
    return;
  }
  // The view's context: the app's, with its own "still current" check (meta stays live through the prototype's getter).
  const view = Object.create(ctx) as AppContext;
  view.current = () => token === renderToken;
  view.onLeave = (cleanup) => {
    if (view.current()) ctx.onLeave(cleanup);
    else cleanup();
  };

  try {
    switch (route.view) {
      case "home": {
        const warnings = pluginWarningBanners();
        if (warnings !== null) content.appendChild(warnings);
        await renderHome(view, content, () => homeExtras(view));
        break;
      }
      case "records":
        await renderRecords(view, content, route);
        break;
      case "form":
        await renderForm(view, content, route);
        break;
      case "addon":
        await renderAddon(view, content, route);
        break;
      case "ext": {
        const spec = extScreen(route.screen);
        const owner = screenOwner.get(route.screen);
        if (spec === undefined || owner === undefined || !screenVisible(route.screen)) {
          notAvailable();
          break;
        }
        await spec.render(pluginContext(view, owner), content, route);
        break;
      }
      case "notfound":
        ctx.header("Conduit Dashboard", "Page not found");
        content.appendChild(card({ children: emptyState({ icon: "inbox", title: "This page does not exist", text: "The address is not one the dashboard knows.", action: link("Go to Home", "#/home", "btn btn-secondary") }) }));
        break;
    }
  } catch (e) {
    if (token !== renderToken) return;
    clear(content);
    content.appendChild(card({ children: emptyState({ icon: "alert", title: "This view failed", text: e instanceof Error ? e.message : "An unexpected error." }) }));
  }
}

/** A render that resolves true when it is still the current one once drawn (`render()` takes its token synchronously). */
async function renderCurrent(): Promise<boolean> {
  const done = render();
  const mine = renderToken;
  await done;
  return mine === renderToken;
}

// ---------- Start ----------

/** The page: the shell, the hashchange listener, the first parse and the first render. Runs once, after the plugins are installed. */
function start(): void {
  const app = document.getElementById("app");
  if (app === null) return;
  app.appendChild(shell());
  for (const n of panel.root) app.appendChild(n);
  app.appendChild(toasts.root);
  let lastKey = routeKey(parseHash(window.location.hash));
  const focus = focusKeeper(document, content);
  window.addEventListener("hashchange", () => {
    // A `#pair=` fragment in an open page is taken first: the address is clean before the route is parsed, so the page is Home. With no
    // meta yet, render() itself runs the recovery; otherwise the banner goes and the connection is checked with the new token.
    pairOnHashChange(browserEnv(), () => {
      drawBanners();
      if (meta !== null) void recover(false);
    });
    // A new page moves focus to its content. A change inside the same page (paging, filters, sort) keeps focus on the same control:
    // the re-render replaces it, so focus goes to the new control with the same `data-focus-key` (src/client/focusKeep.ts).
    const key = routeKey(parseHash(window.location.hash));
    if (key !== lastKey) {
      focus.newPage();
      void render();
      content.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    } else {
      void focus.change(renderCurrent);
    }
    lastKey = key;
  });
  void render();
}

/** One stylesheet of a plugin, as a `<link>` in the head (not through `el()`, which never creates `link`). */
function loadStyle(href: string): void {
  const node = document.createElement("link");
  node.rel = "stylesheet";
  node.href = href;
  document.head.appendChild(node);
}

/** Installs the plugins (each checked, its styles loaded, `install` called once), then starts the page. */
function boot(list: unknown): void {
  // A pairing fragment is taken and removed from the address bar before the first route is parsed or any call is made.
  takePairing(browserEnv());
  const result = installPlugins(list, loadStyle, createShellApi());
  installed = result.installed;
  pluginWarnings = result.warnings;
  for (const [id, reg] of installed) for (const s of reg.screens) screenOwner.set(s.name, id);
  start();
}

boot(plugins);

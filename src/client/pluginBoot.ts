/**
 * The bootstrap's plugin step, kept apart from the DOM so it can be tested: for each item of the
 * `/plugins.js` list it checks the module against the expected id and shell API range, loads its styles, calls `install` once and adds
 * its screens. A plugin that fails is not installed (its screens are not added) and gives one warning for Home.
 */
import { checkScreens, registerScreens } from "./hash.js";
import type { DashboardClientPlugin, Registration, ShellApi } from "./pluginTypes.js";
import { PLUGIN_ID, SHELL_API_VERSION, supportsShellApi } from "./shellApi.js";

export interface BootResult {
  /** The installed plugins by id, in list order. */
  installed: Map<string, Registration>;
  /** One line per plugin that was not installed. */
  warnings: string[];
}

function problemOf(entry: unknown, seen: ReadonlySet<string>): { id: string; problem: string } | { id: string; plugin: DashboardClientPlugin; styles: string[] } {
  const e = entry as { id?: unknown; range?: unknown; styles?: unknown; module?: unknown } | null;
  const id = typeof e?.id === "string" && PLUGIN_ID.test(e.id) ? e.id : "?";
  if (typeof e !== "object" || e === null || id === "?") return { id, problem: "the plugin list has a malformed item" };
  if (seen.has(id)) return { id, problem: "a plugin with this id is already installed" };
  if (!supportsShellApi(e.range)) return { id, problem: `shell API range ${String(e.range)} is not supported by ${SHELL_API_VERSION}` };
  const styles = Array.isArray(e.styles) ? e.styles : null;
  if (styles === null || !styles.every((s) => typeof s === "string" && s.startsWith(`/plugins/${id}/`) && s.endsWith(".css"))) return { id, problem: "the plugin list has malformed styles" };
  const m = e.module as Partial<DashboardClientPlugin> | null;
  if (typeof m !== "object" || m === null || typeof m.install !== "function") return { id, problem: "the module has no install function" };
  if (m.id !== id) return { id, problem: `the module's id ${String(m.id)} is not the expected ${id}` };
  if (m.shellApi !== e.range) return { id, problem: `the module's shell API range ${String(m.shellApi)} is not the expected ${String(e.range)}` };
  return { id, plugin: m as DashboardClientPlugin, styles: styles as string[] };
}

const isFn = (v: unknown): boolean => typeof v === "function";

/** The first problem of a registration's optional extension points, or null. */
export function registrationProblem(reg: Partial<Registration>): string | null {
  for (const name of ["nav", "formHighlight", "navKeyFor", "resolvePreset"] as const) {
    if (reg[name] !== undefined && !isFn(reg[name])) return `${name} is not a function`;
  }
  const home = reg.home as Record<string, unknown> | undefined;
  if (home !== undefined) {
    if (typeof home !== "object" || home === null) return "home is not an object";
    for (const name of ["callsAction", "callHash"]) if (home[name] !== undefined && !isFn(home[name])) return `home.${name} is not a function`;
    const sections = home.sections;
    if (sections !== undefined && (!Array.isArray(sections) || !sections.every((x: unknown) => typeof (x as { title?: unknown })?.title === "string" && isFn((x as { render?: unknown }).render)))) {
      return "home.sections is not a list of { title, render }";
    }
  }
  return null;
}

/**
 * Installs the plugins of the list. `loadStyle` adds one stylesheet to the page; it runs before the plugin's `install`. `api` is the
 * shell API each plugin gets (the page passes the full one; tests of the install step pass only the version).
 * Never throws: every failure of one plugin is its warning.
 */
export function installPlugins(list: unknown, loadStyle: (href: string) => void, api: ShellApi = Object.freeze({ version: SHELL_API_VERSION }) as ShellApi): BootResult {
  const installed = new Map<string, Registration>();
  const warnings: string[] = [];
  if (!Array.isArray(list)) return { installed, warnings: ["The plugin list could not be read; no plugin was installed."] };
  for (const entry of list as unknown[]) {
    const checked = problemOf(entry, new Set(installed.keys()));
    if ("problem" in checked) {
      warnings.push(`Plugin ${checked.id} was not installed: ${checked.problem}.`);
      continue;
    }
    const { id, plugin, styles } = checked;
    try {
      for (const href of styles) loadStyle(href);
      const reg = plugin.install(api) as Partial<Registration> | null;
      if (typeof reg !== "object" || reg === null || typeof reg.active !== "function") throw new Error("install did not return { active, screens }");
      const problem = checkScreens(reg.screens) ?? registrationProblem(reg);
      if (problem !== null) throw new Error(problem);
      registerScreens(reg.screens as Registration["screens"]);
      installed.set(id, reg as Registration);
    } catch (e) {
      warnings.push(`Plugin ${id} was not installed: ${e instanceof Error ? e.message : "install failed"}.`);
    }
  }
  return { installed, warnings };
}

/** True when an installed plugin may show its screens: its id is in the last `x-dashboard-plugins` and `active(meta)` is true. */
export function pluginVisible(reg: Registration | undefined, id: string, activeIds: ReadonlySet<string>, meta: Parameters<Registration["active"]>[0] | null): boolean {
  if (reg === undefined || meta === null || !activeIds.has(id)) return false;
  try {
    return reg.active(meta) === true;
  } catch {
    return false;
  }
}

/** The header of the dashboard process that lists the active plugins. */
export const HEADER_PLUGINS = "x-dashboard-plugins";
const HEADER_PLUGINS_VALUE = /^[a-z0-9,-]*$/;

/**
 * Reads `x-dashboard-plugins`: the active ids, or null when the answer did not carry the header (or carried a malformed value), in
 * which case the page keeps its previous state.
 */
export function readPluginsHeader(value: string | null | undefined): Set<string> | null {
  if (typeof value !== "string" || !HEADER_PLUGINS_VALUE.test(value)) return null;
  return new Set(value === "" ? [] : value.split(",").filter((id) => id !== ""));
}

/** True when two active sets hold the same ids. */
export function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

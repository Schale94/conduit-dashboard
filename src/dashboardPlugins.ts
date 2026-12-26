/**
 * Server plugins: chosen in the code of an entry point (`runDashboard({ ..., plugins })`), never in
 * config. At start-up every plugin is checked and its built client's `assets.json` is read; any problem refuses the start before
 * anything is served. Routes `/plugins/<id>/<name>` come from the names in that manifest; its `path` is not used.
 */
import { ADDON_TOOLS, READ_TOOLS, WRITE_TOOL_SHAPE } from "./api.js";
import { ASSET_LIST_NAME } from "./assets.js";
import { PLUGIN_ID, SHELL_API_VERSION, supportsShellApi } from "./client/shellApi.js";
import type { Result } from "./config.js";
import { ASSET_NAME, type DashboardFiles } from "./dashboardFiles.js";

export interface DashboardPlugin {
  /** `^[a-z][a-z0-9-]{0,31}$`, unique. */
  id: string;
  /** The shell API range the plugin needs (`X.Y.Z` or `^0.Y.Z`). */
  shellApi: string;
  /** The read tools the plugin's screens call; proxied only while the session advertises all of them. */
  readTools: readonly string[];
  /** The plugin's built browser client with its own `assets.json`, which lists `index.js`. */
  assetsDir: string;
}

/** A plugin that passed the start-up checks. */
export interface CheckedPlugin {
  id: string;
  shellApi: string;
  readTools: readonly string[];
  assetsDir: string;
  /** The request paths of its `.css` files, in manifest order. */
  styles: string[];
}

/** One plugin route. */
export interface PluginAsset {
  plugin: CheckedPlugin;
  name: string;
  type: string;
}

export interface PluginSet {
  plugins: CheckedPlugin[];
  /** Request path to file. */
  routes: Map<string, PluginAsset>;
  /** Plugin read tool to its plugin. */
  tools: Map<string, CheckedPlugin>;
}

/** A tool name the API routes at all (`server.ts`). */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const INDEX = "index.js";

export const NO_PLUGINS: PluginSet = { plugins: [], routes: new Map(), tools: new Map() };

/** The request path of a plugin file. */
export function pluginPath(id: string, name: string): string {
  return `/plugins/${id}/${name}`;
}

function fail(id: string, message: string): Result<never> {
  return { ok: false, error: `plugin ${id}: ${message}` };
}

/** Checks the plugins and reads each manifest. The error names the plugin and the problem, never file content. */
export async function checkPlugins(list: readonly DashboardPlugin[], files: DashboardFiles): Promise<Result<PluginSet>> {
  if (list.length === 0) return { ok: true, value: NO_PLUGINS };
  const set: PluginSet = { plugins: [], routes: new Map(), tools: new Map() };
  const ids = new Set<string>();
  for (const p of list as readonly Partial<DashboardPlugin>[]) {
    const id = typeof p?.id === "string" ? p.id : "?";
    if (!PLUGIN_ID.test(id)) return fail(JSON.stringify(id), `id does not match ${PLUGIN_ID.source}`);
    if (ids.has(id)) return fail(id, "a plugin with this id is already registered");
    ids.add(id);
    if (!supportsShellApi(p.shellApi)) return fail(id, `shell API range ${JSON.stringify(p.shellApi ?? null)} is not supported by ${SHELL_API_VERSION}`);
    if (!Array.isArray(p.readTools) || !p.readTools.every((t): t is string => typeof t === "string")) return fail(id, "readTools is not a list of names");
    if (typeof p.assetsDir !== "string" || p.assetsDir === "") return fail(id, "assetsDir is not a folder path");
    const own = new Set<string>();
    for (const tool of p.readTools) {
      if (!TOOL_NAME.test(tool)) return fail(id, `read tool ${JSON.stringify(tool)} is not a tool name`);
      if (own.has(tool)) return fail(id, `read tool ${tool} is listed twice`);
      if (READ_TOOLS.has(tool)) return fail(id, `read tool ${tool} is a core read tool`);
      if (WRITE_TOOL_SHAPE.test(tool)) return fail(id, `read tool ${tool} has the shape of a generated write tool`);
      if (ADDON_TOOLS.has(tool)) return fail(id, `read tool ${tool} is an addon tool`);
      const other = set.tools.get(tool);
      if (other !== undefined) return fail(id, `read tool ${tool} is already a read tool of plugin ${other.id}`);
      own.add(tool);
    }

    const manifest = await files.readPluginFile(p.assetsDir, ASSET_LIST_NAME);
    if (!manifest.found) return fail(id, manifest.reason === "outside" ? "assets.json lies outside assetsDir" : "assetsDir has no assets.json");
    let entries: { name: string; type: string }[];
    try {
      const parsed = JSON.parse(manifest.bytes.toString("utf8")) as { assets?: unknown };
      if (!Array.isArray(parsed.assets)) throw new Error("no list");
      entries = (parsed.assets as ({ name?: unknown; type?: unknown } | null)[]).map((a) => ({
        name: typeof a?.name === "string" ? a.name : "",
        type: typeof a?.type === "string" ? a.type : "",
      }));
    } catch {
      return fail(id, "assets.json is not an asset list");
    }
    const checked: CheckedPlugin = { id, shellApi: p.shellApi as string, readTools: [...own], assetsDir: p.assetsDir, styles: [] };
    const seen = new Set<string>();
    for (const { name, type } of entries) {
      if (!ASSET_NAME.test(name) || name === ASSET_LIST_NAME) return fail(id, `assets.json lists a name that is not a flat asset name: ${JSON.stringify(name)}`);
      if (seen.has(name)) return fail(id, `assets.json lists ${name} twice`);
      if (type === "") return fail(id, `assets.json gives ${name} no type`);
      seen.add(name);
      set.routes.set(pluginPath(id, name), { plugin: checked, name, type });
      if (name.endsWith(".css")) checked.styles.push(pluginPath(id, name));
    }
    if (!seen.has(INDEX)) return fail(id, `assets.json does not list ${INDEX}`);
    for (const tool of own) set.tools.set(tool, checked);
    set.plugins.push(checked);
  }
  return { ok: true, value: set };
}

/** The stub `/plugins.js` (the same text as the compiled `src/client/plugins.ts`). */
export const STUB_PLUGINS_MODULE = "export default [];\n";

/**
 * The generated `/plugins.js`: one static import of each plugin's `index.js` and the list `[{ id, range, styles, module }]`. Every
 * value is a checked id, range or route, written as a JSON string.
 */
export function pluginsModule(plugins: readonly CheckedPlugin[]): string {
  const imports = plugins.map((p, i) => `import m${i} from ${JSON.stringify(pluginPath(p.id, INDEX))};`);
  const items = plugins.map((p, i) => `  { id: ${JSON.stringify(p.id)}, range: ${JSON.stringify(p.shellApi)}, styles: ${JSON.stringify(p.styles)}, module: m${i} },`);
  return `${imports.join("\n")}\nexport default [\n${items.join("\n")}\n];\n`;
}

/** The name of a plugin's entry module (each manifest must list it). */
export const PLUGIN_INDEX = INDEX;
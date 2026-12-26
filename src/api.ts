/**
 * `POST /api/<tool>`: the body is the tool's arguments; the answer is the tool's JSON, or
 * `{ error: { code, message, details? } }` with Conduit's code and details passed through. `UNAVAILABLE` is the dashboard's own code
 * for an unreachable Conduit.
 *
 * Plugins: a plugin's read tool is proxied only while the current session advertises all of that plugin's
 * read tools; otherwise it answers 404 `UNAVAILABLE_PLUGIN` without an MCP call. While a ready session exists, every answer carries
 * `x-dashboard-plugins` (the active ids, possibly empty) when the caller passes the plugin set (`run.ts` always does).
 */
import { isJobsView, isSupportedViewType, JOB_REQUEST_KEY, JOB_STATES, type JobsView } from "./client/types.js";
import type { PluginSet } from "./dashboardPlugins.js";
import { MESSAGE_NO_DASHBOARD, MESSAGE_UNAVAILABLE, type ConduitClient, type ToolAnswer } from "./mcpClient.js";

/**
 * The core read tools the dashboard may call. Write tools are those `dash_meta` lists; a plugin's read tools come from the plugin's
 * descriptor.
 */
export const READ_TOOLS: ReadonlySet<string> = new Set(["dash_meta", "dash_records", "dash_calls", "status", "get"]);

/**
 * The core read tools that need kinds: proxied only while the latest `dash_meta` lists at least one
 * kind. A bare core registers neither tool, so without kinds they answer 404 without an MCP call.
 */
export const RECORD_TOOLS: ReadonlySet<string> = new Set(["dash_records", "get"]);

/** True when the metadata lists at least one kind. */
export function hasKinds(meta: unknown): boolean {
  const kinds = (meta as { kinds?: unknown } | null)?.kinds;
  return Array.isArray(kinds) && kinds.length > 0;
}

/** The shape of a generated write tool name: only used to answer UNAVAILABLE while `dash_meta` is not known yet. */
export const WRITE_TOOL_SHAPE = /^(add|edit|close)_[a-z][a-z0-9_]*$/;

/** The current Conduit `configHash` (from the latest `dash_meta`); the page compares it with the hash of its own first `dash_meta`. */
export const HEADER_CONFIG_HASH = "x-dashboard-config-hash";

/** A value that is safe as an HTTP header value: visible ASCII only. */
const HEADER_VALUE = /^[!-~]+$/;
export const HEADER_RETRY = "x-dashboard-retry";
/**
 * Marks an error answer of `POST /api/<tool>`: the page reads `body.error` only when this header is present, so an
 * addon result that has a top-level `error` key stays a result.
 */
export const HEADER_ERROR = "x-dashboard-error";
/** The active plugin ids, joined by `,`. */
export const HEADER_PLUGINS = "x-dashboard-plugins";
const HEADER_PLUGINS_VALUE = /^[a-z0-9,-]*$/;
/** The code of a plugin read tool while its plugin is not active (404, marked; the page does not take it for a lost connection). */
export const UNAVAILABLE_PLUGIN = "UNAVAILABLE_PLUGIN";
export const MESSAGE_UNAVAILABLE_PLUGIN = "this plugin is not active on the current Conduit session";

/** The addon tools (Conduit docs/DASHBOARD_API.md, `task` and `task_help`), proxied only for what a view of `dash_meta.addons` names. */
export const ADDON_TOOLS: ReadonlySet<string> = new Set(["task", "task_help", "dash_addon_jobs", "dash_addon_input"]);
/** The top-level keys each addon tool may carry; anything else (such as `session`) is refused without calling Conduit. */
const ADDON_TOOL_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  task: new Set(["addon", "action", "args"]),
  task_help: new Set(["addon", "action"]),
  dash_addon_jobs: new Set(["addon", "state", "limit"]),
  dash_addon_input: new Set(["addon", "requestKey"]),
};
const KEYED_TASK_KEYS = new Set(["addon", "action", "requestKey", "args"]);
/** Conduit's one neutral answer for an action that is unknown or not allowed (docs/DASHBOARD_API.md, `task` and `task_help`). */
export const MESSAGE_NOT_ALLOWED = "unknown or not allowed action";

export interface ApiReply {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

interface MetaWithWrite {
  kinds?: { write?: { noun?: unknown; tools?: unknown } | null }[];
}

const WRITE_VERBS: ReadonlySet<string> = new Set(["add", "edit", "close"]);

/**
 * The write tools `dash_meta` lists: `<verb>_<noun>` for each verb of `kinds[].write.tools` (Conduit docs/DASHBOARD_API.md:
 * `write: { noun; tools: ("add" | "edit" | "close")[] }`).
 */
export function writeToolsOf(meta: unknown): Set<string> {
  const out = new Set<string>();
  const kinds = (meta as MetaWithWrite | null)?.kinds;
  if (!Array.isArray(kinds)) return out;
  for (const k of kinds) {
    const noun = k?.write?.noun;
    const tools = k?.write?.tools;
    if (typeof noun !== "string" || !Array.isArray(tools)) continue;
    for (const verb of tools) if (typeof verb === "string" && WRITE_VERBS.has(verb)) out.add(`${verb}_${noun}`);
  }
  return out;
}

interface MetaWithAddons {
  addons?: { id?: unknown; views?: unknown[] }[];
}

/**
 * The actions named by each addon's report and upload views in `dash_meta`. Addons with no supported views have no entry.
 */
export function viewPairsOf(meta: unknown): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const addons = (meta as MetaWithAddons | null)?.addons;
  if (!Array.isArray(addons)) return out;
  for (const a of addons) {
    if (typeof a?.id !== "string" || !Array.isArray(a.views) || a.views.length === 0) continue;
    const actions = out.get(a.id) ?? new Set<string>();
    for (const v of a.views as ({ type?: unknown; action?: unknown } | null)[]) {
      if (isSupportedViewType(v?.type) && v.type !== "jobs" && typeof v.action === "string") actions.add(v.action);
    }
    if (actions.size > 0) out.set(a.id, actions);
  }
  return out;
}

function jobsViewOf(meta: unknown, addon: string): JobsView | undefined {
  const addons = (meta as MetaWithAddons | null)?.addons;
  if (!Array.isArray(addons)) return undefined;
  const views = addons.find((a) => a?.id === addon)?.views;
  return Array.isArray(views) ? views.find(isJobsView) : undefined;
}

/** True when the latest metadata authorizes the addon tool and the call has its allowed arguments. */
export function addonCallAllowed(tool: string, args: Record<string, unknown>, meta: unknown): boolean {
  if (typeof args.addon !== "string") return false;
  const keyedTask = tool === "task" && Object.hasOwn(args, "requestKey");
  const keys = keyedTask ? KEYED_TASK_KEYS : ADDON_TOOL_KEYS[tool];
  if (keys === undefined || !Object.keys(args).every((key) => keys.has(key))) return false;

  const jobs = jobsViewOf(meta, args.addon);
  if (tool === "dash_addon_jobs") {
    return jobs !== undefined &&
      (!Object.hasOwn(args, "state") || JOB_STATES.some((state) => state === args.state)) &&
      (!Object.hasOwn(args, "limit") || (typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 200));
  }
  if (tool === "dash_addon_input" || keyedTask) {
    if (jobs === undefined || typeof args.requestKey !== "string" || !JOB_REQUEST_KEY.test(args.requestKey)) return false;
    if (!keyedTask) return true;
    if (typeof args.args !== "object" || args.args === null || Array.isArray(args.args)) return false;
    const actionArgs = args.args as Record<string, unknown>;
    const count = Object.keys(actionArgs).length;
    return (args.action === jobs.checkAction && count === 0) ||
      (args.action === jobs.action && count === 1 && (actionArgs.decision === "start" || actionArgs.decision === "discard"));
  }

  const actions = viewPairsOf(meta).get(args.addon);
  if (tool === "task_help") {
    if (!Object.hasOwn(args, "action")) return jobs !== undefined || actions !== undefined;
    if (jobs !== undefined && [jobs.draftAction, jobs.action, jobs.checkAction].some((action) => action === args.action)) return true;
  }
  return typeof args.action === "string" && actions?.has(args.action) === true;
}

export interface ApiRequest {
  tool: string;
  body: string;
  retry: boolean;
}

/** The ids of the plugins whose read tools the session advertises in full; none when the list is unknown. */
export function activePluginIds(plugins: PluginSet, tools: ReadonlySet<string> | null): string[] {
  if (tools === null) return [];
  return plugins.plugins.filter((p) => p.readTools.every((t) => tools.has(t))).map((p) => p.id);
}

type ApiClient = Pick<ConduitClient, "call" | "meta" | "state" | "retry" | "tools">;

/**
 * One API request. `plugins`: the registered plugins (`run.ts`); without it no plugin tool is routed and no `x-dashboard-plugins` is
 * sent.
 */
export async function handleApi(client: ApiClient, req: ApiRequest, plugins?: PluginSet): Promise<ApiReply | null> {
  const meta = client.meta();
  const addonTool = ADDON_TOOLS.has(req.tool);
  const plugin = plugins?.tools.get(req.tool);
  const known = READ_TOOLS.has(req.tool) || addonTool || plugin !== undefined || writeToolsOf(meta).has(req.tool);
  if (!known && !(meta === null && WRITE_TOOL_SHAPE.test(req.tool))) return null;
  // A known meta without kinds: `dash_records` and `get` are not routes. Before the first meta the call below answers UNAVAILABLE
  // (no session, no MCP call); after a retry the check runs again on the meta the retry left.
  const recordTool = RECORD_TOOLS.has(req.tool);
  const recordRefused = (m: unknown): boolean => recordTool && m !== null && !hasKinds(m);
  if (recordRefused(meta)) return null;
  const reply = (status: number, body: unknown): ApiReply => toolReply(client, status, body, plugins);
  const errorReply = (status: number, error: { code: string; message: string; details?: unknown }): ApiReply => markedReply(client, status, error, plugins);

  let args: unknown;
  try {
    args = req.body.trim() === "" ? {} : JSON.parse(req.body);
  } catch {
    args = undefined;
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return errorReply(400, { code: "INVALID_REQUEST", message: "the request body must be a JSON object of tool arguments" });
  }
  const input = args as Record<string, unknown>;

  if (addonTool) {
    if (meta === null) return errorReply(503, { code: "UNAVAILABLE", message: client.state().status === "no-dashboard" ? MESSAGE_NO_DASHBOARD : MESSAGE_UNAVAILABLE });
    // Refused here, never sent: the same neutral answer as Conduit's, so the page draws the view's "not available" state.
    if (!addonCallAllowed(req.tool, input, meta)) return errorReply(200, { code: "INVALID_REQUEST", message: MESSAGE_NOT_ALLOWED });
  }
  // A plugin read on a ready session that does not advertise all the plugin's tools: refused without an MCP call. Without a ready
  // session the call below answers UNAVAILABLE (a lost connection, also without an MCP call).
  const pluginRefused = (): boolean =>
    plugins !== undefined && plugin !== undefined && client.state().status === "ready" && !activePluginIds(plugins, client.tools()).includes(plugin.id);
  const refusePlugin = (): ApiReply => errorReply(404, { code: UNAVAILABLE_PLUGIN, message: MESSAGE_UNAVAILABLE_PLUGIN });
  if (pluginRefused()) return refusePlugin();

  if (req.retry) {
    await client.retry();
    if (addonTool && !addonCallAllowed(req.tool, input, client.meta())) {
      return errorReply(200, { code: "INVALID_REQUEST", message: MESSAGE_NOT_ALLOWED });
    }
    // The checks run again on the session the retry left.
    if (pluginRefused()) return refusePlugin();
    if (recordRefused(client.meta())) return null;
  }
  // No await between the last check and `call`, which takes the current session synchronously: the call goes to the session checked.
  const answer: ToolAnswer = await client.call(req.tool, input);
  if (answer.ok) return reply(200, answer.value);
  return errorReply(answer.error.code === "UNAVAILABLE" ? 503 : 200, answer.error);
}

/** A tool's own answer: never marked as an error, whatever keys it has. */
function toolReply(client: Pick<ConduitClient, "state" | "tools">, status: number, body: unknown, plugins?: PluginSet): ApiReply {
  const state = client.state();
  const hash = state.configHash;
  const headers: Record<string, string> = hash !== null && HEADER_VALUE.test(hash) ? { [HEADER_CONFIG_HASH]: hash } : {};
  // Sent (even empty) while a ready session exists; never without one.
  if (plugins !== undefined && state.status === "ready") {
    const value = activePluginIds(plugins, client.tools()).join(",");
    if (HEADER_PLUGINS_VALUE.test(value)) headers[HEADER_PLUGINS] = value;
  }
  return { status, body, headers };
}

/** An error answer `{ error: { code, message, details? } }`: it carries the error marker. */
function markedReply(client: Pick<ConduitClient, "state" | "tools">, status: number, error: { code: string; message: string; details?: unknown }, plugins?: PluginSet): ApiReply {
  const r = toolReply(client, status, { error }, plugins);
  return { ...r, headers: { ...r.headers, [HEADER_ERROR]: "1" } };
}

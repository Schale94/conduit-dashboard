/**
 * The one API module: POST /api/<tool> with a 10 s timeout. The answer is the tool's JSON or
 * `{ error: { code, message, details? } }`; a network failure or timeout becomes UNAVAILABLE, so the UI shows the banner.
 * The body is read as an error only when the answer carries the error marker header, so a tool answer with a
 * top-level `error` key (an addon result) stays a result. With `localTimeout` a call that gets no answer in time is the page's own
 * `TIMEOUT` code instead of UNAVAILABLE: the view shows it, and the connection state does not change.
 */
import { browserEnv, isTokenOrigin, markUnpaired, pairingHeaders, retryAfter401, TOKEN_HEADER, UNPAIRED, UNPAIRED_MESSAGE } from "./pairing.js";

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * `configHash`: the current Conduit config hash the dashboard process sends with the answer, or null. `plugins`: the raw value of
 * `x-dashboard-plugins` (the active plugin ids), or null when the answer did not carry it.
 */
export type ApiResult<T> =
  | { ok: true; value: T; configHash: string | null; plugins?: string | null }
  | { ok: false; error: ApiError; configHash: string | null; plugins?: string | null };

const TIMEOUT_MS = 10_000;
/** Maximum UTF-8 size of a JSON request to the dashboard. Shared with the HTTP server. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The page's own code for a call without an answer within the timeout (never sent by the server). */
export const LOCAL_TIMEOUT = "TIMEOUT";
export const TIMEOUT_MESSAGE = "No answer within 10 s; the action may still be running";
/** The header of the dashboard process that marks an error answer (src/api.ts `HEADER_ERROR`). */
export const HEADER_ERROR = "x-dashboard-error";
/**
 * The code of a plugin tool while the plugin is not active (404, marked). An answer of the dashboard process about one plugin, not a
 * lost connection: it reaches the view as an error like any other code, never as UNAVAILABLE.
 */
export const UNAVAILABLE_PLUGIN = "UNAVAILABLE_PLUGIN";

/** Reads one answer of the dashboard process: the body is an error only when the error marker is present. */
export function readAnswer<T>(status: number, ok: boolean, marked: boolean, body: unknown, configHash: string | null, allowNull = false): ApiResult<T> {
  if (marked) {
    const error = (body as { error?: ApiError } | null)?.error;
    if (error !== null && typeof error === "object" && typeof error.code === "string" && typeof error.message === "string") return { ok: false, error, configHash };
    return { ok: false, error: { code: "UNAVAILABLE", message: `The dashboard answered HTTP ${status}` }, configHash };
  }
  if (!ok || body === undefined || (body === null && !allowNull)) return { ok: false, error: { code: "UNAVAILABLE", message: `The dashboard answered HTTP ${status}` }, configHash };
  return { ok: true, value: body as T, configHash };
}

export async function callTool<T>(tool: string, args: Record<string, unknown> = {}, opts: { retry?: boolean; localTimeout?: boolean } = {}): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const pairing = browserEnv();
    const headers: Record<string, string> = { "content-type": "application/json", ...pairingHeaders(pairing) };
    if (opts.retry === true) headers["x-dashboard-retry"] = "1";
    const res = await fetch(`/api/${encodeURIComponent(tool)}`, { method: "POST", headers, body: JSON.stringify(args), signal: controller.signal, cache: "no-store" });
    // A 401 never reached Conduit, so sending the same call again with another token is safe.
    if (res.status === 401 && pairing.hostname !== "") {
      if (isTokenOrigin(pairing) && retryAfter401(pairing, headers[TOKEN_HEADER])) return await callTool<T>(tool, args, opts);
      markUnpaired();
      return { ok: false, error: { code: UNPAIRED, message: UNPAIRED_MESSAGE }, configHash: null };
    }
    const configHash = res.headers.get("x-dashboard-config-hash");
    const plugins = res.headers.get("x-dashboard-plugins");
    const body: unknown = await res.json().catch(() => undefined);
    return { ...readAnswer<T>(res.status, res.ok, res.headers.get(HEADER_ERROR) === "1", body, configHash, tool === "dash_addon_jobs"), plugins };
  } catch {
    if (controller.signal.aborted && opts.localTimeout === true) return { ok: false, error: { code: LOCAL_TIMEOUT, message: TIMEOUT_MESSAGE }, configHash: null };
    return {
      ok: false,
      error: { code: "UNAVAILABLE", message: controller.signal.aborted ? "The dashboard did not answer within 10 s" : "The dashboard is not reachable" },
      configHash: null,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

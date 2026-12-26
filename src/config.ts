/**
 * The dashboard's own config: checked by `config/dashboard.config.schema.json` and by a loopback check of
 * `conduitUrl`. The token is read from the environment variable the config names; errors name the variable, never a value.
 */
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/client/validators/cf-worker";
import { REMOTE_TOKEN_MIN_LENGTH, REMOTE_TOKEN_SHAPE } from "./client/tokenShape.js";

export interface DashboardConfig {
  version: 1;
  port: number;
  conduitUrl: string;
  tokenEnv: string;
  /** The environment variable that holds the page token; absent means `DEFAULT_PAGE_TOKEN_ENV`. */
  pageTokenEnv?: string;
  /** Optional extra Host for phone access inside a private tailnet; see `config/dashboard.config.schema.json`. */
  remote?: RemoteConfig;
}

export interface RemoteConfig {
  /** The Host header as the browser sends it: `<label>.<label>[.<label>...].ts.net[:<port>]`. */
  host: string;
  /** The environment variable that holds the remote token. */
  tokenEnv: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** The env variable that names the config path when `--config` is not given. */
export const CONFIG_PATH_ENV = "CONDUIT_DASHBOARD_CONFIG";
/** The variable of the page token when the config has no `pageTokenEnv`. */
export const DEFAULT_PAGE_TOKEN_ENV = "CONDUIT_DASHBOARD_PAGE_TOKEN";

let schemaPromise: Promise<object> | undefined;

/** The schema is part of the program (loaded as a JSON module, not through `DashboardFiles`). */
function loadSchema(): Promise<object> {
  schemaPromise ??= import(new URL("../config/dashboard.config.schema.json", import.meta.url).href, { with: { type: "json" } }).then(
    (m: { default: object }) => m.default,
  );
  return schemaPromise;
}

function parseJson(text: string): Result<unknown> {
  try {
    // A leading byte order mark is dropped: Windows PowerShell 5.1 (`Set-Content -Encoding utf8`) and some editors write one.
    return { ok: true, value: JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text) as unknown };
  } catch {
    return { ok: false, error: "config is not valid JSON" };
  }
}

/** Loopback only: exactly http://127.0.0.1:<port>/mcp, the address Conduit binds and checks in its Host rule. */
export function checkConduitUrl(raw: string): Result<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "conduitUrl is not a URL" };
  }
  const port = Number(url.port);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/mcp" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return { ok: false, error: "conduitUrl must be http://127.0.0.1:<port>/mcp (loopback only)" };
  }
  return { ok: true, value: url };
}

export async function parseConfig(text: string): Promise<Result<DashboardConfig>> {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const validate = new CfWorkerJsonSchemaValidator({ draft: "2020-12" }).getValidator<DashboardConfig>(await loadSchema());
  const checked = validate(parsed.value);
  if (!checked.valid) return { ok: false, error: `config does not match dashboard.config.schema.json: ${checked.errorMessage}` };
  const url = checkConduitUrl(checked.data.conduitUrl);
  if (!url.ok) return url;
  const page = checked.data.pageTokenEnv ?? DEFAULT_PAGE_TOKEN_ENV;
  if (page === checked.data.tokenEnv) {
    return { ok: false, error: "pageTokenEnv must differ from tokenEnv: the page token is not the Conduit token" };
  }
  if (checked.data.remote !== undefined && checked.data.remote.tokenEnv === checked.data.tokenEnv) {
    return { ok: false, error: "remote.tokenEnv must differ from tokenEnv: the remote token is not the Conduit token" };
  }
  if (checked.data.remote !== undefined && checked.data.remote.tokenEnv === page) {
    return { ok: false, error: "remote.tokenEnv must differ from pageTokenEnv: the remote token is not the page token" };
  }
  return { ok: true, value: checked.data };
}

/** `--components` reads only `port` from the config; everything else may be absent or invalid. */
export function parseComponentsPort(text: string): Result<number> {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const port = typeof parsed.value === "object" && parsed.value !== null ? (parsed.value as { port?: unknown }).port : undefined;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return { ok: false, error: "config needs an integer port between 1024 and 65535" };
  }
  return { ok: true, value: port };
}

/** The token, read once at start. A missing or empty variable refuses the start and names only the variable. */
export function resolveToken(config: DashboardConfig, env: Readonly<Record<string, string | undefined>>): Result<string> {
  const value = env[config.tokenEnv];
  if (value === undefined || value === "") return { ok: false, error: `environment variable ${config.tokenEnv} is not set` };
  return { ok: true, value };
}

export { REMOTE_TOKEN_MIN_LENGTH };

/**
 * The remote token, read once at start. A missing, empty or too short variable is not an error: the remote Host stays off and the
 * reason (never a value) goes to the log. A value outside the one token shape (`REMOTE_TOKEN_SHAPE`: printable ASCII without space, 32 to 256
 * characters, shared with the page) is `bad-shape`. Only the reason code and the variable name leave this function.
 */
export function resolveRemoteToken(remote: Pick<RemoteConfig, "tokenEnv">, env: Readonly<Record<string, string | undefined>>): { ok: true; value: string } | { ok: false; reason: "not-set" | "empty" | "too-short" | "bad-shape" } {
  const value = env[remote.tokenEnv];
  if (value === undefined) return { ok: false, reason: "not-set" };
  if (value === "") return { ok: false, reason: "empty" };
  if (value.length < REMOTE_TOKEN_MIN_LENGTH) return { ok: false, reason: "too-short" };
  if (!REMOTE_TOKEN_SHAPE.test(value)) return { ok: false, reason: "bad-shape" };
  return { ok: true, value };
}

/** Inside the token shape, but a browser changes them in an address fragment, so a browser could never be paired with such a value. */
const CHANGED_IN_A_LINK = /["<>`]/;

/** The page token, read once at start. Unlike the remote token it is required: without it the start is refused. Errors name the variable, never a value. */
export function resolvePageToken(config: DashboardConfig, env: Readonly<Record<string, string | undefined>>, conduitToken: string): Result<string> {
  const name = config.pageTokenEnv ?? DEFAULT_PAGE_TOKEN_ENV;
  const r = resolveRemoteToken({ tokenEnv: name }, env);
  if (!r.ok) {
    return r.reason === "not-set" || r.reason === "empty"
      ? { ok: false, error: `environment variable ${name} is not set: it holds the page token (docs/SETUP.md, "Page token")` }
      : { ok: false, error: `environment variable ${name} is not a valid page token (${r.reason}): use 32 to 256 printable ASCII characters without a space` };
  }
  if (CHANGED_IN_A_LINK.test(r.value)) {
    return { ok: false, error: `environment variable ${name} is not a valid page token: a browser changes the characters ", <, > and \` in a link, so use a value without them` };
  }
  if (r.value === conduitToken) return { ok: false, error: `environment variable ${name} holds the Conduit token: the page token must be a different value` };
  return r;
}

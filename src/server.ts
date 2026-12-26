/**
 * The dashboard's HTTP server: Node `http`, no framework, 127.0.0.1 only.
 *
 * Request checks: Host is 127.0.0.1:<port> or localhost:<port>; every non-GET request has Origin = http:// + that Host, a JSON
 * Content-Type (403), in app mode the token of that Host in `X-Conduit-Dash-Token` (401), and a body of at most 1 MiB (413). On a loopback
 * Host that is the page token, on the remote Host the remote token. A GET needs no token. Every response carries the security headers; there are no CORS headers.
 * An optional remote Host (app mode only) is one more allowed Host, for `tailscale serve` inside a private tailnet: a GET
 * needs nothing more; every non-GET request needs Origin = https:// + that Host (403) and the remote token (401).
 * Without a token (`token: null`) the remote Host is off and every request to it is 403, as for any unknown Host.
 * Routes: GET for the listed assets; POST /api/<tool> in app mode; nothing else.
 * With plugins (app mode only): GET /plugins/<id>/<name> for the names of each plugin's manifest,
 * and a generated /plugins.js that takes precedence over the stub asset.
 */
import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isJsonContentType } from "@modelcontextprotocol/client";
import { ASSET_LIST_NAME, assetTable, type ServeMode } from "./assets.js";
import { HEADER_RETRY, type ApiReply, type ApiRequest } from "./api.js";
import { MAX_BODY_BYTES } from "./client/api.js";
import { TOKEN_HEADER } from "./client/pairing.js";
import type { DashboardFiles } from "./dashboardFiles.js";
import { NO_PLUGINS, PLUGIN_INDEX, pluginsModule, type PluginSet } from "./dashboardPlugins.js";
import type { Logger } from "./log.js";

export const BIND_ADDRESS = "127.0.0.1";
export { MAX_BODY_BYTES };
const API_PREFIX = "/api/";
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const PLUGINS_MODULE = "/plugins.js";
const JS_TYPE = "text/javascript; charset=utf-8";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export interface ServerOptions {
  /** The port from the config. 0 asks the OS for a free port (the config schema itself allows 1024..65535 only). */
  port: number;
  mode: ServeMode;
  files: DashboardFiles;
  log: Logger;
  /** The API handler (app mode only); null means the tool is not a route (404). */
  api?: (req: ApiRequest) => Promise<ApiReply | null>;
  /** The checked plugins; served in app mode only. */
  plugins?: PluginSet;
  /** The token of every non-GET request on a loopback Host; required in app mode. */
  pageToken?: string;
  /** The extra Host and its token (app mode only); `token: null` keeps the Host off. */
  remote?: { host: string; token: string | null };
}

export interface RunningServer {
  /** The address the server is really bound to. */
  readonly address: string;
  readonly port: number;
  close(): Promise<void>;
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    size += b.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Constant-time comparison of equal-length buffers; a length difference is a plain mismatch. */
function tokenMatches(expected: Buffer, given: string | string[] | undefined): boolean {
  if (typeof given !== "string") return false;
  const buf = Buffer.from(given, "utf8");
  return buf.length === expected.length && timingSafeEqual(buf, expected);
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body), "cache-control": "no-store", ...extra });
  res.end(body);
}

function sendEmpty(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  send(res, status, "", "text/plain; charset=utf-8", extra);
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const { files, log, mode } = opts;
  const listJson = await files.readAsset(ASSET_LIST_NAME);
  if (listJson === null) throw new Error("dist/public/assets.json is missing: run npm run build");
  const assets = assetTable(listJson.toString("utf8"), mode);
  // The sheet never serves a plugin: its /plugins.js is the stub asset and every /plugins/... path is 404.
  const plugins = mode === "app" ? (opts.plugins ?? NO_PLUGINS) : NO_PLUGINS;

  /** The generated /plugins.js, or null (the stub is served) when a plugin's index.js is no longer readable inside its folder. */
  async function generatedPluginsModule(): Promise<string | null> {
    for (const p of plugins.plugins) {
      const index = await files.readPluginFile(p.assetsDir, PLUGIN_INDEX);
      if (!index.found) {
        log.event("plugins_module_stub", { plugin: p.id, reason: index.reason });
        return null;
      }
    }
    return pluginsModule(plugins.plugins);
  }

  // The remote Host is served in app mode only, and only with a token.
  const remoteHost = mode === "app" && opts.remote?.token != null ? opts.remote.host : null;
  const remoteToken = mode === "app" && opts.remote?.token != null ? Buffer.from(opts.remote.token, "utf8") : null;
  // The page token is required in app mode. An empty one would match an empty header, so it is refused here too.
  let pageToken: Buffer | null = null;
  if (mode === "app") {
    if (opts.pageToken === undefined || opts.pageToken === "") throw new Error("app mode needs a page token");
    pageToken = Buffer.from(opts.pageToken, "utf8");
  }

  let boundPort = opts.port;
  const allowedHosts = (): Set<string> => new Set([`${BIND_ADDRESS}:${boundPort}`, `localhost:${boundPort}`]);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);

    // 1. Host (DNS rebinding).
    const host = req.headers.host;
    const remote = remoteHost !== null && host === remoteHost;
    if (typeof host !== "string" || (!remote && !allowedHosts().has(host))) {
      log.event("request_rejected", { reason: "host", status: 403 });
      return sendEmpty(res, 403);
    }

    const rawUrl = req.url ?? "/";
    const q = rawUrl.indexOf("?");
    const path = q >= 0 ? rawUrl.slice(0, q) : rawUrl;

    if (req.method === "GET") {
      if (plugins.plugins.length > 0) {
        if (path === PLUGINS_MODULE) {
          const text = await generatedPluginsModule();
          if (text !== null) return send(res, 200, text, JS_TYPE);
        }
        const route = plugins.routes.get(path);
        if (route !== undefined) {
          const file = await files.readPluginFile(route.plugin.assetsDir, route.name);
          if (file.found) return send(res, 200, file.bytes, route.type);
          if (file.reason === "outside") log.event("plugin_file_refused", { plugin: route.plugin.id, name: route.name, reason: "outside" });
          return sendEmpty(res, 404);
        }
      }
      const entry = assets.get(path);
      if (entry === undefined) return sendEmpty(res, 404);
      const bytes = await files.readAsset(entry.name);
      if (bytes === null) return sendEmpty(res, 404);
      return send(res, 200, bytes, entry.type);
    }

    // 2. Every non-GET request: Origin equals http:// + the validated Host (https:// on the remote Host), and a JSON Content-Type.
    //    Otherwise 403, no detail.
    if (req.headers.origin !== `${remote ? "https" : "http"}://${host}` || !isJsonContentType(req.headers["content-type"])) {
      log.event("request_rejected", { reason: remote ? "remote-origin" : "origin-or-content-type", status: 403 });
      return sendEmpty(res, 403);
    }
    // 3. App mode: the token of this Host (the remote token on the remote Host, the page token on loopback). The Host header is chosen by the
    //    client, so it only selects which token is needed, never whether one is needed. The log names the reason, never a header value.
    const expected = remote ? remoteToken : pageToken;
    if (mode === "app" && (expected === null || !tokenMatches(expected, req.headers[TOKEN_HEADER]))) {
      log.event("request_rejected", { reason: remote ? "remote-token" : "page-token", status: 401 });
      return sendEmpty(res, 401);
    }

    let body: string;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e instanceof BodyTooLarge) {
        log.event("request_rejected", { reason: "body-size", status: 413 });
        return sendEmpty(res, 413, { connection: "close" });
      }
      throw e;
    }

    if (req.method !== "POST" || opts.api === undefined || !path.startsWith(API_PREFIX)) return sendEmpty(res, 404);
    const tool = path.slice(API_PREFIX.length);
    if (!TOOL_NAME.test(tool)) return sendEmpty(res, 404);
    const reply = await opts.api({ tool, body, retry: req.headers[HEADER_RETRY] === "1" });
    if (reply === null) return sendEmpty(res, 404);
    send(res, reply.status, JSON.stringify(reply.body), "application/json; charset=utf-8", reply.headers);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      log.event("request_error", { message: e instanceof Error ? e.name : "error" });
      if (!res.headersSent) {
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
        sendEmpty(res, 500);
      } else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, BIND_ADDRESS, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const bound = server.address() as { address: string; port: number };
  boundPort = bound.port;
  log.event("listening", { url: `http://${bound.address}:${boundPort}/`, mode });

  return {
    address: bound.address,
    get port() {
      return boundPort;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Test seams: an MCP stub session, a manual timer, a spy `DashboardFiles`, a log sink and a raw HTTP request helper. */
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { DashboardFiles } from "../dashboardFiles.js";
import type { CheckedPlugin, PluginSet } from "../dashboardPlugins.js";
import { createFiles } from "../files.js";
import type { Logger } from "../log.js";
import { TransportFailure, type FailureKind, type McpSession, type SessionFactory, type Timer, type ToolAnswer } from "../mcpClient.js";
import { probePlugin } from "./probe/server.js";
import { DASH_CALLS, DASH_CONTEXTS, DASH_HOURS, DASH_RECORDS, GET_ANSWER, META_HASH_A, STATUS, dashMeta } from "./fixtures.js";

/** The page token of the in-process tests: the variable has the default name, so configs without `pageTokenEnv` work. */
export const PAGE_TOKEN = "fake-page-token-for-tests-only-0123456789";
export const PAGE_ENV = { CONDUIT_DASHBOARD_PAGE_TOKEN: PAGE_TOKEN };

export interface StubControl {
  /** Number of sessions the factory opened. */
  opened: number;
  /** Tool calls in order. */
  calls: { tool: string; args: Record<string, unknown> }[];
  /** When set, the next connect fails with this kind (cleared after use unless `sticky`). */
  connectFailure: FailureKind | null;
  sticky: boolean;
  /** When set, every call of the current session fails with this kind. */
  callFailure: FailureKind | null;
  /** The configHash `dash_meta` answers. */
  configHash: string;
  /** False: `dash_meta` is unknown (a Conduit without the dashboard role). */
  hasDashMeta: boolean;
  /** Answers by tool name; a function gets the arguments. */
  answers: Record<string, ToolAnswer | ((args: Record<string, unknown>) => ToolAnswer)>;
  /** Tool lists fetched: the session advertises `dash_meta` and every tool of `answers`, minus `hidden`. */
  toolLists: number;
  /** Tools left out of the list (they still answer: a list that lags behind the session). */
  hidden: Set<string>;
  /** When true, the tool list fails. */
  listFailure: boolean;
}

export function stubSessions(): { control: StubControl; factory: SessionFactory } {
  const control: StubControl = {
    opened: 0,
    calls: [],
    connectFailure: null,
    sticky: false,
    callFailure: null,
    configHash: META_HASH_A,
    hasDashMeta: true,
    answers: {
      status: { ok: true, value: STATUS },
      dash_records: { ok: true, value: DASH_RECORDS },
      dash_calls: { ok: true, value: DASH_CALLS },
      dash_contexts: { ok: true, value: DASH_CONTEXTS },
      dash_hours: { ok: true, value: DASH_HOURS },
      get: { ok: true, value: GET_ANSWER },
      add_task: { ok: false, error: { code: "INVALID", message: "record does not match the schema", details: { issues: [{ path: "/title", message: "required" }] } } },
    },
    toolLists: 0,
    hidden: new Set(),
    listFailure: false,
  };
  const factory: SessionFactory = async () => {
    if (control.connectFailure !== null) {
      const kind = control.connectFailure;
      if (!control.sticky) control.connectFailure = null;
      throw new TransportFailure(kind, "stub connect failure");
    }
    control.opened++;
    let closed = false;
    const session: McpSession = {
      async callTool(tool, args) {
        if (closed) throw new TransportFailure("network", "stub session closed");
        control.calls.push({ tool, args });
        if (control.callFailure !== null) throw new TransportFailure(control.callFailure, "stub call failure");
        if (tool === "dash_meta") {
          if (!control.hasDashMeta) throw new TransportFailure("protocol", "unknown tool");
          return { ok: true, value: dashMeta(control.configHash) };
        }
        const a = control.answers[tool];
        if (a === undefined) throw new TransportFailure("protocol", "unknown tool");
        return typeof a === "function" ? a(args) : a;
      },
      async listTools() {
        if (closed) throw new TransportFailure("network", "stub session closed");
        control.toolLists++;
        if (control.listFailure) throw new TransportFailure("protocol", "stub list failure");
        return ["dash_meta", ...Object.keys(control.answers)].filter((t) => !control.hidden.has(t));
      },
      async close() {
        closed = true;
      },
    };
    return session;
  };
  return { control, factory };
}

/** A timer that only fires when the test says so. */
export class ManualTimer implements Timer {
  pending: { fn: () => Promise<void>; ms: number; id: number }[] = [];
  private next = 1;
  set(fn: () => Promise<void>, ms: number): unknown {
    const id = this.next++;
    this.pending.push({ fn, ms, id });
    return id;
  }
  clear(handle: unknown): void {
    this.pending = this.pending.filter((p) => p.id !== handle);
  }
  /** Delays of the scheduled callbacks. */
  delays(): number[] {
    return this.pending.map((p) => p.ms);
  }
  /** Fires the oldest scheduled callback and waits for the attempt it started. */
  async fire(): Promise<void> {
    const p = this.pending.shift();
    if (p === undefined) throw new Error("nothing scheduled");
    await p.fn();
  }
}

export interface SpyFiles extends DashboardFiles {
  configReads: number;
  assetReads: string[];
  /** Plugin file reads as `<name>`. */
  pluginReads: string[];
}

/** The real `files.ts` for assets (the built dist/public), a config from memory, and a record of every read. */
export function spyFiles(configText: string): SpyFiles {
  const real = createFiles("unused-config-path");
  const spy: SpyFiles = {
    configReads: 0,
    assetReads: [],
    pluginReads: [],
    async readConfig() {
      spy.configReads++;
      return configText;
    },
    async readAsset(name) {
      spy.assetReads.push(name);
      return real.readAsset(name);
    },
    async readPluginFile(dir, name) {
      spy.pluginReads.push(name);
      return real.readPluginFile(dir, name);
    },
  };
  return spy;
}

/** The names in the built asset list. */
export async function listedAssetNames(): Promise<Set<string>> {
  const text = await readFile(fileURLToPath(new URL("../public/assets.json", import.meta.url)), "utf8");
  return new Set((JSON.parse(text) as { assets: { name: string }[] }).assets.map((a) => a.name));
}

export function memoryLog(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    event(name, fields = {}) {
      lines.push(JSON.stringify({ event: name, ...fields }));
    },
  };
}

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** A raw HTTP request with exact headers (fetch cannot set Host). Waits for the response to end. */
export function request(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer }): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { host: `127.0.0.1:${port}`, ...o.headers }, setHost: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** Headers of a valid API call from the paired dashboard page on this port. */
export function apiHeaders(port: number, extra: Record<string, string> = {}): Record<string, string> {
  return { origin: `http://127.0.0.1:${port}`, "content-type": "application/json", "x-conduit-dash-token": PAGE_TOKEN, ...extra };
}

/**
 * The shell's synthetic test plugin (the probe, `src/test/probe/server.ts`) as a checked plugin set, for tests that call `handleApi`
 * directly: its read tool `probe_read` is routed while the session advertises it. No file is read (the routes of its client are
 * not needed by the API).
 */
export function probePluginSet(): PluginSet {
  const checked: CheckedPlugin = { ...probePlugin, styles: [] };
  return { plugins: [checked], routes: new Map(), tools: new Map(probePlugin.readTools.map((t) => [t, checked])) };
}

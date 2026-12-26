/**
 * The dashboard's connection to Conduit.
 *
 * - On a network error or an HTTP 404 (session not found after a Conduit restart) the session is closed and a new one is opened.
 * - Backoff: 1 s, doubling to 30 s. A user retry resets it and tries at once.
 * - After every (re)connect `dash_meta` is fetched again. The latest `configHash` is in the state (the API sends it with every answer, so
 *   each page judges "config changed" from its own first `dash_meta`); a hash other than the process's first one is logged once.
 * - A Conduit without a dashboard client for this token (403, or no `dash_meta`) is reported as such and retried the same way.
 * - On every connect, before "ready", the session's tool list is fetched as well and bound to that session: a plugin is
 *   active only while the current session advertises all its read tools. A failed list is logged and leaves the list unknown (every
 *   plugin inactive); the session is still used for the core.
 *
 * Every outside effect comes through a seam: the session factory (SDK or test stub) and the timer.
 */
import type { Logger } from "./log.js";

export type FailureKind = "network" | "session-gone" | "forbidden" | "unauthorized" | "protocol";

/** A transport-level failure, classified. The SDK session maps SDK errors to these; the test stub throws them directly. */
export class TransportFailure extends Error {
  constructor(
    public readonly kind: FailureKind,
    message: string,
  ) {
    super(message);
    this.name = "TransportFailure";
  }
}

export interface ToolError {
  code: string;
  message: string;
  details?: unknown;
}

export type ToolAnswer = { ok: true; value: unknown } | { ok: false; error: ToolError };

export interface McpSession {
  /** Resolves with Conduit's answer or its error; rejects with `TransportFailure` when the call did not get an answer. */
  callTool(name: string, args: Record<string, unknown>): Promise<ToolAnswer>;
  /** The names of every tool the session advertises (all pages). A session without it has an unknown tool list. */
  listTools?(): Promise<string[]>;
  close(): Promise<void>;
}

export type SessionFactory = () => Promise<McpSession>;

export interface Timer {
  /** Calls `fn` after `ms`. `fn` returns the reconnect attempt's promise, so a test timer can await what it fired. */
  set(fn: () => Promise<void>, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realTimer: Timer = {
  set: (fn, ms) => {
    const h = setTimeout(() => void fn(), ms);
    h.unref();
    return h;
  },
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type ConnectionStatus = "starting" | "ready" | "unavailable" | "no-dashboard";

export interface ConnectionState {
  status: ConnectionStatus;
  /** The process saw a `configHash` other than its first one (logged; the page judges per page load from `configHash`). */
  configChanged: boolean;
  /** The `configHash` of the latest `dash_meta` answer, or null before the first. */
  configHash: string | null;
  /** Delay of the scheduled next attempt, or null when none is scheduled. */
  nextRetryMs: number | null;
}

export const INITIAL_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 30_000;

export const MESSAGE_UNAVAILABLE = "Conduit is not reachable";
export const MESSAGE_UNREADABLE = "Conduit gave an answer the dashboard cannot read";
export const MESSAGE_NO_DASHBOARD = "Conduit has no dashboard client for this token";

interface DashMetaLike {
  configHash?: unknown;
}

export interface ConduitClientOptions {
  connect: SessionFactory;
  timer?: Timer;
  log: Logger;
}

export class ConduitClient {
  private readonly connectSession: SessionFactory;
  private readonly timer: Timer;
  private readonly log: Logger;
  private session: McpSession | null = null;
  private status: ConnectionStatus = "starting";
  private backoffMs = INITIAL_BACKOFF_MS;
  private timerHandle: unknown = null;
  private scheduledMs: number | null = null;
  private attempt: Promise<void> | null = null;
  private firstHash: string | null = null;
  private lastHash: string | null = null;
  private configChanged = false;
  private lastMeta: unknown = null;
  /** The tool list of the current session, or null (before a session, or when its list could not be fetched). */
  private sessionTools: ReadonlySet<string> | null = null;
  private closed = false;

  constructor(opts: ConduitClientOptions) {
    this.connectSession = opts.connect;
    this.timer = opts.timer ?? realTimer;
    this.log = opts.log;
  }

  state(): ConnectionState {
    return { status: this.status, configChanged: this.configChanged, configHash: this.lastHash, nextRetryMs: this.scheduledMs };
  }

  /** The latest `dash_meta` answer, or null before the first successful connect. */
  meta(): unknown {
    return this.lastMeta;
  }

  /** The tools the current ready session advertises, or null when there is no ready session or its list is unknown. */
  tools(): ReadonlySet<string> | null {
    return this.status === "ready" && this.session !== null ? this.sessionTools : null;
  }

  /** The first connect attempt. Never rejects; a failure schedules the next attempt. */
  start(): Promise<void> {
    return this.connectNow();
  }

  /** A user retry: resets the backoff and tries at once (or joins the attempt in flight). */
  retry(): Promise<void> {
    this.backoffMs = INITIAL_BACKOFF_MS;
    if (this.status === "ready") return Promise.resolve();
    this.cancelTimer();
    return this.connectNow();
  }

  async call(tool: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    const session = this.session;
    if (this.status !== "ready" || session === null) return this.unavailable();
    try {
      const answer = await session.callTool(tool, args);
      if (tool === "dash_meta" && answer.ok) this.takeMeta(answer.value);
      return answer;
    } catch (e) {
      const kind = e instanceof TransportFailure ? e.kind : "protocol";
      if (kind === "protocol") {
        this.log.event("conduit_call_failed", { tool, kind });
        // The session is fine; this one answer cannot be read. Not a lost connection: no banner, no recovery.
        return { ok: false, error: { code: "INTERNAL_ERROR", message: MESSAGE_UNREADABLE } };
      }
      // Network error, 404 (session gone after a restart), 401 or 403: drop the session and reconnect with backoff.
      if (this.session === session) this.drop(kind);
      return this.unavailable();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.cancelTimer();
    const s = this.session;
    this.session = null;
    if (s !== null) await s.close().catch(() => undefined);
  }

  private unavailable(): ToolAnswer {
    return { ok: false, error: { code: "UNAVAILABLE", message: this.status === "no-dashboard" ? MESSAGE_NO_DASHBOARD : MESSAGE_UNAVAILABLE } };
  }

  private takeMeta(value: unknown): void {
    this.lastMeta = value;
    const hash = (value as DashMetaLike | null)?.configHash;
    if (typeof hash !== "string") return;
    this.lastHash = hash;
    if (this.firstHash === null) this.firstHash = hash;
    else if (hash !== this.firstHash && !this.configChanged) {
      this.configChanged = true;
      this.log.event("conduit_config_changed");
    }
  }

  private drop(kind: FailureKind): void {
    const s = this.session;
    this.session = null;
    this.sessionTools = null;
    this.status = kind === "forbidden" ? "no-dashboard" : "unavailable";
    this.log.event("conduit_disconnected", { kind });
    if (s !== null) void s.close().catch(() => undefined);
    // A fresh failure after a working session starts again at the initial backoff.
    this.backoffMs = INITIAL_BACKOFF_MS;
    this.scheduleNext();
  }

  private connectNow(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.attempt ??= this.tryConnect().finally(() => {
      this.attempt = null;
    });
    return this.attempt;
  }

  private async tryConnect(): Promise<void> {
    let session: McpSession | null = null;
    try {
      session = await this.connectSession();
      const meta = await session.callTool("dash_meta", {});
      if (!meta.ok) throw new TransportFailure("forbidden", `dash_meta answered ${meta.error.code}`);
      const tools = await this.listToolsOf(session);
      if (this.closed) {
        await session.close().catch(() => undefined);
        return;
      }
      this.session = session;
      this.sessionTools = tools;
      this.status = "ready";
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.takeMeta(meta.value);
      this.log.event("conduit_connected", { configChanged: this.configChanged });
    } catch (e) {
      if (session !== null) await session.close().catch(() => undefined);
      const kind = e instanceof TransportFailure ? e.kind : "network";
      // 403 or a missing `dash_meta` (the SDK answers an unknown tool with a protocol error): no dashboard client for this token.
      this.status = kind === "forbidden" || kind === "protocol" ? "no-dashboard" : "unavailable";
      this.log.event("conduit_connect_failed", { kind, retryMs: this.backoffMs });
      this.scheduleNext();
    }
  }

  /** The session's tool list; a failure is logged and gives null (plugins inactive), never a failed connect. */
  private async listToolsOf(session: McpSession): Promise<ReadonlySet<string> | null> {
    if (session.listTools === undefined) {
      this.log.event("conduit_tools_list_failed", { kind: "unsupported" });
      return null;
    }
    try {
      const names = await session.listTools();
      return new Set(names.filter((n) => typeof n === "string"));
    } catch (e) {
      this.log.event("conduit_tools_list_failed", { kind: e instanceof TransportFailure ? e.kind : "protocol" });
      return null;
    }
  }

  /** Schedules the next attempt at the current backoff, then doubles the backoff up to the maximum. */
  private scheduleNext(): void {
    if (this.closed) return;
    this.cancelTimer();
    const ms = this.backoffMs;
    this.scheduledMs = ms;
    this.timerHandle = this.timer.set(() => {
      this.timerHandle = null;
      this.scheduledMs = null;
      return this.connectNow();
    }, ms);
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
  }

  private cancelTimer(): void {
    if (this.timerHandle !== null) this.timer.clear(this.timerHandle);
    this.timerHandle = null;
    this.scheduledMs = null;
  }
}

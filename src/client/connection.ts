/**
 * The page's connection state, kept apart from the DOM so it can be tested.
 *
 * - UNAVAILABLE: an answer with this code shows the warning banner; the next other answer removes it.
 * - Recovery: once `dash_meta` answers again, a view that saw UNAVAILABLE is drawn again, except an open form, which keeps its input and
 *   its request key (only the banner goes and the navigation is refreshed).
 * - Config changed: judged per page load. The `configHash` of the page's first `dash_meta` is the base; a later `dash_meta`, or the
 *   current hash the dashboard process sends with every answer, that differs shows the banner. A reload starts from the new hash.
 */
import { LOCAL_TIMEOUT, type ApiResult } from "./api.js";
import type { Route } from "./hash.js";

export interface Recovered {
  /** Draw the current view again. */
  redraw: boolean;
  /** Say "Connected to Conduit again". */
  toast: boolean;
}

export class Connection {
  unavailable: { message: string } | null = null;
  configChanged = false;
  private sawUnavailable = false;
  private baseHash: string | null = null;

  /**
   * Notes one answer. True when the banners must be drawn again (and only then): the banner appears or goes, its message changes,
   * or the config-changed state changes.
   * An answer that is not UNAVAILABLE means the connection is back, so the earlier UNAVAILABLE is forgotten and there is nothing
   * left to recover (`pollWanted` is false). `probe` marks the recovery's own `dash_meta` call: it keeps the memory of UNAVAILABLE,
   * because `recovered()` reads it next.
   */
  note(r: Pick<ApiResult<unknown>, "ok" | "configHash"> & { error?: { code: string; message: string } }, opts: { probe?: boolean } = {}): boolean {
    // A call without an answer in time says nothing about the connection: no banner, nothing cleared.
    if (!r.ok && r.error?.code === LOCAL_TIMEOUT) return false;
    const was = this.unavailable?.message ?? null;
    const wasChanged = this.configChanged;
    if (!r.ok && r.error?.code === "UNAVAILABLE") {
      this.sawUnavailable = true;
      this.unavailable = { message: r.error.message || "Conduit is not reachable" };
    } else {
      this.unavailable = null;
      if (opts.probe !== true) this.sawUnavailable = false;
    }
    this.compare(r.configHash);
    return was !== (this.unavailable?.message ?? null) || wasChanged !== this.configChanged;
  }

  /** True while the connection is down: the page polls `dash_meta` until it answers. */
  get pollWanted(): boolean {
    return this.unavailable !== null;
  }

  /** The `configHash` of a `dash_meta` answer: the first one of the page load is the base. True when the banners must be drawn again. */
  noteMetaHash(hash: unknown): boolean {
    if (typeof hash !== "string") return false;
    if (this.baseHash === null) {
      this.baseHash = hash;
      return false;
    }
    const was = this.configChanged;
    this.compare(hash);
    return was !== this.configChanged;
  }

  /** A view starts drawing: what it sees from now on decides whether recovery draws it again. */
  renderStarted(): void {
    this.sawUnavailable = false;
  }

  /** `dash_meta` answered again. `first` is the page's first meta; `view` is the current route's view. */
  recovered(first: boolean, view: Route["view"]): Recovered {
    if (first) return { redraw: true, toast: false };
    if (!this.sawUnavailable) return { redraw: false, toast: false };
    this.sawUnavailable = false;
    // An open form is never drawn again: its input and its kept request key stay. An addon view neither: its
    // control values and its last result stay.
    return { redraw: view !== "form" && view !== "addon", toast: true };
  }

  private compare(hash: string | null | undefined): void {
    if (typeof hash === "string" && this.baseHash !== null && hash !== this.baseHash) this.configChanged = true;
  }
}

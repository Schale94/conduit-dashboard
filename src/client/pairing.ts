/**
 * Pairing of a browser with the dashboard: the page token on 127.0.0.1, the remote token on the remote Host. No DOM at module load: the
 * server imports the header name, and the tests pass a fake environment.
 *
 * A fragment `#pair=<token>` (never sent to a server; taken at load and on every `hashchange`) is removed from the address bar
 * at once and stored in `localStorage` under one fixed key of this origin, unless another token is stored there: then it waits until the server
 * refuses that one. Every API call sends the stored value in `X-Conduit-Dash-Token`. On `localhost` and `[::1]` nothing is stored or sent. A 401
 * takes the waiting token or clears the key (see `retryAfter401` and `api.ts`). The page never builds or shows the pairing link.
 */

import { REMOTE_TOKEN_SHAPE } from "./tokenShape.js";

/** The request header that carries the token. Lower case: Node lower-cases incoming header names. */
export const TOKEN_HEADER = "x-conduit-dash-token";
/** The one localStorage key of the pairing, per origin. */
export const PAIR_STORAGE_KEY = "conduit-dashboard.pairing";
/** The page's own code for a 401 (never sent by the server). */
export const UNPAIRED = "UNPAIRED";
export const UNPAIRED_MESSAGE = "This browser is not paired: open the pairing link";

const FRAGMENT = "#pair=";

export interface PairingStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What the pairing reads from the page; `browserEnv()` fills it from `window`. */
export interface PairingEnv {
  hostname: string;
  hash: string;
  pathname: string;
  search: string;
  /** Null when storage is blocked. */
  storage: PairingStorage | null;
  /** `history.replaceState` with the given URL (path and query, no fragment). */
  replaceUrl(url: string): void;
}

/** True on an address that keeps and sends the token. Never on `localhost`: another program can listen on its IPv6 address and would get it. */
export function isTokenOrigin(env: PairingEnv): boolean {
  return env.hostname !== "" && env.hostname !== "localhost" && env.hostname !== "[::1]";
}

/** A token from a link that waits because another one is stored; used only after the server refused the stored one. */
let candidate: string | null = null;

export function browserEnv(): PairingEnv {
  let storage: PairingStorage | null = null;
  try {
    storage = (window.localStorage as Storage | undefined) ?? null;
  } catch {
    storage = null;
  }
  // An empty hostname (a window without a location) is no origin: nothing is sent and no 401 is taken for a pairing matter.
  const loc = window.location as Partial<Location> | undefined;
  return {
    hostname: loc?.hostname ?? "",
    hash: loc?.hash ?? "",
    pathname: loc?.pathname ?? "/",
    search: loc?.search ?? "",
    storage,
    replaceUrl: (url) => window.history.replaceState(null, "", url),
  };
}

/**
 * Takes a `#pair=<token>` fragment: removes it from the address bar at once, and on a token origin stores a well-formed value.
 * Returns whether it was stored; a value that differs from the stored one is not, it only waits for a 401.
 */
export function takePairing(env: PairingEnv): boolean {
  if (!env.hash.startsWith(FRAGMENT)) return false;
  const value = env.hash.slice(FRAGMENT.length);
  env.replaceUrl(`${env.pathname}${env.search}`);
  if (!isTokenOrigin(env)) return false;
  if (!REMOTE_TOKEN_SHAPE.test(value)) return false;
  try {
    const stored = env.storage?.getItem(PAIR_STORAGE_KEY) || null;
    // Any page can open this address with any fragment, so a link never replaces a stored token by itself.
    if (stored !== null && stored !== value) {
      candidate = value;
      return false;
    }
    env.storage?.setItem(PAIR_STORAGE_KEY, value);
    return true;
  } catch {
    /* storage blocked: the page stays unpaired */
    return false;
  }
}

/**
 * The `hashchange` step of pairing: a `#pair=` fragment opened in an already open page is taken first, before any route is parsed or
 * drawn. When a value was stored the unpaired flag goes and `onPaired` runs the recovery a reconnect runs. Returns whether it stored.
 */
export function pairOnHashChange(env: PairingEnv, onPaired: () => void): boolean {
  if (!takePairing(env)) return false;
  clearUnpaired();
  onPaired();
  return true;
}

/** The headers every API call adds: the stored token, or nothing on an address that keeps none. */
export function pairingHeaders(env: PairingEnv): Record<string, string> {
  if (!isTokenOrigin(env)) return {};
  try {
    const value = env.storage?.getItem(PAIR_STORAGE_KEY) ?? null;
    return value !== null && value !== "" ? { [TOKEN_HEADER]: value } : {};
  } catch {
    return {};
  }
}

/**
 * After a 401 for a call that carried `sent`. True: another token is stored now (a call or tab replaced it, or the waiting one was taken), so
 * send the call once more. False: nothing is left to try and the pairing is forgotten.
 */
export function retryAfter401(env: PairingEnv, sent: string | undefined): boolean {
  try {
    const stored = env.storage?.getItem(PAIR_STORAGE_KEY) || null;
    if (stored !== null && stored !== (sent ?? null)) return true;
    const next = candidate;
    candidate = null;
    if (next !== null) {
      env.storage?.setItem(PAIR_STORAGE_KEY, next);
      return true;
    }
    env.storage?.removeItem(PAIR_STORAGE_KEY);
  } catch {
    /* storage blocked: nothing to change */
  }
  return false;
}

/** What the page says to do while it is not paired. */
export function unpairedText(env: Pick<PairingEnv, "hostname" | "storage">, port: string): string {
  if (env.hostname === "localhost" || env.hostname === "[::1]") return `Open the dashboard at http://127.0.0.1:${port}/ instead.`;
  if (env.storage === null) return "This browser blocks the storage of this page, so it cannot be paired.";
  // The remote Host has its own token and link; the block of "Pair a browser" would put the page token into a link for 127.0.0.1.
  if (env.hostname !== "127.0.0.1") return 'Open the pairing link of this dashboard (conduit-dashboard, docs/SETUP.md, "Phone access (remote Host)").';
  return 'Open the pairing link of this dashboard. If you set it up with conduit-assistant, its command "pair" opens it. Otherwise see conduit-dashboard, docs/SETUP.md, "Pair a browser".';
}

let unpaired = false;

/** True once a call of this page load got a 401 and had no other token to try. */
export function isUnpaired(): boolean {
  return unpaired;
}

export function markUnpaired(): void {
  unpaired = true;
}

/** Forgets the unpaired state once a new token is stored. */
export function clearUnpaired(): void {
  unpaired = false;
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callTool } from "../client/api.js";
import { clearUnpaired, isTokenOrigin, isUnpaired, markUnpaired, PAIR_STORAGE_KEY, pairingHeaders, pairOnHashChange, retryAfter401, takePairing, TOKEN_HEADER, UNPAIRED, unpairedText, type PairingEnv } from "../client/pairing.js";

// Pairing in the page. No DOM library: a fake environment for the functions, fake globals for `callTool`.

const TOKEN = "fake-remote-token-for-tests-only-0123456789";
const OTHER = "fake-other-token-for-tests-only-9876543210";
/** The addresses that keep and send the token, and those that never do. */
const TOKEN_HOSTS = ["127.0.0.1", "dash.tail1234.ts.net"];
const NO_TOKEN_HOSTS = ["localhost", "[::1]", ""];

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function fakeEnv(o: { hostname?: string; hash?: string; storage?: ReturnType<typeof memoryStorage> | null } = {}) {
  const urls: string[] = [];
  const env: PairingEnv = {
    hostname: o.hostname ?? "dash.tail1234.ts.net",
    hash: o.hash ?? "",
    pathname: "/",
    search: "?a=1",
    storage: o.storage === undefined ? memoryStorage() : o.storage,
    replaceUrl: (u) => void urls.push(u),
  };
  return { env, urls };
}

test("pairing: a #pair= fragment is stored under the fixed key and removed from the address bar at once", () => {
  const storage = memoryStorage();
  const { env, urls } = fakeEnv({ hash: `#pair=${TOKEN}`, storage });
  takePairing(env);
  assert.equal(storage.map.get(PAIR_STORAGE_KEY), TOKEN);
  assert.equal(storage.map.size, 1);
  assert.deepEqual(urls, ["/?a=1"], "path and query stay, the fragment goes");
  assert.equal(PAIR_STORAGE_KEY, "conduit-dashboard.pairing");
});

test("pairing: other fragments are left alone; a malformed value is removed from the bar but never stored; blocked storage does not throw", () => {
  for (const hash of ["", "#/home", "#/records/notes", "#pairing=x", "#x=pair=y"]) {
    const storage = memoryStorage();
    const { env, urls } = fakeEnv({ hash, storage });
    takePairing(env);
    assert.deepEqual(urls, [], `${hash}: the address bar is not touched`);
    assert.equal(storage.map.size, 0, hash);
  }
  for (const hash of ["#pair=", "#pair=has space", "#pair=caf\u00e9", `#pair=${"x".repeat(257)}`]) {
    const storage = memoryStorage();
    const { env, urls } = fakeEnv({ hash, storage });
    takePairing(env);
    assert.deepEqual(urls, ["/?a=1"], `${hash.slice(0, 20)}: removed`);
    assert.equal(storage.map.size, 0, `${hash.slice(0, 20)}: not stored`);
  }
  const blocked = fakeEnv({ hash: `#pair=${TOKEN}`, storage: null });
  takePairing(blocked.env);
  assert.deepEqual(blocked.urls, ["/?a=1"]);
  const throwing = fakeEnv({ hash: `#pair=${TOKEN}` });
  throwing.env.storage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  takePairing(throwing.env);
  assert.deepEqual(pairingHeaders(throwing.env), {});
  assert.equal(retryAfter401(throwing.env, undefined), false);
});

test("pairing: the token is kept and sent on 127.0.0.1 and on the remote Host, never on localhost, [::1] or without a hostname", () => {
  assert.equal(TOKEN_HEADER, "x-conduit-dash-token");
  const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
  for (const hostname of TOKEN_HOSTS) {
    assert.equal(isTokenOrigin(fakeEnv({ hostname }).env), true, hostname);
    assert.deepEqual(pairingHeaders(fakeEnv({ hostname, storage }).env), { [TOKEN_HEADER]: TOKEN }, hostname);
    assert.deepEqual(pairingHeaders(fakeEnv({ hostname }).env), {}, `${hostname}, not paired: no header`);
    assert.deepEqual(pairingHeaders(fakeEnv({ hostname, storage: null }).env), {}, `${hostname}, blocked storage`);
  }
  for (const hostname of NO_TOKEN_HOSTS) {
    assert.equal(isTokenOrigin(fakeEnv({ hostname }).env), false, hostname);
    assert.deepEqual(pairingHeaders(fakeEnv({ hostname, storage }).env), {}, `"${hostname}": nothing sent`);
  }
});

test("pairing: the page says what to do on each address", () => {
  for (const hostname of ["localhost", "[::1]"]) assert.equal(unpairedText(fakeEnv({ hostname }).env, "4791"), "Open the dashboard at http://127.0.0.1:4791/ instead.");
  assert.equal(unpairedText(fakeEnv({ hostname: "127.0.0.1", storage: null }).env, "4791"), "This browser blocks the storage of this page, so it cannot be paired.");
  assert.equal(unpairedText(fakeEnv({ hostname: "127.0.0.1" }).env, "4791"), 'Open the pairing link of this dashboard. If you set it up with conduit-assistant, its command "pair" opens it. Otherwise see conduit-dashboard, docs/SETUP.md, "Pair a browser".');
  assert.equal(unpairedText(fakeEnv({ hostname: "dash.tail1234.ts.net" }).env, ""), 'Open the pairing link of this dashboard (conduit-dashboard, docs/SETUP.md, "Phone access (remote Host)").');
});

interface Sent {
  url: string;
  headers: Record<string, string>;
}

/** Fake `window` and `fetch` for `callTool`: one location, one storage, the answers in order. */
function installPage(hostname: string, storage: ReturnType<typeof memoryStorage>, statuses: number[]): Sent[] {
  const sent: Sent[] = [];
  Object.assign(globalThis, {
    window: {
      location: { hostname, hash: "", pathname: "/", search: "" },
      localStorage: storage,
      history: { replaceState() {} },
      setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
      clearTimeout: (h: ReturnType<typeof setTimeout>) => clearTimeout(h),
    },
    fetch: async (url: string, init: { headers: Record<string, string> }) => {
      sent.push({ url, headers: { ...init.headers } });
      const status = statuses.shift() ?? 200;
      return new Response(status === 200 ? JSON.stringify({ ok: true }) : "", { status });
    },
  });
  return sent;
}

test("pairing: callTool sends the stored token on 127.0.0.1 and on the remote Host, and nothing new on localhost", async () => {
  const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
  for (const hostname of TOKEN_HOSTS) {
    let sent = installPage(hostname, storage, []);
    assert.equal((await callTool<{ ok: boolean }>("status")).ok, true);
    assert.equal(sent[0]?.url, "/api/status");
    assert.equal(sent[0]?.headers[TOKEN_HEADER], TOKEN, hostname);
    assert.equal(sent[0]?.headers["content-type"], "application/json");
    sent = installPage(hostname, memoryStorage(), []);
    await callTool("status", {}, { retry: true });
    assert.deepEqual(Object.keys(sent[0]?.headers ?? {}).sort(), ["content-type", "x-dashboard-retry"], `${hostname}, unpaired: no token header`);
  }
  for (const hostname of NO_TOKEN_HOSTS) {
    const sent = installPage(hostname, storage, []);
    assert.equal((await callTool("status")).ok, true);
    assert.deepEqual(Object.keys(sent[0]?.headers ?? {}), ["content-type"], `"${hostname}": no token header`);
  }
});

test("pairing: a 401 forgets the token and says to pair; on localhost it says so too and leaves the storage alone; without a hostname it is an ordinary failure", async () => {
  for (const hostname of TOKEN_HOSTS) {
    clearUnpaired();
    const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
    const sent = installPage(hostname, storage, [401]);
    const r = await callTool("status");
    assert.ok(!r.ok);
    assert.equal(r.error.code, UNPAIRED, hostname);
    assert.equal(r.error.message, "This browser is not paired: open the pairing link");
    assert.equal(storage.map.has(PAIR_STORAGE_KEY), false, `${hostname}: the key is cleared`);
    assert.equal(sent.length, 1, "nothing else to try: one request");
    assert.equal(isUnpaired(), true);
  }
  for (const hostname of ["localhost", "[::1]"]) {
    clearUnpaired();
    const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
    const sent = installPage(hostname, storage, [401]);
    const r = await callTool("status");
    assert.ok(!r.ok && r.error.code === UNPAIRED, hostname);
    assert.equal(storage.map.get(PAIR_STORAGE_KEY), TOKEN, hostname);
    assert.equal(sent.length, 1);
    assert.equal(isUnpaired(), true);
  }
  clearUnpaired();
  installPage("", memoryStorage(), [401]);
  const none = await callTool("status");
  assert.ok(!none.ok && none.error.code === "UNAVAILABLE");
  assert.equal(isUnpaired(), false);
});

/** Opens `#pair=<value>` in a page whose storage is `storage`; returns whether it was stored at once. */
const openLink = (storage: ReturnType<typeof memoryStorage>, value: string, hostname = "127.0.0.1"): boolean => takePairing(fakeEnv({ hostname, hash: `#pair=${value}`, storage }).env);

test("pairing: a link never replaces a stored token that works; after a 401 the same call goes once more with the link's token", async () => {
  const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
  assert.equal(openLink(storage, OTHER), false);
  assert.equal(storage.map.get(PAIR_STORAGE_KEY), TOKEN, "the stored token stays");
  let sent = installPage("127.0.0.1", storage, [200]);
  assert.equal((await callTool("status")).ok, true);
  assert.equal(sent[0]?.headers[TOKEN_HEADER], TOKEN, "and is the one sent");
  clearUnpaired();
  sent = installPage("127.0.0.1", storage, [401, 200]);
  assert.equal((await callTool("status")).ok, true);
  assert.deepEqual(sent.map((s) => [s.url, s.headers[TOKEN_HEADER]]), [["/api/status", TOKEN], ["/api/status", OTHER]]);
  assert.equal(storage.map.get(PAIR_STORAGE_KEY), OTHER, "the link's token is stored now");
  assert.equal(isUnpaired(), false);
});

test("pairing: when the link's token is refused too, the storage is empty, the page is unpaired and exactly two requests were sent", async () => {
  const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
  openLink(storage, OTHER);
  const sent = installPage("127.0.0.1", storage, [401, 401]);
  const r = await callTool("status");
  assert.ok(!r.ok && r.error.code === UNPAIRED);
  assert.equal(sent.length, 2);
  assert.equal(storage.map.size, 0);
  assert.equal(isUnpaired(), true);
});

test("pairing: two calls in flight that both get 401 both succeed with the link's token, and it stays stored", async () => {
  const storage = memoryStorage({ [PAIR_STORAGE_KEY]: TOKEN });
  openLink(storage, OTHER);
  const sent = installPage("127.0.0.1", storage, [401, 401, 200, 200]);
  const both = await Promise.all([callTool("status"), callTool("dash_calls")]);
  assert.deepEqual(both.map((r) => r.ok), [true, true]);
  assert.deepEqual(sent.map((s) => s.headers[TOKEN_HEADER]), [TOKEN, TOKEN, OTHER, OTHER]);
  assert.equal(storage.map.get(PAIR_STORAGE_KEY), OTHER);
});

test("pairing: without a stored token a link is stored at once", () => {
  for (const hostname of TOKEN_HOSTS) {
    const storage = memoryStorage();
    assert.equal(openLink(storage, OTHER, hostname), true, hostname);
    assert.equal(storage.map.get(PAIR_STORAGE_KEY), OTHER);
  }
});

test("pairing: the page takes the fragment before the first route is parsed or any call is made, and never builds a pairing link", () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../src/client/${name}`, import.meta.url)), "utf8");
  const app = read("app.ts");
  const boot = app.slice(app.indexOf("function boot("));
  assert.ok(boot.indexOf("takePairing(browserEnv())") > 0);
  assert.ok(boot.indexOf("takePairing(browserEnv())") < boot.indexOf("installPlugins("), "before the plugins and the first render");
  assert.ok(!/#pair=/.test(app.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), "app.ts builds no pairing link");
  for (const f of ["api.ts", "app.ts", "ui.ts"]) assert.ok(!/localStorage\.getItem\(PAIR/.test(read(f)), f);
});

test("pairing: on localhost, [::1] and without a hostname the fragment is removed from the address bar and nothing is stored or sent", () => {
  for (const hostname of NO_TOKEN_HOSTS) {
    const storage = memoryStorage();
    const { env, urls } = fakeEnv({ hostname, hash: `#pair=${TOKEN}`, storage });
    assert.equal(takePairing(env), false);
    assert.deepEqual(urls, ["/?a=1"], `"${hostname}": removed`);
    assert.equal(storage.map.size, 0, `"${hostname}": storage stays empty`);
    assert.deepEqual(pairingHeaders(env), {}, `"${hostname}": nothing sent`);
  }
});

test("pairing: on 127.0.0.1 and on the remote Host the fragment is stored and removed", () => {
  for (const hostname of TOKEN_HOSTS) {
    const storage = memoryStorage();
    const { env, urls } = fakeEnv({ hostname, hash: `#pair=${TOKEN}`, storage });
    assert.equal(takePairing(env), true);
    assert.equal(storage.map.get(PAIR_STORAGE_KEY), TOKEN, hostname);
    assert.deepEqual(urls, ["/?a=1"]);
    assert.deepEqual(pairingHeaders(env), { [TOKEN_HEADER]: TOKEN });
  }
});

test("pairing: a #pair= fragment opened in an already open page is taken by the hashchange step, the 401 state goes and the next call carries the token", async () => {
  const storage = memoryStorage();
  const location = { hostname: "dash.tail1234.ts.net", hash: "", pathname: "/", search: "?a=1" };
  const replaced: string[] = [];
  const sent = installPage(location.hostname, storage, [401]);
  Object.assign((globalThis as unknown as { window: { location: typeof location; history: unknown } }).window, { location, history: { replaceState: (_s: unknown, _t: string, url: string) => void replaced.push(url) } });
  const env = (): PairingEnv => ({ ...location, storage, replaceUrl: (u) => void replaced.push(u) });
  // The open page: a call gets 401, the page is marked unpaired.
  const first = await callTool("dash_meta");
  assert.ok(!first.ok && first.error.code === UNPAIRED);
  assert.equal(isUnpaired(), true);
  // The user opens the pairing link in this tab: hashchange to #pair=<value>.
  location.hash = `#pair=${TOKEN}`;
  let recovered = 0;
  let after: Awaited<ReturnType<typeof callTool>> | null = null;
  const stored = pairOnHashChange(env(), () => {
    recovered++;
    void callTool("dash_meta").then((r) => (after = r));
  });
  assert.equal(stored, true);
  assert.deepEqual(replaced, ["/?a=1"], "the fragment is replaced at once");
  assert.ok(replaced.every((u) => !u.includes("#pair")), "no #pair in any replaceState URL");
  assert.equal(storage.map.get(PAIR_STORAGE_KEY), TOKEN);
  assert.equal(isUnpaired(), false);
  assert.equal(recovered, 1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(after !== null && (after as { ok: boolean }).ok, "the recovery call succeeded");
  assert.equal(sent.at(-1)?.headers[TOKEN_HEADER], TOKEN, "the fetch after pairing carries the token header");
});

test("pairing: a bad-shape value in an open page removes the fragment, stores nothing and leaves the page unpaired", () => {
  for (const value of ["has space and more characters 0123456789", `caf\u00e9${"x".repeat(40)}`, "x".repeat(257), "short"]) {
    const storage = memoryStorage();
    const replaced: string[] = [];
    markUnpaired();
    let recovered = 0;
    const env: PairingEnv = { hostname: "dash.tail1234.ts.net", hash: `#pair=${value}`, pathname: "/", search: "", storage, replaceUrl: (u) => void replaced.push(u) };
    assert.equal(pairOnHashChange(env, () => recovered++), false);
    assert.deepEqual(replaced, ["/"], "fragment removed");
    assert.equal(storage.map.size, 0, "nothing stored");
    assert.equal(isUnpaired(), true, "still unpaired");
    assert.equal(recovered, 0);
  }
  // An empty hostname is no origin: nothing is stored either.
  const storage = memoryStorage();
  assert.equal(pairOnHashChange({ hostname: "", hash: `#pair=${TOKEN}`, pathname: "/", search: "", storage, replaceUrl() {} }, () => {}), false);
  assert.equal(storage.map.size, 0);
  // Other fragments are left alone.
  assert.equal(pairOnHashChange({ hostname: "dash.tail1234.ts.net", hash: "#/home", pathname: "/", search: "", storage, replaceUrl: () => assert.fail("untouched") }, () => {}), false);
});

test("pairing: the page's hashchange listener runs the pairing step before render()", () => {
  const app = readFileSync(fileURLToPath(new URL("../../src/client/app.ts", import.meta.url)), "utf8");
  const listener = app.slice(app.indexOf('addEventListener("hashchange"'));
  assert.ok(listener.indexOf("pairOnHashChange(browserEnv()") > 0);
  assert.ok(listener.indexOf("pairOnHashChange(browserEnv()") < listener.indexOf("void render()"), "before render and before the route is parsed");
});

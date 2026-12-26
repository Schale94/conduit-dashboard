import assert from "node:assert/strict";
import { test } from "node:test";
import { REMOTE_TOKEN_SHAPE } from "../client/tokenShape.js";
import { resolveRemoteToken } from "../config.js";

// One token shape for the server (resolveRemoteToken) and the page (takePairing).

const ENV = "CONDUIT_DASHBOARD_TEST_REMOTE_TOKEN";
const REMOTE = { host: "dash.tail1234.ts.net:8443", tokenEnv: ENV };
const resolve = (value: string | undefined) => resolveRemoteToken(REMOTE, value === undefined ? {} : { [ENV]: value });

test("resolveRemoteToken: not-set, empty, too-short, bad-shape and ok", () => {
  assert.deepEqual(resolve(undefined), { ok: false, reason: "not-set" });
  assert.deepEqual(resolve(""), { ok: false, reason: "empty" });
  assert.deepEqual(resolve("x".repeat(31)), { ok: false, reason: "too-short" });
  const bad = ["a".repeat(15) + " " + "b".repeat(16), "a".repeat(31) + "\u00e9", "a".repeat(32) + "\n", "a".repeat(32) + "\t", "x".repeat(257)];
  for (const v of bad) assert.deepEqual(resolve(v), { ok: false, reason: "bad-shape" }, JSON.stringify(v.slice(0, 40)));
  for (const n of [32, 256]) assert.deepEqual(resolve("x".repeat(n)), { ok: true, value: "x".repeat(n) }, `${n} characters`);
  assert.deepEqual(resolve("!" + "~".repeat(31)), { ok: true, value: "!" + "~".repeat(31) }, "the ends of the printable range");
});

test("resolveRemoteToken: the result never carries a value on failure", () => {
  const value = "secret value with spaces 0123456789 abcdef";
  const r = resolve(value);
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.ok(REMOTE_TOKEN_SHAPE.test("x".repeat(32)) && !REMOTE_TOKEN_SHAPE.test(value));
});

import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { Client, StreamableHTTPClientTransport, isJsonContentType } from "@modelcontextprotocol/client";

const FAKE_TOKEN = "spike-fake-token-0000-not-a-real-secret";

test("F6 spike: the installed SDK client package is @modelcontextprotocol/client 2.4.0, Apache-2.0, on the installed core 2.4.0", () => {
  const require = createRequire(import.meta.url);
  // The packages export no ./package.json; their manifests are found from the resolved entry points.
  const manifest = (entry: string) => JSON.parse(readFileSync(path.join(entry.slice(0, entry.lastIndexOf(`${path.sep}dist${path.sep}`)), "package.json"), "utf8"));
  const clientEntry = require.resolve("@modelcontextprotocol/client");
  const client = manifest(clientEntry) as { name: string; version: string; license: string; dependencies: Record<string, string> };
  const own = require("../../package.json") as { dependencies: Record<string, string> };
  assert.equal(client.name, "@modelcontextprotocol/client");
  assert.equal(client.version, "2.4.0");
  assert.equal(client.license, "Apache-2.0");
  assert.equal(client.dependencies["@modelcontextprotocol/core"], "2.4.0");
  assert.deepEqual(Object.keys(own.dependencies), ["@modelcontextprotocol/client"]);
  assert.equal(own.dependencies["@modelcontextprotocol/client"], "2.4.0");
  // One installed core, at the top level, the one the client resolves.
  const coreEntry = createRequire(clientEntry).resolve("@modelcontextprotocol/core");
  const core = manifest(coreEntry) as { name: string; version: string };
  assert.equal(core.name, "@modelcontextprotocol/core");
  assert.equal(core.version, "2.4.0");
  assert.equal(path.dirname(path.dirname(path.dirname(coreEntry))), path.dirname(path.dirname(path.dirname(clientEntry))), "client and core sit side by side in node_modules/@modelcontextprotocol");
});

test("F6 spike D1R 7: the SDK client sends Authorization: Bearer and no Origin header on every request", async () => {
  const seen: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers);
    req.resume();
    req.on("end", () => {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "spike capture" }, id: null }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const client = new Client({ name: "spike", version: "0.0.0" });
  try {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { authProvider: { token: async () => FAKE_TOKEN } });
    await assert.rejects(client.connect(transport));
  } finally {
    await client.close().catch(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.ok(seen.length >= 1, "at least one request reached the capture server");
  for (const h of seen) {
    assert.equal(h.authorization, `Bearer ${FAKE_TOKEN}`);
    assert.equal(h.origin, undefined);
    assert.equal(h.host, `127.0.0.1:${port}`);
    assert.ok(isJsonContentType(h["content-type"]));
  }
});

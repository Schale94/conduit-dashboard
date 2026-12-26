import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runDashboard } from "../run.js";
import { apiHeaders, ManualTimer, listedAssetNames, memoryLog, PAGE_ENV, request, spyFiles, stubSessions } from "./stub.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIST = path.join(ROOT, "dist");
const SRC = path.join(ROOT, "src");

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

/** Static and dynamic import specifiers of one compiled module. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const specs: string[] = [];
  for (const m of text.matchAll(/(?:^|[\s;])(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']/g)) specs.push(m[1] as string);
  for (const m of text.matchAll(/(?:^|[\s;])import\s*["']([^"']+)["']/g)) specs.push(m[1] as string);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']/g)) specs.push(m[1] as string);
  return specs;
}

/** Every module reachable from an entry, following relative imports inside dist. */
function graph(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    const specs = importsOf(file);
    seen.set(file, specs);
    for (const s of specs) if (s.startsWith(".")) queue.push(path.resolve(path.dirname(file), s));
  }
  return seen;
}

test("F6 13.7 boundary: package.json has the one SDK dependency and no file:, link: or git dependency, nothing of the Conduit repo", () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as Record<string, unknown>;
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, "Apache-2.0");
  assert.equal(pkg.type, "module");
  assert.deepEqual(pkg.dependencies, { "@modelcontextprotocol/client": "2.4.0" });
  assert.deepEqual(Object.keys(pkg.devDependencies as object).sort(), ["@playwright/test", "@types/node", "typescript"]);
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "overrides"]) {
    const deps = (pkg[field] ?? {}) as Record<string, string>;
    for (const [name, version] of Object.entries(deps)) {
      assert.match(version, /^\d+\.\d+\.\d+$/, `${field} ${name} is an exact registry version`);
      assert.doesNotMatch(name, /conduit/i);
    }
  }
  assert.doesNotMatch(JSON.stringify(pkg), /ai-cortex-conduit|file:|link:|git\+|github:/i);
});

test("F6 13.7 boundary: the compiled import graph reaches only its own modules, node: built-ins and the SDK client", () => {
  const g = graph(path.join(DIST, "index.js"));
  assert.ok(g.size >= 8, "the graph was followed");
  for (const [file, specs] of g) {
    assert.ok(file.startsWith(DIST + path.sep) && !file.includes(`${path.sep}test${path.sep}`), `${file} is a production module in dist`);
    for (const s of specs) {
      const ok = s.startsWith("node:") || s === "@modelcontextprotocol/client" || s.startsWith("@modelcontextprotocol/client/") || (s.startsWith("./") && !s.includes(".."));
      assert.ok(ok, `${path.basename(file)} imports ${s}`);
    }
  }
  // The config schema is loaded as a JSON module from the repo's own config folder.
  const configJs = readFileSync(path.join(DIST, "config.js"), "utf8");
  assert.match(configJs, /new URL\("\.\.\/config\/dashboard\.config\.schema\.json", import\.meta\.url\)/);
  // No path into another repo anywhere in the sources, assets or config.
  const scanned = [...walk(SRC, ".ts"), ...walk(path.join(ROOT, "public"), ""), ...walk(path.join(ROOT, "config"), ".json")].filter((f) => !f.endsWith("boundary.test.ts"));
  for (const f of scanned) {
    // The copied contract examples carry the kind schemas' `$id` URLs on the reserved `.invalid` domain: identifiers, not paths.
    const text = readFileSync(f, "utf8").replace(/https:\/\/ai-cortex-conduit\.invalid\/[a-z0-9/._-]+/g, "");
    assert.doesNotMatch(text, /ai-cortex-conduit/i, f);
    // Test sources hold regular expressions (such as "e:\s"), so the drive-path check covers the process sources and assets only.
    if (!f.includes(`${path.sep}test${path.sep}`)) assert.doesNotMatch(text, /\b[A-Za-z]:[\\/](?!\/)/, `${f} has no absolute Windows path`);
  }
});

test("F6 13.7 boundary: only files.ts imports node:fs (static scan of the dashboard process sources and its compiled graph)", () => {
  // Tests and the build step are not part of the dashboard process.
  const sources = walk(SRC, ".ts").filter((f) => !f.includes(`${path.sep}test${path.sep}`) && !f.includes(`${path.sep}build${path.sep}`));
  const fsUsers = sources.filter((f) => /["'](node:)?fs(\/promises)?["']/.test(readFileSync(f, "utf8"))).map((f) => path.relative(SRC, f));
  assert.deepEqual(fsUsers, ["files.ts"]);
  const g = graph(path.join(DIST, "index.js"));
  const compiledFsUsers = [...g].filter(([, specs]) => specs.some((s) => s === "node:fs" || s === "node:fs/promises" || s === "fs")).map(([f]) => path.relative(DIST, f));
  assert.deepEqual(compiledFsUsers, ["files.js"]);
  // The browser modules use no Node module at all.
  for (const f of walk(path.join(DIST, "public"), ".js")) for (const s of importsOf(f)) assert.ok(s.startsWith("./"), `${path.basename(f)} imports ${s}`);
});

test("F6 13.7 boundary: at run time the process reads only its config file and listed assets (file spy, MCP stub)", async (t) => {
  const files = spyFiles(JSON.stringify({ version: 1, port: 4791, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: "CONDUIT_DASHBOARD_TEST_TOKEN" }));
  const stub = stubSessions();
  const result = await runDashboard({
    argv: ["--config", "dashboard.config.json"],
    env: { CONDUIT_DASHBOARD_TEST_TOKEN: "fake-token-boundary-test-0000", ...PAGE_ENV },
    makeFiles: () => files,
    makeSessions: () => stub.factory,
    log: memoryLog(),
    timer: new ManualTimer(),
    portOverride: 0,
    // As `npm start` (src/index.ts): the public shell registers no plugin.
    plugins: [],
  });
  assert.ok(result.ok && result.client !== null);
  t.after(() => result.stop());
  await result.client.retry();
  const port = result.server.port;
  const listed = await listedAssetNames();
  for (const p of ["/", "/app.css", "/theme.js", "/app.js", "/ui.js", "/el.js", "/icons.js", "/dom.js", "/api.js", "/themeSwitch.js"]) assert.equal((await request(port, { path: p })).status, 200, p);
  for (const p of ["/../package.json", "/..%2F..%2Fpackage.json", "/assets.json", "/dashboard.config.json", "/components"]) assert.equal((await request(port, { path: p })).status, 404, p);
  for (const tool of ["dash_meta", "status", "dash_records", "dash_calls", "get", "add_task"]) {
    const r = await request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: "{}" });
    assert.equal(r.status, 200, tool);
  }
  // Reads the session answers but neither the core nor a registered plugin names: 404, never forwarded.
  const before = stub.control.calls.length;
  for (const tool of ["dash_contexts", "dash_hours"]) {
    const r = await request(port, { method: "POST", path: `/api/${tool}`, headers: apiHeaders(port), body: "{}" });
    assert.equal(r.status, 404, tool);
  }
  assert.equal(stub.control.calls.length, before, "no MCP call for them");
  assert.equal(files.configReads, 1, "the config is read once");
  const unexpected = files.assetReads.filter((n) => n !== "assets.json" && !listed.has(n));
  assert.deepEqual(unexpected, [], "only listed assets (and the list itself) were read");
  assert.equal(files.assetReads.filter((n) => n === "assets.json").length, 1, "the list is read once at start");
});

/** Import specifiers of a TypeScript source: static (also `import type` and re-exports), side-effect and dynamic. */
function sourceImports(text: string): { spec: string; typeOnly: boolean }[] {
  const out: { spec: string; typeOnly: boolean }[] = [];
  for (const m of text.matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?from\s+["']([^"']+)["']/gm)) out.push({ spec: m[2] as string, typeOnly: m[1] !== undefined });
  for (const m of text.matchAll(/^import\s+["']([^"']+)["']/gm)) out.push({ spec: m[1] as string, typeOnly: false });
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']/g)) out.push({ spec: m[1] as string, typeOnly: false });
  return out;
}

test("P6-B1 boundary: a plugin client imports only the shell's plugin types (import type); nothing outside the old plugin folder imports or names it", () => {
  // The rule of a plugin's browser client, checked on the shell's synthetic plugins.
  const clients = [path.join(SRC, "test", "shellPlugin.ts"), ...walk(path.join(SRC, "test", "probe", "client"), ".ts")];
  assert.equal(clients.length, 2, "the synthetic plugin and the probe client were found");
  for (const f of clients) {
    const text = readFileSync(f, "utf8");
    for (const { spec, typeOnly } of sourceImports(text)) {
      assert.match(spec, /^(\.\.\/)+client\/pluginTypes\.js$/, `${path.basename(f)} imports ${spec}`);
      assert.ok(typeOnly, `${path.basename(f)}: the shell's types are imported with import type`);
    }
    assert.doesNotMatch(text, /\bimport\(/, `${path.basename(f)}: no dynamic import`);
  }
  // The built probe client (what the browser loads) imports only its own files.
  const built = walk(path.join(DIST, "test-probe", "public"), ".js");
  assert.ok(built.some((f) => f.endsWith("index.js")), "the probe client was built (npm run build:probe)");
  for (const f of built) for (const s of importsOf(f)) assert.ok(s.startsWith("./") && !s.includes(".."), `${path.basename(f)} imports ${s}`);

  // No source (shell, entry point, build steps, tests) imports the old plugin or names its descriptor, and its folder is gone.
  const all = walk(SRC, ".ts");
  assert.ok(all.some((f) => f.endsWith("index.ts")) && all.some((f) => f.endsWith("boundary.test.ts")), "the scan covers the entry and the tests");
  assert.equal(all.some((f) => f.startsWith(path.join(SRC, "assistant") + path.sep)), false, "no source in the old plugin folder");
  for (const f of all) {
    const text = readFileSync(f, "utf8");
    for (const { spec } of sourceImports(text)) assert.doesNotMatch(spec, /(^|\/)assistant(\/|$)|assistantShell/, `${path.relative(SRC, f)} imports ${spec}`);
    if (f === path.join(SRC, "test", "boundary.test.ts")) continue;
    assert.doesNotMatch(text, /assistantDashboard|ASSISTANT_READ_TOOLS|src\/assistant\/|assistantShell|tsconfig\.assistant/, `${path.relative(SRC, f)} names the old plugin`);
  }
  assert.match(readFileSync(path.join(SRC, "index.ts"), "utf8"), /^ {2}plugins: \[\],/m, "the public entry registers no plugin");
  // The shell's browser output holds no module of the old plugin.
  const shellPublic = new Set(walk(path.join(DIST, "public"), ".js").map((f) => path.basename(f)));
  for (const name of ["hours.js", "viewHours.js", "sessions.js", "viewSessions.js", "contextPackage.js", "viewContext.js", "recurring.js", "viewMenu.js"]) assert.equal(shellPublic.has(name), false, name);
  // The build no longer has the plugin's steps.
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.doesNotMatch(JSON.stringify(pkg.scripts), /assistant/);
});

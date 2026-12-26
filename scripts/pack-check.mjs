/**
 * Pack check of the public shell.
 *
 *   node scripts/pack-check.mjs
 *
 * It places a stale private module in dist/, runs `npm run build`, packs into release/, unpacks the tarball into its own folder under
 * the system temporary directory (removed in `finally`) and checks the unpacked package: the file list, the stale module, the names a
 * plugin had, that importing the library starts nothing, that the unpacked CLI serves the page over the test fake, and that a consumer
 * type-checks against its declarations. No install and no network: the unpacked package reaches its dependency through a directory
 * junction to this repository's node_modules; the only sockets are on 127.0.0.1.
 *
 * `npm run build` cleans all of dist/, so run `npm run build:probe` again before `npm test`.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PKG = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const TARBALL = `${PKG.name}-${PKG.version}.tgz`;
const TOKEN_ENV = "CONDUIT_DASHBOARD_PACK_CHECK_TOKEN";
const TOKEN = "pack-check-synthetic-token-not-a-secret";
const PAGE_TOKEN = "pack-check-synthetic-page-token-not-a-secret";
const STALE = "stalePrivate";
const STALE_MARK = "STALE_PRIVATE_MODULE_MARK";
/** The environment of the npm runs: no network use of npm's own. */
const NPM_ENV = { ...process.env, npm_config_offline: "true", npm_config_update_notifier: "false", npm_config_audit: "false", npm_config_fund: "false" };

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures.push(name);
}
const title = (text) => console.log(`\n== ${text}`);

/** One npm command in the repository; a failure ends the check. */
function npm(command) {
  const r = spawnSync(`npm ${command}`, { cwd: ROOT, shell: true, env: NPM_ENV, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`npm ${command} failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** Unpacks an npm tarball (ustar with optional pax paths, regular files only) and returns the paths inside `package/`. */
function unpack(tgz, into) {
  const tar = gunzipSync(readFileSync(tgz));
  const names = [];
  let paxPath = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start, length) => {
      const bytes = header.subarray(start, start + length);
      const end = bytes.indexOf(0);
      return bytes.subarray(0, end < 0 ? length : end).toString("utf8");
    };
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      paxPath = /^\d+ path=(.*)$/m.exec(body.toString("utf8"))?.[1] ?? null;
      continue;
    }
    const name = paxPath ?? [field(345, 155), field(0, 100)].filter((s) => s !== "").join("/");
    paxPath = null;
    if (type !== "0") throw new Error(`unexpected tar entry type ${type}: ${name}`);
    if (!name.startsWith("package/") || name.split("/").includes("..")) throw new Error(`unexpected tar path: ${name}`);
    const file = path.join(into, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
    names.push(name.slice("package/".length));
  }
  return names.sort();
}

/** What may not be in the tarball. */
const FORBIDDEN_PATHS = /^(dist\/(test|test-probe|assistant|assistant-tsc|preview|build)\/|dist\/spike\.|src\/|scripts\/|reports\/|tasks\/|release\/)|\.test\.|(^|\/)(fixtures|fakeConduit|apiExamples|devServer|stub|shellPlugin)\./;

/** The names of the plugin that left the shell. */
const PLUGIN_FILES = ["hours", "viewHours", "sessions", "viewSessions", "contextPackage", "viewContext", "recurring", "viewMenu"];
const CSS_CLASSES = [
  "nav-due", "section-title", "stat-of", "timeline", "tl-item", "tl-dot", "tl-error", "tl-body", "tl-head", "tl-time", "tl-op", "tl-meta", "tl-action",
  "tl-records", "tl-label", "rec-chip", "marks", "dl-wide", "card-source", "card-cut", "source-meta", "dot-sep", "rule-list", "rule", "rule-id",
  "rule-removed", "rec-hash-now", "card-hours", "hours-value", "hours-dl", "hours-declared", "card-gap", "hours-gap", "hours-counts", "hours-link",
  "strip-wrap", "strip", "strip-block", "strip-axis", "block-list",
];
/** Class names that are not also ordinary words, so they can be looked for as strings in scripts. */
const CSS_STRINGS = CSS_CLASSES.filter((c) => c.includes("-"));
const NAME_RULES = [
  ["plugin module names", new RegExp(`(?<![A-Za-z])(${PLUGIN_FILES.join("|")})\\.(js|d\\.ts|ts)\\b`), () => true],
  ["plugin routes", /#\/(hours|sessions|context)\b|#\/menu\//, () => true],
  ["plugin labels", /\b(Sessions|Hours|Menu|Recurring)\b|Open sessions/, () => true],
  ["plugin read tools", /dash_hours|dash_contexts/, () => true],
  ["plugin CSS selectors", new RegExp(`\\.(${CSS_CLASSES.join("|")})(?![A-Za-z0-9_-])`), (f) => f.endsWith(".css")],
  ["plugin CSS class strings", new RegExp(`["' ](${CSS_STRINGS.join("|")})["' ]`), (f) => f.endsWith(".js") || f.endsWith(".html")],
  ["mention of an assistant", /assistant/i, () => true],
];

/** A free port on 127.0.0.1 (the config does not allow 0). */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function request(port, o) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: o.headers ?? {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** The test fake (`dist/test/fakeConduit.js`) behind a minimal MCP endpoint over HTTP, for the unpacked CLI's real SDK client. */
async function fakeEndpoint() {
  const { fakeConduit } = await import(pathToFileURL(path.join(ROOT, "dist", "test", "fakeConduit.js")).href);
  const fake = fakeConduit();
  const session = await fake.factory();
  const seen = { authorization: new Set(), tools: [] };
  const server = http.createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST") return void res.writeHead(405).end();
      seen.authorization.add(req.headers.authorization ?? "");
      let text = "";
      for await (const chunk of req) text += String(chunk);
      const { id, method, params } = JSON.parse(text);
      if (id === undefined) return void res.writeHead(202).end();
      let out = { error: { code: -32601, message: "Method not found" } };
      if (method === "initialize") out = { result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "pack-check-fake", version: "1" } } };
      if (method === "tools/list") out = { result: { tools: (await session.listTools()).map((name) => ({ name, inputSchema: { type: "object" } })) } };
      if (method === "tools/call") {
        seen.tools.push(params.name);
        const a = await session.callTool(params.name, params.arguments ?? {});
        out = { result: { content: [{ type: "text", text: JSON.stringify(a.ok ? a.value : a.error) }], isError: !a.ok } };
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, ...out }));
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, seen, close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))) };
}

/** Runs the unpacked CLI over the fake, asks it for the page and two API calls, and stops it. */
async function checkCli(temp, unpacked) {
  const fake = await fakeEndpoint();
  let child;
  try {
    const port = await freePort();
    const config = path.join(temp, "dashboard.config.json");
    writeFileSync(config, JSON.stringify({ version: 1, port, conduitUrl: `http://127.0.0.1:${fake.port}/mcp`, tokenEnv: TOKEN_ENV }));
    child = spawn(process.execPath, [path.join(unpacked, "dist", "index.js"), "--config", config], { cwd: temp, env: { ...process.env, [TOKEN_ENV]: TOKEN, CONDUIT_DASHBOARD_PAGE_TOKEN: PAGE_TOKEN }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    await new Promise((resolve, reject) => {
      const limit = setTimeout(() => reject(new Error(`the CLI did not connect:\n${out}\n${err}`)), 20_000);
      const done = (f, v) => (clearTimeout(limit), f(v));
      child.stdout.on("data", (d) => {
        out += d;
        if (out.includes('"listening"') && out.includes('"conduit_connected"')) done(resolve);
      });
      child.once("exit", (code) => done(reject, new Error(`the CLI ended (${code}):\n${out}\n${err}`)));
    });
    const index = await request(port, { path: "/" });
    check("the unpacked CLI serves index.html", index.status === 200 && index.body === readFileSync(path.join(unpacked, "dist", "public", "index.html"), "utf8"), `GET / ${index.status}, ${index.headers["content-type"]}`);
    const mod = await request(port, { path: "/plugins.js" });
    check("its /plugins.js is the empty list", mod.status === 200 && mod.body === "export default [];\n");
    const post = (tool) => request(port, { method: "POST", path: `/api/${tool}`, headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json", "x-conduit-dash-token": PAGE_TOKEN }, body: "{}" });
    const meta = await post("dash_meta");
    check("dash_meta goes through the real SDK client to the fake", meta.status === 200 && JSON.parse(meta.body).kinds.length > 0, `${meta.status}`);
    const foreign = [await post("dash_hours"), await post("dash_contexts")];
    check("read tools no plugin registered are 404 and never reach the fake", foreign.every((r) => r.status === 404) && !fake.seen.tools.some((t) => t === "dash_hours" || t === "dash_contexts"), foreign.map((r) => r.status).join(", "));
    check("the CLI sent the token of its environment variable", [...fake.seen.authorization].join() === `Bearer ${TOKEN}`);
  } finally {
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      const ended = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await ended;
    }
    await fake.close();
  }
}

/** A consumer of the unpacked package, type-checked with this repository's tsc. */
function checkConsumer(temp, unpacked, links) {
  const consumer = path.join(temp, "consumer");
  mkdirSync(path.join(consumer, "node_modules"), { recursive: true });
  const link = path.join(consumer, "node_modules", PKG.name);
  symlinkSync(unpacked, link, "junction");
  links.push(link);
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    path.join(consumer, "consumer.ts"),
    [
      'import type { DashboardClientPlugin, ShellApi } from "conduit-dashboard/client-types";',
      'import { DASHBOARD_VERSION, runDashboard, SHELL_API_VERSION } from "conduit-dashboard";',
      "",
      "const plugin: DashboardClientPlugin = {",
      '  id: "consumer",',
      '  shellApi: "^0.1.0",',
      "  install: (api: ShellApi) => ({ active: () => api.version === SHELL_API_VERSION, screens: [] }),",
      "};",
      "export const run: typeof runDashboard = runDashboard;",
      "// @ts-expect-error The version is a string: an unresolved (any) import would leave this directive unused and fail.",
      "export const wrong: number = DASHBOARD_VERSION;",
      "export default plugin;",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        lib: ["ES2023", "DOM", "DOM.Iterable"],
        strict: true,
        noEmit: true,
        typeRoots: [path.join(ROOT, "node_modules", "@types").replaceAll("\\", "/")],
        types: ["node"],
      },
      files: ["consumer.ts"],
    }),
  );
  const tsc = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
  const r = spawnSync(process.execPath, [tsc, "-p", consumer, "--listFiles"], { cwd: consumer, encoding: "utf8" });
  const output = `${r.stdout}${r.stderr}`;
  const own = output.split(/\r?\n/).filter((l) => /\/package\/dist\/(lib\.d\.ts|client\/pluginTypes\.d\.ts)$/.test(l.replaceAll("\\", "/")));
  check("a consumer type-checks against the unpacked declarations (tsc)", r.status === 0 && own.length === 2, r.status === 0 ? `${own.length} entry declarations of the unpacked package read` : `\n${output.split(/\r?\n/).filter((l) => /error/.test(l)).join("\n")}`);
}

async function main() {
  title("stale private module, then npm run build");
  const stale = [];
  for (const folder of ["client", "public"]) {
    const dir = path.join(ROOT, "dist", folder);
    mkdirSync(dir, { recursive: true });
    for (const ext of ["js", "js.map", "d.ts"]) {
      const file = path.join(dir, `${STALE}.${ext}`);
      writeFileSync(file, `// ${STALE_MARK}\n`);
      stale.push(file);
    }
  }
  console.log(`placed ${stale.length} files: dist/client and dist/public, ${STALE}.{js,js.map,d.ts}`);
  npm("run build");
  check("the build removed the stale module from dist/client and dist/public", stale.every((f) => !existsSync(f)));

  title(`npm pack --pack-destination release`);
  mkdirSync(path.join(ROOT, "release"), { recursive: true });
  npm("pack --pack-destination release");
  const tgz = path.join(ROOT, "release", TARBALL);
  const bytes = readFileSync(tgz);
  console.log(`release/${TARBALL}: ${bytes.length} bytes`);

  const temp = mkdtempSync(path.join(tmpdir(), "conduit-dashboard-pack-"));
  const links = [];
  try {
    const names = unpack(tgz, temp);
    const unpacked = path.join(temp, "package");
    const text = (name) => readFileSync(path.join(unpacked, name), "utf8");

    title(`file list (${names.length} files)`);
    for (const name of names) console.log(`  ${name}`);
    const forbidden = names.filter((n) => FORBIDDEN_PATHS.test(n));
    check("no test, probe, preview, build step, plugin folder, fixture, report or task in the tarball", forbidden.length === 0, forbidden.join(", "));
    const needed = ["package.json", "README.md", "docs/PLUGINS.md", "config/dashboard.config.schema.json", "dist/lib.js", "dist/lib.d.ts", "dist/index.js", "dist/client/pluginTypes.d.ts", "dist/public/index.html", "dist/public/assets.json"];
    const absent = needed.filter((n) => !names.includes(n));
    check("the run-time files and declarations are there", absent.length === 0, absent.join(", "));

    title("the stale module");
    check("not in the tarball (no such path, no such content)", !names.some((n) => n.includes(STALE)) && !names.some((n) => text(n).includes(STALE_MARK)));
    const { assetTable } = await import(pathToFileURL(path.join(unpacked, "dist", "assets.js")).href);
    for (const mode of ["app", "sheet"]) {
      const table = assetTable(text("dist/public/assets.json"), mode);
      check(`not in the ${mode} mode table`, table.size > 0 && ![...table].some(([p, e]) => p.includes(STALE) || e.name.includes(STALE)), `${table.size} routes`);
    }

    title("names of the plugin that left the shell, over every file of the tarball");
    const binary = names.filter((n) => readFileSync(path.join(unpacked, n)).includes(0));
    check("every file of the tarball is text, so every one is scanned", binary.length === 0, binary.join(", "));
    const moduleFiles = names.filter((n) => PLUGIN_FILES.includes(path.posix.basename(n).split(".")[0]));
    check("no plugin module file", moduleFiles.length === 0, moduleFiles.join(", "));
    for (const [rule, pattern, applies] of NAME_RULES) {
      const scanned = names.filter(applies);
      const hits = [];
      for (const n of scanned) {
        text(n).split("\n").forEach((line, i) => {
          const m = pattern.exec(line);
          if (m !== null) hits.push(`${n}:${i + 1} ${m[0]}`);
        });
      }
      check(`no ${rule}`, scanned.length > 0 && hits.length === 0, hits.length === 0 ? `${scanned.length} files` : `\n  ${hits.join("\n  ")}`);
    }
    console.log("Allowed and not matched by these rules: the module context.js (view context), the address parameter menu, formatHM.");

    title("the unpacked package");
    const deps = path.join(unpacked, "node_modules");
    symlinkSync(path.join(ROOT, "node_modules"), deps, "junction");
    links.push(deps);
    const probe = `const m = await import(${JSON.stringify(pathToFileURL(path.join(unpacked, "dist", "lib.js")).href)});
process.stdout.write(JSON.stringify({ names: Object.keys(m).sort(), resources: process.getActiveResourcesInfo() }));`;
    const imported = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: temp, encoding: "utf8", timeout: 20_000 });
    const answer = imported.status === 0 ? JSON.parse(imported.stdout) : null;
    check(
      "importing dist/lib.js starts no server",
      answer !== null && !answer.resources.some((r) => /Server|Timeout/.test(r)) && answer.names.join() === "DASHBOARD_VERSION,SHELL_API_VERSION,productionDeps,runDashboard",
      answer === null ? `${imported.status} ${imported.stderr}` : `the child ended by itself; exports ${answer.names.join(", ")}`,
    );
    await checkCli(temp, unpacked);
    checkConsumer(temp, unpacked, links);
  } finally {
    // The junctions go first, by themselves, so removing the folder can never reach into what they point at.
    for (const link of links) unlinkSync(link);
    rmSync(temp, { recursive: true, force: true });
  }
  title("clean up");
  check("the temporary folder is removed", !existsSync(temp));
  check("this repository's node_modules is intact", existsSync(path.join(ROOT, "node_modules", "@modelcontextprotocol", "client", "package.json")));

  title("result");
  console.log(`SHA256 ${createHash("sha256").update(bytes).digest("hex")}  release/${TARBALL}`);
  console.log(failures.length === 0 ? "pack-check: PASS" : `pack-check: FAIL (${failures.length}): ${failures.join("; ")}`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

await main();

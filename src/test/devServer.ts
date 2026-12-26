/**
 * Local preview of the dashboard against the fake Conduit (fake tokens, no Conduit). Test code: never part of `npm start`.
 *
 *   node dist/test/devServer.js --port 4792 [--down-file <path>] [--probe] [--probe-tools-file <path>]
 *
 * While the file named by `--down-file` holds the word `down`, the fake Conduit answers like a stopped server (to see the banner and
 * the recovery). Write any other text into it to bring the fake back.
 *
 * `--probe` registers the probe plugin (`src/test/probe/`, built by `npm run build:probe`). With `--probe` or
 * `--probe-tools-file` the fake has the probe's tool `probe_read`; while the file named by `--probe-tools-file` holds the word `off`, the
 * fake does not advertise it (a switch ends the fake's open sessions, as a Conduit restart with another tool list would).
 * `--probe-tools-file` without `--probe` shows the public shell over a session that advertises the probe's tool.
 *
 * `--call-log` writes every tool call the fake receives to stdout
 * as a `fake_call` line with its arguments; `--menu-where` adds the view menu item `open-deadlines` with a fixed `where`
 * (`status = open`, which 7 of the 9 deadlines satisfy); `--page-items <n>` cuts every list answer at n items (`truncated`), so
 * paging shows with few records.
 *
 * The bare core: `--bare empty` or `--bare one-kind` serves the shell alone (no plugin
 * registered, also not the probe) over a fake core without a plugin's additions: no kinds and no addons, or the writable kind `deadlines` and
 * the addon `synth` (see `fakeConduit`, option `bare`).
 *
 * The shell registers no plugin of its own. Without `--probe` the preview is the public shell (as `npm start`), over the full
 * fake or, with `--bare`, over a bare core.
 */
import { existsSync, readFileSync } from "node:fs";
import { createFiles } from "../files.js";
import { createLogger } from "../log.js";
import { runDashboard } from "../run.js";
import { fakeConduit, type BareCore } from "./fakeConduit.js";
import { probePlugin } from "./probe/server.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fileSays(file: string | undefined, word: string): boolean {
  return file !== undefined && existsSync(file) && readFileSync(file, "utf8").trim() === word;
}

/** The view menu item with a fixed `where` (`--menu-where`): no `columns` and no `order`, so `dashboard.kinds` gives both. */
const OPEN_DEADLINES_ITEM = { id: "open-deadlines", label: "Open deadlines", type: "view", kind: "deadlines", where: [{ field: "status", op: "eq", value: { const: "open" } }] };

/** Made up and public: it only pairs a browser with this preview, so it may be printed. The form of a real one: 32 bytes as base64. */
const PREVIEW_PAGE_TOKEN = "fake+preview/page+token/not+a+secret+000000=";

const port = Number(arg("--port") ?? "4792");
const downFile = arg("--down-file");
const withProbe = process.argv.includes("--probe");
const probeToolsFile = arg("--probe-tools-file");
const pageItems = arg("--page-items");
const bareArg = arg("--bare");
if (process.argv.includes("--bare") && bareArg !== "empty" && bareArg !== "one-kind") {
  process.stderr.write("preview: --bare takes empty or one-kind\n");
  process.exit(1);
}
const bare = bareArg as BareCore | undefined;
const log = createLogger((line) => process.stdout.write(line));
let callNo = 0;
const fake = fakeConduit({
  isDown: () => fileSays(downFile, "down"),
  ...(withProbe || probeToolsFile !== undefined ? { probe: { advertised: () => !fileSays(probeToolsFile, "off") } } : {}),
  ...(process.argv.includes("--menu-where") ? { menu: [OPEN_DEADLINES_ITEM] } : {}),
  ...(pageItems !== undefined && /^[1-9]\d{0,2}$/.test(pageItems) ? { pageItems: Number(pageItems) } : {}),
  ...(bare !== undefined ? { bare } : {}),
  ...(process.argv.includes("--call-log") ? { onCall: (tool: string, args: Record<string, unknown>) => log.event("fake_call", { n: ++callNo, tool, args: JSON.stringify(args) }) } : {}),
});
const real = createFiles("unused");
const result = await runDashboard({
  argv: ["--config", "memory"],
  env: { CONDUIT_DASHBOARD_PREVIEW_TOKEN: "fake-preview-token-not-a-secret", CONDUIT_DASHBOARD_PAGE_TOKEN: PREVIEW_PAGE_TOKEN },
  makeFiles: () => ({
    readConfig: async () => JSON.stringify({ version: 1, port, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: "CONDUIT_DASHBOARD_PREVIEW_TOKEN" }),
    readAsset: (name) => real.readAsset(name),
    readPluginFile: (dir, name) => real.readPluginFile(dir, name),
  }),
  makeSessions: () => fake.factory,
  log,
  // As `npm start`: no plugin; the probe when asked (not over a bare core).
  plugins: withProbe && bare === undefined ? [probePlugin] : [],
});
if (!result.ok) {
  process.stderr.write(`preview: ${result.error}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`preview: open http://127.0.0.1:${result.server.port}/#pair=${PREVIEW_PAGE_TOKEN}\n`);
}

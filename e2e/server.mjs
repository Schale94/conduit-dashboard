// The server of the browser tests: the dashboard over the fake Conduit (as dist/test/devServer.js) plus the test plugin in e2e/plugin,
// which gives the kind `builds` a template with `columns`. 127.0.0.1 only. Needs `npm run build` (the test:e2e script does it).
import { fileURLToPath } from "node:url";
import { createFiles } from "../dist/files.js";
import { createLogger } from "../dist/log.js";
import { runDashboard } from "../dist/run.js";
import { fakeConduit } from "../dist/test/fakeConduit.js";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1024) {
  process.stderr.write("e2e server: first argument is the port\n");
  process.exit(1);
}
const log = createLogger((line) => process.stdout.write(line));
// Two items per answer: the pager has a next page with the fake's few records.
const fake = fakeConduit({ pageItems: 2 });
const real = createFiles("unused");
const result = await runDashboard({
  argv: ["--config", "memory"],
  // The page token comes from playwright.config.ts, which also puts it in the browser's storage.
  env: { CONDUIT_DASHBOARD_PREVIEW_TOKEN: "fake-preview-token-not-a-secret", CONDUIT_DASHBOARD_PAGE_TOKEN: process.env.CONDUIT_DASHBOARD_PAGE_TOKEN },
  makeFiles: () => ({
    readConfig: async () => JSON.stringify({ version: 1, port, conduitUrl: "http://127.0.0.1:4790/mcp", tokenEnv: "CONDUIT_DASHBOARD_PREVIEW_TOKEN" }),
    readAsset: (name) => real.readAsset(name),
    readPluginFile: (dir, name) => real.readPluginFile(dir, name),
  }),
  makeSessions: () => fake.factory,
  log,
  plugins: [{ id: "e2e", shellApi: "^0.1.0", readTools: [], assetsDir: fileURLToPath(new URL("./plugin/", import.meta.url)) }],
});
if (!result.ok) {
  process.stderr.write(`e2e server: ${result.error}\n`);
  process.exitCode = 1;
}

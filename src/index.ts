/**
 * Entry point: `node dist/index.js --config <path>` (or CONDUIT_DASHBOARD_CONFIG), `--components` for the component sheet.
 * The CLI of the package: the same `productionDeps()` a private entry point uses (`src/lib.ts`).
 */
import { productionDeps, runDashboard } from "./lib.js";

const result = await runDashboard({
  ...productionDeps(),
  argv: process.argv.slice(2),
  env: process.env,
  plugins: [], // The public shell registers no plugin; a private entry point passes its own.
});

if (!result.ok) {
  process.stderr.write(`conduit-dashboard: refusing to start: ${result.error}\n`);
  process.exitCode = 1;
} else {
  const stop = () => {
    void result.stop().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

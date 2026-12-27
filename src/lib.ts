/**
 * The package entry of the shell: `import { runDashboard, productionDeps } from "conduit-dashboard"`.
 * No side effects: importing this module starts nothing, reads nothing and registers no plugin. A private entry point registers its
 * plugins in its own code:
 *
 *   const result = await runDashboard({ ...productionDeps(), argv: process.argv.slice(2), env: process.env, plugins: [myPlugin] });
 *
 * The browser types of the plugin contract are the separate export `conduit-dashboard/client-types` (`import type` only).
 */
import { createFiles } from "./files.js";
import { createLogger } from "./log.js";
import type { RunDeps } from "./run.js";
import { sdkSessionFactory } from "./sdkSession.js";

export { runDashboard } from "./run.js";
export type { RunDeps, RunResult } from "./run.js";
export type { DashboardPlugin } from "./dashboardPlugins.js";
export { SHELL_API_VERSION } from "./client/shellApi.js";
export type { DashboardClientPlugin, Meta, Registration, ShellApi, ViewContext } from "./client/pluginTypes.js";

/** The shell's own version, as `package.json` has it (a test keeps them equal); a plugin package can pin against it. */
export const DASHBOARD_VERSION = "0.3.1";

/** The MCP client info the dashboard announces to Conduit. */
const CLIENT_INFO = { name: "conduit-dashboard", version: "0.0.0" };

/**
 * The real outside effects of `runDashboard`: the files (config, and the shell's own assets from the `public` folder next to the
 * compiled modules of this package), the MCP session factory over the SDK, and a logger to stdout. The caller adds `argv`, `env` and
 * `plugins`.
 */
export function productionDeps(): Pick<RunDeps, "makeFiles" | "makeSessions" | "log"> {
  return {
    makeFiles: createFiles,
    makeSessions: (url, token) => sdkSessionFactory(url, token, CLIENT_INFO),
    log: createLogger((line) => process.stdout.write(line)),
  };
}

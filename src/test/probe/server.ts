/**
 * The probe plugin's server descriptor. Test code: registered only by tests and by
 * `node dist/test/devServer.js --probe`, never by `npm start`. Its client is built by `npm run build:probe`.
 */
import { fileURLToPath } from "node:url";
import type { DashboardPlugin } from "../../dashboardPlugins.js";

/** The probe's own read tool, advertised by the fake Conduit only when asked to (so the core's tool list cannot hide a missing one). */
export const PROBE_TOOL = "probe_read";

/** dist/test-probe/public, next to this compiled module's dist/test/probe/. */
export const PROBE_ASSETS_DIR = fileURLToPath(new URL("../../test-probe/public/", import.meta.url));

export const probePlugin: DashboardPlugin = { id: "probe", shellApi: "^0.1.0", readTools: [PROBE_TOOL], assetsDir: PROBE_ASSETS_DIR };

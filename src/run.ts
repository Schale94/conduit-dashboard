/**
 * Start-up of the dashboard process. Every outside effect is passed in, so tests run it in-process with a
 * spy `DashboardFiles` and the MCP stub; `index.ts` wires the real ones.
 *
 * Plugins come only from the entry point's code (`plugins`, default none); the config has no key for them.
 * In app mode a plugin that fails a check refuses the start before anything is served. The sheet never loads plugins.
 */
import { handleApi } from "./api.js";
import { CONFIG_PATH_ENV, parseComponentsPort, parseConfig, resolvePageToken, resolveRemoteToken, resolveToken } from "./config.js";
import type { DashboardFiles } from "./dashboardFiles.js";
import { checkPlugins, type DashboardPlugin } from "./dashboardPlugins.js";
import type { Logger } from "./log.js";
import { ConduitClient, type SessionFactory, type Timer } from "./mcpClient.js";
import { startServer, type RunningServer } from "./server.js";

export interface RunDeps {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  /** Makes the files interface for the config path given by `--config` or the config env variable. */
  makeFiles: (configPath: string) => DashboardFiles;
  /** Makes the MCP session factory from the checked Conduit URL and the token. */
  makeSessions: (url: URL, token: string) => SessionFactory;
  log: Logger;
  timer?: Timer;
  /** Overrides the config port (0 = any free port); not settable from the command line. */
  portOverride?: number;
  /** The plugins the entry point registers (default none). */
  plugins?: readonly DashboardPlugin[];
}

export type RunResult = { ok: true; server: RunningServer; client: ConduitClient | null; stop(): Promise<void> } | { ok: false; error: string };

function argValue(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function runDashboard(d: RunDeps): Promise<RunResult> {
  const components = d.argv.includes("--components");
  const configPath = argValue(d.argv, "--config") ?? d.env[CONFIG_PATH_ENV];
  if (configPath === undefined || configPath === "") return { ok: false, error: `no config: pass --config <path> or set ${CONFIG_PATH_ENV}` };
  const files = d.makeFiles(configPath);

  let text: string;
  try {
    text = await files.readConfig();
  } catch {
    return { ok: false, error: "the config file cannot be read" };
  }

  if (components) {
    // The component sheet: only `port` is read; no token, no Conduit.
    const port = parseComponentsPort(text);
    if (!port.ok) return port;
    const server = await startServer({ port: d.portOverride ?? port.value, mode: "sheet", files, log: d.log });
    return { ok: true, server, client: null, stop: () => server.close() };
  }

  const config = await parseConfig(text);
  if (!config.ok) return config;
  const token = resolveToken(config.value, d.env);
  if (!token.ok) return token;
  // After the Conduit token: with neither set, the first error names the Conduit token's variable.
  const pageToken = resolvePageToken(config.value, d.env, token.value);
  if (!pageToken.ok) return pageToken;
  const plugins = await checkPlugins(d.plugins ?? [], files);
  if (!plugins.ok) return plugins;

  // The remote Host (optional): a token that is missing, empty or too short keeps it off; the loopback dashboard is not affected.
  let remote: { host: string; token: string | null } | undefined;
  if (config.value.remote !== undefined) {
    const remoteToken = resolveRemoteToken(config.value.remote, d.env);
    // The values must differ: the pairing link carries the remote token, and a phone holding the Conduit token could reach Conduit itself.
    // With the page token's value a lost phone would mean a new pairing of the local browsers too.
    // Plain equality inside this process; no value is printed, logged or returned.
    const sameAsConduit = remoteToken.ok && remoteToken.value === token.value;
    const sameAsPage = remoteToken.ok && remoteToken.value === pageToken.value;
    if (!remoteToken.ok) d.log.event("remote_disabled", { reason: remoteToken.reason, variable: config.value.remote.tokenEnv });
    else if (sameAsConduit) d.log.event("remote_disabled", { reason: "same-as-conduit", variable: config.value.remote.tokenEnv });
    else if (sameAsPage) d.log.event("remote_disabled", { reason: "same-as-page", variable: config.value.remote.tokenEnv });
    remote = { host: config.value.remote.host, token: remoteToken.ok && !sameAsConduit && !sameAsPage ? remoteToken.value : null };
  }

  const client = new ConduitClient({ connect: d.makeSessions(new URL(config.value.conduitUrl), token.value), log: d.log, ...(d.timer ? { timer: d.timer } : {}) });
  const server = await startServer({
    port: d.portOverride ?? config.value.port,
    mode: "app",
    files,
    log: d.log,
    api: (req) => handleApi(client, req, plugins.value),
    plugins: plugins.value,
    pageToken: pageToken.value,
    ...(remote ? { remote } : {}),
  });
  // The first connect runs in the background; until it succeeds the API answers UNAVAILABLE.
  void client.start();
  return {
    ok: true,
    server,
    client,
    async stop() {
      await server.close();
      await client.close();
    },
  };
}

/**
 * SDK client spike. Connects to a running Conduit with the SDK v2 client, calls the `ping` tool once and
 * prints what came back. Nothing else is called. The token is read from the environment variable named by `--token-env` and is
 * never printed.
 *
 *   node dist/spike.js --url http://127.0.0.1:<port>/mcp --token-env <VARIABLE_NAME>
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const url = arg("--url");
  const tokenEnv = arg("--token-env");
  if (url === undefined || tokenEnv === undefined) {
    console.error("usage: node dist/spike.js --url <conduit /mcp url> --token-env <VARIABLE_NAME>");
    return 2;
  }
  const token = process.env[tokenEnv];
  if (token === undefined || token === "") {
    console.error(`spike: environment variable ${tokenEnv} is not set`);
    return 2;
  }
  const client = new Client({ name: "conduit-dashboard-spike", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider: { token: async () => token } });
  try {
    await client.connect(transport);
    const info = client.getServerVersion();
    console.log(`spike: handshake ok; server ${info?.name ?? "?"} ${info?.version ?? "?"}; protocol ${transport.protocolVersion ?? "?"}`);
    const result = await client.callTool({ name: "ping", arguments: {} });
    const first = Array.isArray(result.content) ? result.content[0] : undefined;
    const text = first !== undefined && first.type === "text" ? first.text : "";
    const value = JSON.parse(text) as { serverVersion?: unknown; client?: unknown; role?: unknown };
    console.log(`spike: ping ok; isError ${result.isError === true}; serverVersion ${String(value.serverVersion)}; client ${String(value.client)}; role ${String(value.role)}`);
    return result.isError === true ? 1 : 0;
  } catch (e) {
    console.error(`spike: failed: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    return 1;
  } finally {
    await client.close().catch(() => undefined);
  }
}

process.exitCode = await main();

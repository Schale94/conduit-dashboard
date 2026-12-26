/**
 * The real `SessionFactory`: the SDK v2 client over Streamable HTTP. The token goes only into the
 * `Authorization` header through the transport's `authProvider`; it is never logged or returned.
 */
import { Client, SdkHttpError, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { TransportFailure, type FailureKind, type McpSession, type SessionFactory, type ToolAnswer } from "./mcpClient.js";

const ADDON_LONG_REQUEST_MS = 310_000;

const END_SESSION_MS = 2_000;

const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_SOCKET", "UND_ERR_CLOSED"]);

function errorCode(e: unknown): string | undefined {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Maps what the SDK throws to a failure kind. Unknown errors are `protocol` (the call reached Conduit, the answer was not usable). */
export function classifyError(e: unknown): FailureKind {
  if (e instanceof TransportFailure) return e.kind;
  if (e instanceof UnauthorizedError) return "unauthorized";
  if (e instanceof SdkHttpError) {
    if (e.status === 404) return "session-gone";
    if (e.status === 403) return "forbidden";
    if (e.status === 401) return "unauthorized";
    return e.status >= 500 ? "network" : "protocol";
  }
  // fetch() rejects with a TypeError whose cause carries the socket error code.
  for (let cur: unknown = e, depth = 0; cur !== undefined && cur !== null && depth < 4; cur = (cur as { cause?: unknown }).cause, depth++) {
    const code = errorCode(cur);
    if (code !== undefined && NETWORK_CODES.has(code)) return "network";
  }
  if (e instanceof TypeError && /fetch failed/i.test(e.message)) return "network";
  const code = errorCode(e);
  // SDK errors when the connection closed or timed out.
  if (code === "CONNECTION_CLOSED" || code === "NOT_CONNECTED" || code === "REQUEST_TIMEOUT" || code === "SEND_FAILED") return "network";
  return "protocol";
}

/** Reads Conduit's answer: one text block with JSON; `isError` marks `{ code, message, details? }`. */
export function readToolResult(result: { content?: unknown; isError?: unknown }): ToolAnswer {
  const first = Array.isArray(result.content) ? (result.content[0] as { type?: unknown; text?: unknown } | undefined) : undefined;
  const text = first?.type === "text" && typeof first.text === "string" ? first.text : undefined;
  let value: unknown;
  try {
    value = text === undefined ? undefined : JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (result.isError === true) {
    const err = value as { code?: unknown; message?: unknown; details?: unknown } | undefined;
    if (typeof err?.code === "string" && typeof err.message === "string") {
      return { ok: false, error: err.details === undefined ? { code: err.code, message: err.message } : { code: err.code, message: err.message, details: err.details } };
    }
    // Not a Conduit error shape: the SDK's own answer, such as an unknown tool.
    throw new TransportFailure("protocol", "the tool answered without a Conduit error");
  }
  if (value === undefined) throw new TransportFailure("protocol", "the tool answer is not JSON text");
  return { ok: true, value };
}

/**
 * Ends the session at Conduit (HTTP DELETE), then closes the connection. `close()` alone leaves the session open there. Never waits
 * longer than END_SESSION_MS.
 */
async function endSession(client: Client, transport: StreamableHTTPClientTransport): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, END_SESSION_MS);
  });
  await Promise.race([transport.terminateSession().catch(() => undefined), limit]);
  clearTimeout(timer);
  await client.close();
}

export function sdkSessionFactory(url: URL, token: string, clientInfo: { name: string; version: string }): SessionFactory {
  return async () => {
    const client = new Client(clientInfo);
    const transport = new StreamableHTTPClientTransport(url, { authProvider: { token: async () => token } });
    try {
      await client.connect(transport);
    } catch (e) {
      // The SDK has closed the transport by now, so a DELETE would not be sent.
      await client.close().catch(() => undefined);
      throw new TransportFailure(classifyError(e), "connect failed");
    }
    const session: McpSession = {
      async callTool(name, args) {
        let result;
        try {
          const options = name === "task" || name === "dash_addon_input" ? { timeout: ADDON_LONG_REQUEST_MS } : undefined;
          result = await client.callTool({ name, arguments: args }, options);
        } catch (e) {
          throw new TransportFailure(classifyError(e), "call failed");
        }
        return readToolResult(result);
      },
      // Without a cursor the SDK walks every page and returns the aggregated list with no `nextCursor` (verified in
      // node_modules/@modelcontextprotocol/client/dist/client-BTIWJvaF.d.mts, `listTools`, 2026-12-14).
      async listTools() {
        let result;
        try {
          result = await client.listTools();
        } catch (e) {
          throw new TransportFailure(classifyError(e), "tool list failed");
        }
        return result.tools.map((tool) => tool.name);
      },
      close: () => endSession(client, transport),
    };
    return session;
  };
}

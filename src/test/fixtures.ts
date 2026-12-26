/**
 * MCP answers for the stub. The four dashboard tools answer with the examples of Conduit's docs/DASHBOARD_API.md (copied in
 * apiExamples.ts). `status`, `get` and the write tools have no example there: their answers are written from Conduit's code
 * (src/mcp.ts `status`, src/tools/getTool.ts, src/write/types.ts `WriteToolResult`; read 2026-12-08). Synthetic data only.
 */
import { DASH_CALLS_EXAMPLE, DASH_CONTEXTS_EXAMPLE, DASH_HOURS_EXAMPLE, DASH_META_EXAMPLE, DASH_RECORDS_EXAMPLE } from "./apiExamples.js";

/** The example's fixed configHash. */
export const META_HASH_A = DASH_META_EXAMPLE.configHash as string;
export const META_HASH_B = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** The `dash_meta` example, with another configHash when given. */
export function dashMeta(configHash = META_HASH_A): Record<string, unknown> {
  return { ...clone(DASH_META_EXAMPLE), configHash };
}

export const DASH_RECORDS = clone(DASH_RECORDS_EXAMPLE);
export const DASH_CALLS = clone(DASH_CALLS_EXAMPLE);
export const DASH_CONTEXTS = clone(DASH_CONTEXTS_EXAMPLE);
export const DASH_HOURS = clone(DASH_HOURS_EXAMPLE);

/** `status` (shape of Conduit src/mcp.ts; kinds from the example instance). */
export const STATUS = {
  serverVersion: "0.0.0",
  kinds: (DASH_META_EXAMPLE.kinds as { name: string; schemaVersion: number; records: number }[]).map((k) => ({ name: k.name, schemaVersion: k.schemaVersion, records: k.records, bytes: 180 * k.records, state: "ok" })),
  degraded: false,
  degradedReason: null,
  connections: 2,
  lastTransaction: { time: "2026-12-07T11:58:00.000Z", source: "tool" },
  warnings: [],
  personas: 3,
  tickets: 1,
  writeTools: 15,
  effects: 2,
};

/** `get` (shape of Conduit src/tools/getTool.ts). */
export const GET_ANSWER = { blocked: false, items: [], notFound: [], omitted: [] };

/** A write tool answer (shape of Conduit src/write/types.ts WriteToolResult). */
export const WRITE_RESULT = {
  kind: "posts",
  id: "p0003",
  hash: "0a1b2c3d4e5f",
  derived: [{ derivation: "publish-deadline", kind: "deadlines", id: "d0010", hash: "5f4e3d2c1b0a" }],
  closed: [],
  session: { resolved: false, reason: "no-ticket" },
};

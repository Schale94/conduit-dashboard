/**
 * The shapes of Conduit's dashboard tools as the shell reads them. Source: Conduit docs/DASHBOARD_API.md for
 * `dash_meta`, `dash_records` and `dash_calls`; Conduit's code for `status`, `get` and the write tools (no example in that file).
 * Types only: nothing here knows a kind, persona or field name of an instance.
 *
 * Core fields only: fields, tools and `status` additions of a plugin are that plugin's own types, behind
 * its own shape check.
 */

export type JsonSchema = Record<string, unknown>;

export interface Lifecycle {
  field: string;
  initial: string;
  closed: string;
  closedOnField?: string;
  reasonField?: string;
}

export interface Provenance {
  created?: string;
  changed?: string;
}

export type WriteVerb = "add" | "edit" | "close";

export interface KindWrite {
  noun: string;
  tools: WriteVerb[];
  lifecycle: Lifecycle | null;
  provenance: Provenance | null;
  inputSchemas: Partial<Record<WriteVerb, JsonSchema>>;
}

export interface MetaKind {
  name: string;
  part: "state" | "external";
  schemaVersion: number;
  records: number;
  state: "ok" | "blocked" | "writing";
  schema: JsonSchema;
  links: Record<string, string>;
  write: KindWrite | null;
}

export type WhereValue = { const: string | number | boolean | (string | number | boolean)[] } | { today: number };
export type WhereOp = "eq" | "in" | "contains" | "exists" | "lte" | "gte";

export interface Where {
  field: string;
  op: WhereOp;
  value: WhereValue;
}

export interface Order {
  field: string;
  dir: "asc" | "desc";
}

export interface Meta {
  configHash: string;
  serverTime: string;
  localDate: string;
  limits: { maxGetIds: number; getBudgetBytes: number; maxResponseBytes: number };
  kinds: MetaKind[];
  workspaces: unknown[];
  /** The enabled addons with their views; absent from an older Conduit. */
  addons?: MetaAddon[];
  /** The dashboard's own block; the core always sends it (Conduit `dashTools.ts`). */
  dashboard: { maxResponseBytes: number };
}

// ---------- Addons (Conduit docs/DASHBOARD_API.md and config/view.schema.json) ----------

export type ViewFormat = "text" | "number" | "h:mm" | "date" | "usd" | "boolean";

export type ViewControl =
  | { type: "date"; name: string; label: string }
  | { type: "select"; name: string; label: string; options: string[] }
  | { type: "number"; name: string; label: string; min: number; max: number; integer?: boolean }
  | { type: "text"; name: string; label: string };

export type ViewDisplay =
  | { type: "cards"; cards: { label: string; pointer: string; format: ViewFormat }[] }
  | { type: "table"; pointer: string; columns: { label: string; pointer: string; format?: ViewFormat }[] }
  | { type: "list"; pointer: string };

interface AddonViewBase {
  id: string;
  title: string;
  action: string;
}

export type AddonView = AddonViewBase & {
  controls?: ViewControl[];
  display: ViewDisplay;
} & ({ type: "report" } | { type: "upload"; accept: string[] });

export const JOB_ANSWER_BRANCHES = ["accepted", "rejected", "notSent", "running", "done", "failed"] as const;
export type JobAnswerBranch = (typeof JOB_ANSWER_BRANCHES)[number];
export const JOB_STATES = ["draft", "discarded", "pending", "submitted", "rejected", "refused", "uncertain", "done", "failed"] as const;
export type JobState = (typeof JOB_STATES)[number];
export const JOB_REQUEST_KEY = /^[A-Za-z0-9._-]{8,64}$/;

export interface AddonJob {
  addon: string;
  action: string;
  requestKey: string;
  state: JobState;
  t: number;
  tStart?: number;
  tChanged: number;
  draft: Record<string, unknown>;
  answer: Record<string, unknown> | null;
  answerOf?: JobAnswerBranch | "core";
  answerWithheld: boolean;
  ref?: string;
  inputSha256: string;
  file?: { output: string; name: string; bytes: number };
}

export interface JobsView extends AddonViewBase {
  type: "jobs";
  draftAction: string;
  checkAction: string;
  cost: string;
  draft: Extract<ViewDisplay, { type: "cards" }>["cards"];
  input?: "image";
  answers?: Partial<Record<JobAnswerBranch, JobsView["draft"]>>;
}

export function isSupportedViewType(type: unknown): type is AddonView["type"] | JobsView["type"] {
  return type === "report" || type === "upload" || type === "jobs";
}

const VIEW_ID = /^[a-z][a-z0-9_]{1,40}$/;
const VIEW_TEXT = /^[^\u0000-\u001f\u007f]+$/u;
const VIEW_POINTER = /^(\/[^/]*)*$/;
const JOB_VIEW_FIELDS = new Set(["id", "title", "type", "action", "draftAction", "checkAction", "cost", "draft", "input", "answers"]);
const JOB_CARD_FORMATS = new Set(["text", "number", "h:mm", "date", "usd", "boolean"]);

function viewObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function viewString(value: unknown, pattern: RegExp, maxLength: number): value is string {
  return typeof value === "string" && [...value].length <= maxLength && pattern.test(value);
}

function jobCards(value: unknown, maxItems: number): boolean {
  return Array.isArray(value) && value.length >= 1 && value.length <= maxItems && value.every((card: unknown) =>
    viewObject(card) && Object.keys(card).length === 3 && viewString(card.label, VIEW_TEXT, 80) &&
    viewString(card.pointer, VIEW_POINTER, 200) && typeof card.format === "string" && JOB_CARD_FORMATS.has(card.format));
}

/** The jobs view published by dash_meta, including the two linked action names. */
export function isJobsView(value: unknown): value is JobsView {
  if (!viewObject(value) || value.type !== "jobs" || !Object.keys(value).every((key) => JOB_VIEW_FIELDS.has(key))) return false;
  if (![value.id, value.action, value.draftAction, value.checkAction].every((id) => viewString(id, VIEW_ID, 41)) ||
      !viewString(value.title, VIEW_TEXT, 80) || !viewString(value.cost, VIEW_POINTER, 200) || !jobCards(value.draft, 12)) return false;
  if (Object.hasOwn(value, "input") && value.input !== "image") return false;
  return !Object.hasOwn(value, "answers") || (viewObject(value.answers) && Object.entries(value.answers).every(([branch, cards]) =>
    JOB_ANSWER_BRANCHES.some((name) => branch === name) && jobCards(cards, 8)));
}

export interface MetaAddon {
  id: string;
  title: string;
  version: string;
  views: (AddonView | JobsView)[];
}

export interface UploadRules {
  argument: string;
  maxBytes: number;
}

/** `task_help({ addon, action })`. */
export interface TaskHelpAction {
  addon: string;
  action: string;
  summary: string;
  args: JsonSchema;
  result: JsonSchema;
  upload?: UploadRules | null;
}

/** `task_help({ addon })`: the actions the dashboard role may call, as Conduit lists them. */
export interface TaskHelpAddon {
  addon: string;
  title: string;
  description: string;
  actions: { name: string; summary: string }[];
}

export type RecordValue = Record<string, unknown> & { id?: unknown };

export interface RecordsAnswer {
  part: "state" | "external";
  notice?: string;
  total: number;
  items: { record: RecordValue; hash: string }[];
  truncated: boolean;
}

/** [kind, id, hash] as the logs keep them. */
export type RecordRef = [string, string, string];

export interface CallLine {
  t: string;
  callId?: string;
  client: string | null;
  session: string | null;
  persona: string | null;
  category: string | null;
  operation: string;
  outcome: string;
  durationMs: number;
  records: RecordRef[];
  effects?: { id: string; matched: number }[];
  proposal?: { outcome: string };
}

export interface LogAnswer<T> {
  items: T[];
  total: number;
  skipped: number;
  truncated: boolean;
}

/** The `get` answer (Conduit src/tools/getTool.ts). */
export interface GetAnswer {
  blocked: boolean;
  items: { id: string; hash: string; part: "state" | "external"; notice?: string; record: RecordValue }[];
  notFound: string[];
  omitted: { id: string; bytes: number }[];
}

/** The `status` answer (Conduit src/mcp.ts). */
export interface StatusAnswer {
  serverVersion: string;
  kinds: { name: string; schemaVersion: number; records: number; bytes: number; state: string }[];
  degraded: boolean;
  degradedReason: string | null;
  connections: number;
  lastTransaction: { time: string; source: string } | null;
  warnings: string[];
  writeTools: number;
}

/** The answer of every write tool (Conduit src/write/types.ts, WriteToolResult). */
export interface WriteResult {
  kind: string;
  id: string;
  hash: string;
  derived: { derivation: string; kind: string; id: string; hash: string }[];
  closed: { effect: string; kind: string; id: string; hash: string }[];
  session: { resolved: boolean; reason?: string };
}

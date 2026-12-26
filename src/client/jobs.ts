/** The state, groups and card data of a declarative jobs view. */
import { displayModel, formatCell, isObject, resolvePointer } from "./addons.js";
import { JOB_ANSWER_BRANCHES, JOB_STATES } from "./types.js";
import type { AddonJob, JobsView, JobState } from "./types.js";

export interface JobList {
  items: AddonJob[];
  truncated: boolean;
  /** How many jobs Conduit has for this list, or null when it does not say. */
  total: number | null;
}

export function isJob(value: unknown): value is AddonJob {
  if (!isObject(value) || !JOB_STATES.some((state) => state === value.state)) return false;
  const { addon, action, requestKey, inputSha256, ref, t, tChanged, tStart, draft, answer, answerOf, answerWithheld, file } = value;
  return typeof addon === "string" && typeof action === "string" && typeof requestKey === "string" &&
    typeof inputSha256 === "string" && (ref === undefined || typeof ref === "string") &&
    Number.isFinite(t) && Number.isFinite(tChanged) && (tStart === undefined || Number.isFinite(tStart)) &&
    isObject(draft) && (answer === null || isObject(answer)) && typeof answerWithheld === "boolean" &&
    (answerOf === undefined || answerOf === "core" || JOB_ANSWER_BRANCHES.some((branch) => branch === answerOf)) &&
    (file === undefined || (isObject(file) && typeof file.output === "string" && typeof file.name === "string" &&
      typeof file.bytes === "number" && Number.isSafeInteger(file.bytes) && file.bytes >= 0));
}

const GROUPS: readonly { title: string; states: readonly JobState[] }[] = [
  { title: "Drafts", states: ["draft"] },
  { title: "In progress", states: ["pending", "submitted"] },
  { title: "Finished", states: ["done"] },
  { title: "Other", states: ["failed", "rejected", "refused", "uncertain", "discarded"] },
];

export function jobGroups(items: readonly AddonJob[], showDiscarded: boolean): { title: string; jobs: AddonJob[] }[] {
  return GROUPS.map(({ title, states }) => ({ title, jobs: items.filter((job) => states.includes(job.state) && (showDiscarded || job.state !== "discarded")) }));
}

export function jobCost(view: JobsView, job: AddonJob) {
  return formatCell(resolvePointer(job.draft, view.cost), "usd");
}

export function jobAnswer(view: JobsView, job: AddonJob, runningAnswer?: AddonJob["answer"]) {
  const branch = runningAnswer === undefined ? job.answerOf : "running";
  const answer = runningAnswer === undefined ? job.answer : runningAnswer;
  if ((runningAnswer === undefined && job.answerWithheld) || branch === undefined || answer === null) return null;
  if (branch === "core") {
    if (answer.reason === "input-unreadable") return "The image could not be read at start; nothing was sent";
    if (answer.reason === "input-changed") return "The image changed since the draft; nothing was sent";
    return null;
  }
  const cards = Object.hasOwn(view.answers ?? {}, branch) ? view.answers?.[branch] : undefined;
  return cards === undefined ? null : displayModel({ type: "cards", cards }, answer);
}

export const UNCERTAIN_JOB = "The start is uncertain. Check the service's activity page before a new draft.";

export const CHANGED_IMAGE = "The image changed since the draft";

function imageType(bytes: Uint8Array): string | null {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, i) => bytes[offset + i] === byte);
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return "image/png";
  if (startsWith([255, 216, 255])) return "image/jpeg";
  if (startsWith([82, 73, 70, 70]) && startsWith([87, 69, 66, 80], 8)) return "image/webp";
  return null;
}

export function jobImage(value: unknown): { kind: "changed" } | { kind: "none" } | { kind: "image"; blob: Blob } {
  const input = value as { matches?: unknown; base64?: unknown } | null;
  if (input?.matches === false) return { kind: "changed" };
  if (input?.matches !== true || typeof input.base64 !== "string") return { kind: "none" };
  let decoded: string;
  try {
    decoded = atob(input.base64);
  } catch {
    return { kind: "none" };
  }
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i);
  const type = imageType(bytes);
  return type === null ? { kind: "none" } : { kind: "image", blob: new Blob([bytes], { type }) };
}

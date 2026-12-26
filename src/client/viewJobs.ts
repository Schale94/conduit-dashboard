/** The dashboard's generic job page. Only the manifest's declarative cards and plain text reach the DOM. */
import { cellNode, displayNodes, displaySkeleton } from "./addonDisplay.js";
import { displayModel, INTERNAL_TEXT, isObject } from "./addons.js";
import { LOCAL_TIMEOUT } from "./api.js";
import type { AppContext } from "./context.js";
import { el } from "./dom.js";
import type { Child } from "./el.js";
import { formatDateTime, plural } from "./format.js";
import { CHANGED_IMAGE, isJob, jobAnswer, jobCost, jobGroups, jobImage, UNCERTAIN_JOB, type JobList } from "./jobs.js";
import type { AddonJob, JobsView, JobState, MetaAddon } from "./types.js";
import { badge, button, card, dl, emptyState, note, setLoading, toggle, type BadgeTone, type SidePanel } from "./ui.js";

const JOB_TONES: Record<JobState, BadgeTone> = {
  draft: "neutral", pending: "info", submitted: "info", done: "ok", failed: "bad",
  rejected: "bad", refused: "warn", uncertain: "warn", discarded: "neutral",
};

function jobTime(ms: number): Child {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return cellNode(undefined);
  const iso = date.toISOString();
  return el("time", { datetime: iso }, formatDateTime(iso));
}

/** Conduit's message when a finished job's file could not be stored; the job can be checked again. */
const FILE_NOT_WRITTEN = "the output file cannot be written";

function taskErrorText(error: { code: string; message: string }): string {
  if (error.code !== "INTERNAL_ERROR") return error.message;
  return error.message === FILE_NOT_WRITTEN ? "The output file could not be written. Check the output folder and free disk space (Conduit's log has the reason), then press Check again soon." : INTERNAL_TEXT;
}

export function jobCard(view: JobsView, job: AddonJob, controls?: Child, runningAnswer?: AddonJob["answer"]): HTMLElement {
  const answer = jobAnswer(view, job, runningAnswer);
  return card({ className: "job-card", children: el("div", { class: "stack" }, [
    el("div", { class: "job-state" }, badge(job.state, JOB_TONES[job.state])),
    displayNodes(displayModel({ type: "cards", cards: view.draft }, job.draft), "Draft"),
    dl([
      { term: "Estimated cost", value: cellNode(jobCost(view, job)) },
      { term: "Drafted", value: jobTime(job.t) },
      ...(job.tStart === undefined ? [] : [{ term: "Started", value: jobTime(job.tStart) }]),
      { term: "Last changed", value: jobTime(job.tChanged) },
      ...(job.ref === undefined ? [] : [{ term: "Service job id", value: job.ref }]),
      ...(job.file === undefined ? [] : [{ term: "Output file", value: job.file.name }, { term: "File size", value: plural(job.file.bytes, "byte") }]),
    ]),
    job.state === "pending" ? note("The start is still running. Refresh in a minute.") : null,
    job.state === "submitted" ? note("Press Check until the job is done. The service may delete the result after a while.") : null,
    job.state === "uncertain" ? note(UNCERTAIN_JOB, "warn") : null,
    typeof answer === "string" ? note(answer, "warn") : answer === null ? null : displayNodes(answer, "Answer"),
    controls,
  ]) });
}

export function jobConfirmation(addonTitle: string, view: JobsView, job: AddonJob, cancel: () => void, confirm: () => void): Parameters<SidePanel["open"]>[0] {
  const cost = jobCost(view, job);
  const cancelButton = button({ label: "Cancel", onClick: cancel });
  return {
    title: `Generate with ${addonTitle}?`,
    body: cost.kind === "value" ? dl([{ term: "Estimated cost", value: cellNode(cost) }]) : note("The cost is unknown."),
    foot: cost.kind === "value" ? [cancelButton, button({ label: "Generate", variant: "primary", onClick: confirm })] : [cancelButton],
  };
}

function jobPreview(ctx: AppContext, addon: string, requestKey: string, onChanged: () => void) {
  let url: string | null = null;
  let disposed = false;
  let requested = false;
  const preview = el("div", { class: "job-preview", "aria-live": "polite" });
  const show = button({ label: "Show image", onClick: () => void load() });

  function revoke(): void {
    if (url !== null) URL.revokeObjectURL(url);
    url = null;
  }

  function noPreview(): void {
    if (disposed || !ctx.current()) return;
    revoke();
    preview.replaceChildren(note("No preview"));
  }

  async function load(): Promise<void> {
    if (disposed || requested) return;
    requested = true;
    setLoading(show, true);
    const response = await ctx.call<unknown>("dash_addon_input", { addon, requestKey }, { localTimeout: true });
    if (disposed || !ctx.current()) return;
    setLoading(show, false);
    if (!response.ok && (response.error.code === LOCAL_TIMEOUT || response.error.code === "UNAVAILABLE")) {
      requested = false;
      noPreview();
      return;
    }
    show.disabled = true;
    const image = jobImage(response.ok ? response.value : null);
    if (image.kind === "image") {
      const img = el("img", { alt: "Draft input", on: { error: noPreview } });
      url = URL.createObjectURL(image.blob);
      img.src = url;
      preview.replaceChildren(img);
    } else if (image.kind === "changed") {
      onChanged();
      preview.replaceChildren(note(CHANGED_IMAGE, "warn"));
    } else noPreview();
  }

  return { show, preview, dispose: () => { disposed = true; revoke(); } };
}

export async function renderJobs(ctx: AppContext, content: HTMLElement, addon: MetaAddon, view: JobsView): Promise<void> {
  const results = el("div", { class: "stack-lg" });
  let list: JobList | null = null;
  let unreadableJobs = 0;
  let listUnavailable = false;
  let revision = 0;
  let showDiscarded = false;
  let confirming: HTMLButtonElement | null = null;
  const changedImages = new Set<string>();
  const busyJobs = new Set<string>();
  const runningAnswers = new Map<string, AddonJob["answer"]>();
  const previews: (() => void)[] = [];
  function disposeCards(): void {
    if (confirming !== null) ctx.panel.close();
    for (const dispose of previews.splice(0)) dispose();
  }
  ctx.onLeave(disposeCards);
  ctx.onReconnect(() => { if (listUnavailable) void reload(); });
  const show = toggle({ id: "show-discarded", label: "Show discarded", onChange: (value) => { showDiscarded = value; draw(); } });
  const refresh = button({ label: "Refresh", icon: "refresh", variant: "secondary", onClick: () => void reload() });
  content.append(el("div", { class: "job-toolbar" }, [show, refresh]), results);

  function canAct(job: AddonJob): boolean {
    return ctx.current() && list?.items.includes(job) === true && !busyJobs.has(job.requestKey);
  }

  function drawJob(job: AddonJob): HTMLElement {
    const buttons: HTMLButtonElement[] = [];
    let previewContent: Child = null;
    async function act(decision: "start" | "discard" | "check", source: HTMLButtonElement): Promise<void> {
      if (!canAct(job) || (decision === "start" && changedImages.has(job.requestKey))) return;
      busyJobs.add(job.requestKey);
      for (const control of buttons) control.disabled = true;
      setLoading(source, true);
      const request = { addon: addon.id, action: decision === "check" ? view.checkAction : view.action,
        requestKey: job.requestKey, args: decision === "check" ? {} : { decision } };
      // Only a user action reaches this call. Reconnection refreshes the list and never repeats the task.
      if (decision === "check") runningAnswers.delete(job.requestKey);
      const response = await ctx.call<{ state: JobState; answer: AddonJob["answer"] }>("task", request, { localTimeout: true });
      busyJobs.delete(job.requestKey);
      if (!ctx.current()) return;
      if (decision === "check" && response.ok && response.value?.state === "submitted") {
        runningAnswers.set(job.requestKey, response.value.answer);
      }
      if (!response.ok && response.error.code !== "UNAVAILABLE") {
        ctx.toasts.show(taskErrorText(response.error), "warn");
      }
      await reload();
    }

    if (job.state === "draft") {
      const generate = button({ label: "Generate", variant: "primary", onClick: () => {
        if (!canAct(job) || changedImages.has(job.requestKey)) return;
        ctx.panel.open(jobConfirmation(addon.title, view, job, () => ctx.panel.close(), () => {
          if (confirming !== generate) return;
          ctx.panel.close();
          void act("start", generate);
        }), generate, () => { confirming = null; });
        confirming = generate;
      } });
      const discard = button({ label: "Discard", onClick: () => void act("discard", discard) });
      const markChanged = () => {
        changedImages.add(job.requestKey);
        if (confirming === generate) ctx.panel.close();
        generate.hidden = true;
      };
      if (changedImages.has(job.requestKey)) previewContent = note(CHANGED_IMAGE, "warn");
      else {
        if (view.input === "image") {
          const preview = jobPreview(ctx, addon.id, job.requestKey, markChanged);
          previews.push(preview.dispose);
          buttons.push(preview.show);
          previewContent = preview.preview;
        }
        buttons.push(generate);
      }
      buttons.push(discard);
    } else if (job.state === "submitted") {
      const check = button({ label: "Check", onClick: () => void act("check", check) });
      buttons.push(check);
    }
    if (busyJobs.has(job.requestKey)) for (const control of buttons) control.disabled = true;
    return jobCard(view, job, [buttons.length > 0 ? el("div", { class: "form-actions" }, buttons) : null, previewContent],
      job.state === "submitted" ? runningAnswers.get(job.requestKey) : undefined);
  }

  function draw(): void {
    if (list === null) return;
    const groups = jobGroups(list.items, showDiscarded).filter((group) => group.jobs.length > 0);
    disposeCards();
    results.replaceChildren();
    const received = list.items.length + unreadableJobs;
    if (list.total !== null && list.total > received) results.append(note(`Showing the newest ${received} of ${list.total} jobs. Older jobs, also paid ones, are not listed.`));
    else if (list.truncated) results.append(note("The list was shortened. Some jobs are missing."));
    if (groups.length === 0 && unreadableJobs === 0) results.append(card({ children: emptyState({ icon: "inbox", title: "No jobs to show" }) }));
    for (const { title, jobs } of groups) {
      results.append(el("section", { class: "stack" }, [el("h2", { class: "job-group-title" }, title), jobs.map(drawJob)]));
    }
    for (let i = 0; i < unreadableJobs; i++) {
      results.append(card({ className: "job-card", children: emptyState({ icon: "alert", title: "This job could not be read" }) }));
    }
  }

  async function reload(): Promise<void> {
    const loading = ++revision;
    list = null;
    listUnavailable = false;
    refresh.disabled = true;
    disposeCards();
    results.replaceChildren(displaySkeleton("cards"));
    results.setAttribute("aria-busy", "true");
    const response = await ctx.call<unknown>("dash_addon_jobs", { addon: addon.id }, { localTimeout: true });
    if (!ctx.current() || loading !== revision) return;
    refresh.disabled = false;
    results.removeAttribute("aria-busy");
    if (response.ok && isObject(response.value) && Array.isArray(response.value.items) && typeof response.value.truncated === "boolean") {
      const items = response.value.items.filter(isJob);
      unreadableJobs = response.value.items.length - items.length;
      const total = response.value.total;
      list = { items, truncated: response.value.truncated, total: typeof total === "number" && Number.isInteger(total) ? total : null };
      draw();
      return;
    }
    listUnavailable = !response.ok && response.error.code === "UNAVAILABLE";
    results.replaceChildren(card({ children: emptyState({ icon: "alert", title: response.ok ? "Jobs could not be read" : "Jobs could not be loaded",
      action: button({ label: "Try again", variant: "secondary", onClick: () => void reload() }) }) }));
  }

  await reload();
}

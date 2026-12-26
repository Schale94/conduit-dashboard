/**
 * Report and upload views. Opening a route reads `task_help` and fills the controls. Run and Import send `task` and keep control
 * values in the hash. The answer is drawn as cards, a table or a list (`addonDisplay.ts`).
 * The "About" panel of an addon (`openAddonHelp`) shows `task_help({ addon })`: what Conduit lists for the dashboard role, as text.
 */
import { TIMEOUT_MESSAGE } from "./api.js";
import { displayNodes, displaySkeleton } from "./addonDisplay.js";
import { buildArgs, findView, helpAddon, prepareView, runView, taskError, type CallFn, type ControlSpec, type TaskErrorModel } from "./addons.js";
import type { AppContext } from "./context.js";
import { el } from "./dom.js";
import { formatTime } from "./format.js";
import { addonHash, type Route } from "./hash.js";
import type { AddonView, MetaAddon, UploadRules } from "./types.js";
import { button, card, emptyState, input, link, note, select, setLoading } from "./ui.js";
import { renderJobs } from "./viewJobs.js";

const NOT_AVAILABLE = {
  icon: "plug",
  title: "This view is not available",
  text: "The addon may be disabled, or Conduit was restarted with other addons. Reload the page to see the addons Conduit has now.",
};

const controlId = (name: string): string => `addon-c-${name}`;
const IMPORT_TIMEOUT = "No answer within 10 s; the import may have run. Check before you import again.";

export async function renderAddon(ctx: AppContext, content: HTMLElement, route: Extract<Route, { view: "addon" }>): Promise<void> {
  const found = findView(ctx.meta, route.addon, route.viewId);
  if (found === null) {
    // An id or view not in the addon set: a not-found state, never a call.
    ctx.header("Addons", "View not found");
    content.appendChild(card({ children: emptyState({ icon: "inbox", title: "This view does not exist", text: "Conduit lists no addon view with this address. The addon may be disabled.", action: link("Go to Home", "#/home", "btn btn-secondary") }) }));
    return;
  }
  ctx.header(found.addon.title, found.view.title);
  if (found.view.type === "jobs") {
    await renderJobs(ctx, content, found.addon, found.view);
    return;
  }
  const formCard = card({ className: "card-addon-form", children: el("div", { class: "stack", "aria-hidden": "true" }, [el("span", { class: "skeleton w-30" }), el("span", { class: "skeleton w-50" })]) });
  const result = el("div", { class: "stack-lg addon-result" });
  content.appendChild(formCard);
  content.appendChild(result);

  // Opening sends only task_help; the hash values only fill the controls (prepareView, tested in d3.test.ts).
  const p = await prepareView(ctx.meta, route, viewCall(ctx));
  if (!ctx.current()) return;
  switch (p.kind) {
    case "not-found":
      return;
    case "error":
      formCard.replaceChildren(...viewError(ctx, p.error));
      return;
    case "mismatch":
      formCard.replaceChildren(emptyState({ icon: "alert", title: "This view cannot be drawn", text: p.message }));
      return;
    case "ready":
      drawForm(ctx, p.addon, p.view, p.controls, p.values, formCard, result, p.upload);
  }
}

/** The view's API call: no answer within the client timeout is the page's own TIMEOUT, not a lost connection. */
function viewCall(ctx: AppContext): CallFn {
  return (tool, args) => ctx.call<unknown>(tool, args, { localTimeout: true });
}

/** The view-level state of a failed `task_help`: the form is not drawn. */
function viewError(ctx: AppContext, m: TaskErrorModel): HTMLElement[] {
  const again = button({ label: "Try again", icon: "refresh", size: "sm", variant: "secondary", onClick: () => ctx.go(window.location.hash) });
  switch (m.kind) {
    case "not-available":
      return [emptyState(NOT_AVAILABLE)];
    case "unavailable":
      return [emptyState({ icon: "plug", title: "This view is not available now", text: "The dashboard has no connection to Conduit. Try again once the banner is gone.", action: again })];
    case "timeout":
      return [emptyState({ icon: "clock", title: "The view could not be prepared", text: `${TIMEOUT_MESSAGE}.`, action: again })];
    case "form":
      return [emptyState({ icon: "alert", title: "The view could not be prepared", text: m.form ?? "Conduit refused the request.", action: again })];
    case "state":
      return [emptyState({ icon: "alert", title: m.title, text: m.text, action: again })];
  }
}

function drawForm(ctx: AppContext, addon: MetaAddon, view: AddonView, controls: ControlSpec[], start: ReadonlyMap<string, string>, formCard: HTMLElement, result: HTMLElement, upload: UploadRules | null): void {
  const { title, display } = view;
  const fields = new Map<string, { control: HTMLInputElement | HTMLSelectElement; shell: HTMLElement }>();
  const fieldNodes = controls.map((c) => {
    const shell = controlField(c, start.get(c.name) ?? "");
    const control = shell.querySelector<HTMLInputElement | HTMLSelectElement>(`#${controlId(c.name)}`);
    if (control !== null) fields.set(c.name, { control, shell });
    return shell;
  });
  const file = view.type === "upload" ? uploadField("addon-file", view.accept) : null;
  const formNote = el("div", { class: "stack" });
  const status = el("span", { class: "sr-only", role: "status" });
  const run = button({ label: file === null ? "Run" : "Import", icon: "refresh", variant: "primary", type: "submit", disabled: file !== null });
  const form = el("form", { class: "stack", "aria-label": title, novalidate: true }, [
    controls.length > 0 ? el("div", { class: "form-fields addon-fields" }, fieldNodes) : file === null ? el("p", { class: "muted" }, "This view has no controls.") : null,
    file?.shell,
    formNote,
    el("div", { class: "form-actions" }, [run, file === null ? el("span", { class: "muted small" }, "Reads only. Nothing is sent until you press Run.") : null, status]),
  ]);
  formCard.replaceChildren(form);
  const empty = card({ children: emptyState({ icon: "layers", title: "No result yet", text: file !== null ? "Choose a file and press Import." : controls.length > 0 ? "Choose the values and press Run." : "Press Run to load this view." }) });
  result.replaceChildren(empty);

  let running = false;
  let last: HTMLElement[] = [];

  function setFieldError(name: string, message: string | null): void {
    const f = name === upload?.argument ? file : fields.get(name);
    if (f === undefined || f === null) return;
    f.shell.querySelector(".field-error")?.remove();
    const hint = f.shell.querySelector<HTMLElement>(".field-hint");
    if (message === null) {
      f.control.removeAttribute("aria-invalid");
      if (hint !== null) {
        hint.hidden = false;
        f.control.setAttribute("aria-describedby", hint.id);
      } else f.control.removeAttribute("aria-describedby");
      return;
    }
    if (hint !== null) hint.hidden = true;
    const err = el("div", { class: "field-error", id: `${f.control.id}-error` }, message);
    f.shell.appendChild(err);
    f.control.setAttribute("aria-invalid", "true");
    f.control.setAttribute("aria-describedby", err.id);
  }

  function clearErrors(): void {
    for (const name of fields.keys()) setFieldError(name, null);
    if (upload !== null) setFieldError(upload.argument, null);
    formNote.replaceChildren();
  }

  function showErrors(byName: ReadonlyMap<string, string>, formText: string | null): void {
    for (const [name, message] of byName) setFieldError(name, message);
    if (formText !== null) formNote.replaceChildren(note(formText, "warn"));
    const firstBad = controls.find((c) => byName.has(c.name));
    if (firstBad !== undefined) fields.get(firstBad.name)?.control.focus();
    else if (upload !== null && byName.has(upload.argument)) file?.control.focus();
  }

  /** The message for a text the browser cannot read as a date or number. */
  const unreadable = (control: { type: string }): string => (control.type === "date" ? "Enter a complete date." : "Enter a number.");

  function readControls(): Map<string, string> {
    return new Map([...fields].map(([name, f]) => [name, f.control.value]));
  }

  function refreshImport(): void {
    if (file === null || running) return;
    run.disabled = !file.control.files?.length || [...fields.values()].some(({ control }) => control.validity.badInput) || !buildArgs(controls, readControls()).ok;
  }

  if (file !== null && upload !== null) {
    file.control.addEventListener("change", () => {
      setFieldError(upload.argument, null);
      refreshImport();
    });
    for (const [name, f] of fields) {
      f.control.addEventListener("input", () => {
        const checked = buildArgs(controls, readControls());
        const message = f.control.validity.badInput ? unreadable(f.control) : checked.ok ? null : checked.errors.get(name) ?? null;
        setFieldError(name, message);
        refreshImport();
      });
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void runOnce();
  });

  async function runOnce(): Promise<void> {
    if (running) return;
    const chosen = file?.control.files?.[0];
    if (file !== null && (chosen === undefined || run.disabled)) return;
    clearErrors();
    const values = readControls();
    // An unreadable date or number reads as "" with `badInput` set: an error to show, never an empty optional value.
    const bad = new Map<string, string>();
    for (const [name, f] of fields) if (f.control instanceof HTMLInputElement && f.control.validity.badInput) bad.set(name, unreadable(f.control));
    if (bad.size > 0) {
      showErrors(bad, null);
      status.textContent = "Some values need attention.";
      return;
    }
    const call: CallFn = (tool, args) => {
      if (!ctx.current()) return Promise.resolve({ ok: false, error: { code: "UNAVAILABLE", message: "The view is closed" } });
      // Reached only when every value passed: show the loading state for the one task call.
      setLoading(run, true);
      status.textContent = file === null ? "Running…" : "Sending…";
      result.replaceChildren(displaySkeleton(display.type));
      return viewCall(ctx)(tool, args);
    };
    running = true;
    if (file !== null) file.control.disabled = true;
    const out = await runView(addon.id, view, controls, values, call, upload !== null && chosen !== undefined ? { rules: upload, file: chosen } : undefined);
    running = false;
    if (!ctx.current()) return;
    setLoading(run, false);
    if (file !== null) file.control.disabled = false;
    refreshImport();
    if (out.kind === "invalid") {
      showErrors(out.errors, null);
      status.textContent = "Some values need attention.";
      return;
    }
    if (out.kind === "invalid-file") {
      if (upload !== null) showErrors(new Map([[upload.argument, out.message]]), null);
      status.textContent = out.message;
      return;
    }
    // Run writes the values it sent to the hash, without a new history entry; opening a route never sends task on its own.
    ctx.replace(addonHash(addon.id, view.id, out.hashValues));
    if (out.kind === "result") {
      if (file !== null) {
        file.control.value = "";
        if (document.activeElement === run) file.control.focus();
        refreshImport();
      }
      last = [resultHead(), displayNodes(out.model, title)];
      result.replaceChildren(...last);
      status.textContent = "Result loaded.";
      return;
    }
    const m = out.error;
    switch (m.kind) {
      case "form":
        showErrors(m.fields, m.form);
        result.replaceChildren(...restore());
        status.textContent = "Conduit refused some values.";
        return;
      case "not-available":
        result.replaceChildren(card({ children: emptyState(NOT_AVAILABLE) }));
        break;
      case "timeout":
        result.replaceChildren(note(file === null ? `${TIMEOUT_MESSAGE}.` : IMPORT_TIMEOUT, "warn"), ...last);
        break;
      case "unavailable":
        if (file === null) result.replaceChildren(card({ children: emptyState({ icon: "plug", title: "Not run", text: "The dashboard has no connection to Conduit. Press Run again once the banner is gone." }) }));
        else result.replaceChildren(note("The dashboard lost its connection. Check before you import again.", "warn"), ...last);
        break;
      case "state":
        result.replaceChildren(card({ children: emptyState({ icon: "alert", title: m.title, text: m.text }) }));
        break;
    }
    status.textContent = m.kind === "state" ? m.title : "The action did not give a result.";
  }

  function restore(): HTMLElement[] {
    if (file !== null && last.length === 0) return [empty];
    return last.length > 0 ? last : [card({ children: emptyState({ icon: "layers", title: "No result yet", text: "Correct the values and press Run." }) })];
  }
}

export function uploadField(id: string, accept: readonly string[], options: { error?: string; disabled?: boolean } = {}): { shell: HTMLElement; control: HTMLInputElement } {
  const shell = input({ id, label: "File", type: "file", className: "addon-file", ...options });
  const control = shell.querySelector("input")!;
  control.accept = accept.join(",");
  return { shell, control };
}

function resultHead(): HTMLElement {
  return el("p", { class: "muted small addon-ran" }, `Result of ${formatTime(new Date().toISOString())}`);
}

/** One control: date, select (exactly the options; an optional one gets an empty first option), number or text. */
function controlField(c: ControlSpec, value: string): HTMLElement {
  const id = controlId(c.name);
  let shell: HTMLDivElement;
  switch (c.kind) {
    case "select":
      shell = select({ id, label: c.label, required: c.required, value, options: [...(c.required ? [] : [{ value: "", label: "—" }]), ...c.options.map((o) => ({ value: o, label: o }))] });
      break;
    case "date":
      shell = input({ id, label: c.label, required: c.required, type: "date", hint: c.required ? undefined : "Optional." });
      break;
    case "number":
      shell = input({ id, label: c.label, required: c.required, type: "number", step: c.integer ? "1" : "any", hint: numberHint(c) });
      break;
    case "text":
      shell = input({ id, label: c.label, required: c.required, hint: `At most ${c.maxLength} characters.` });
      break;
  }
  const control = shell.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
  if (control instanceof HTMLInputElement) {
    // Values are set as properties, never through markup.
    control.value = value;
    if (c.kind === "number") {
      if (Number.isFinite(c.min)) control.min = String(c.min);
      if (Number.isFinite(c.max)) control.max = String(c.max);
    }
    if (c.kind === "text") {
      control.maxLength = c.maxLength;
      control.autocomplete = "off";
      control.spellcheck = false;
    }
  } else if (control instanceof HTMLSelectElement) control.value = value;
  return shell;
}

function numberHint(c: Extract<ControlSpec, { kind: "number" }>): string | undefined {
  const lo = Number.isFinite(c.min);
  const hi = Number.isFinite(c.max);
  const kind = c.integer ? "A whole number" : "A number";
  if (lo && hi) return `${kind} from ${c.min} to ${c.max}.`;
  if (lo) return `${kind} of at least ${c.min}.`;
  if (hi) return `${kind} of at most ${c.max}.`;
  return c.required ? undefined : "Optional.";
}

// ---------- About ----------

/** The side panel of an addon: `task_help({ addon })` as Conduit answers it for the dashboard role (no filter, nothing added). */
export async function openAddonHelp(ctx: Pick<AppContext, "call" | "panel">, addon: MetaAddon, opener: HTMLElement): Promise<void> {
  let active = true;
  const onClose = (): void => {
    active = false;
  };
  const sub = `Addon ${addon.id}, version ${addon.version}`;
  ctx.panel.open({ title: addon.title, sub, body: el("div", { class: "stack", "aria-hidden": "true" }, [el("span", { class: "skeleton w-90" }), el("span", { class: "skeleton w-70" }), el("span", { class: "skeleton w-50" })]) }, opener, onClose);
  const r = await ctx.call<unknown>("task_help", { addon: addon.id }, { localTimeout: true });
  if (!active) return;
  let body: HTMLElement;
  const h = r.ok ? helpAddon(r.value) : null;
  if (h !== null) {
    body = el("div", { class: "stack" }, [
      el("p", { class: "addon-about" }, h.description),
      el("h3", { class: "panel-h" }, "Actions on the dashboard"),
      h.actions.length > 0
        ? el("ul", { class: "addon-actions" }, h.actions.map((a) => el("li", {}, [el("span", { class: "mono" }, a.name), el("span", { class: "muted" }, a.summary)])))
        : el("p", { class: "muted" }, "Conduit lists no action for the dashboard."),
    ]);
  } else if (!r.ok) {
    const m = taskError(r.error, new Set());
    const text =
      m.kind === "not-available"
        ? NOT_AVAILABLE.text
        : m.kind === "unavailable"
          ? "The dashboard has no connection to Conduit."
          : m.kind === "timeout"
            ? `${TIMEOUT_MESSAGE}.`
            : m.kind === "state"
              ? m.text
              : (m.form ?? "Conduit refused the request.");
    body = emptyState({ icon: "alert", title: m.kind === "not-available" ? NOT_AVAILABLE.title : "The description could not be read", text });
  } else body = emptyState({ icon: "alert", title: "The description could not be read", text: "Conduit gave an answer the dashboard cannot read." });
  ctx.panel.open({ title: addon.title, sub, body }, opener, onClose);
  // `open` ran the previous close callback (this one) before it took the new one: the panel is still this addon's.
  active = true;
}

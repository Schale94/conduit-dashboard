/**
 * Write forms: one form per write tool, generated from `dash_meta.kinds[].write.inputSchemas`. Edit and close
 * forms load the record and send its hash as `expectedHash`. Errors map to fields; after a successful write the form shows the
 * result and every record in `derived` and `closed` with links. No form for `propose`, rules, personas or permissions.
 */
import type { AppContext } from "./context.js";
import { el, icon } from "./dom.js";
import type { Child } from "./el.js";
import { formatValue } from "./format.js";
import { buildArgs, formFor, hasLineBreak, initialState, mapWriteError, RequestKeys, resultRecords, type FieldState, type FormField, type FormSpec, type FormState } from "./forms.js";
import { formatHash, recordsHash, type Route } from "./hash.js";
import { columnsOf } from "./records.js";
import { fieldsOf } from "./schema.js";
import type { GetAnswer, RecordsAnswer, RecordValue, WriteResult } from "./types.js";
import { badge, button, card, emptyState, link, note, setLoading, toggle } from "./ui.js";

type FormRoute = Extract<Route, { view: "form" }>;
type Loaded = { id: string; hash: string; record: RecordValue };
type Ctl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;

const LINK_OPTIONS = 200;
const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

const VERB_TITLE = { add: "New", edit: "Edit", close: "Close" } as const;

export async function renderForm(ctx: AppContext, content: HTMLElement, route: FormRoute): Promise<void> {
  const spec = formFor(ctx.meta, route.tool);
  if (spec === null) {
    ctx.header("Forms", "No form for this tool");
    content.appendChild(
      card({ children: emptyState({ icon: "form", title: `There is no form for ${route.tool}`, text: "Forms exist only for the add, edit and close tools that Conduit lists for the dashboard.", action: link("Go to Home", "#/home", "btn btn-secondary") }) }),
    );
    return;
  }
  const kind = spec.kind;
  const noun = kind.write?.noun ?? kind.name;
  const back = link([icon("arrowLeft", "ico-sm"), kind.name], recordsHash(kind.name, route.id), "btn btn-ghost btn-sm");
  ctx.header(`${kind.name} · ${route.tool}`, spec.verb === "add" ? `${VERB_TITLE.add} ${noun}` : `${VERB_TITLE[spec.verb]} ${noun} ${route.id ?? ""}`.trim(), back);

  if (spec.needsRecord && route.id === null) {
    content.appendChild(card({ children: emptyState({ icon: "inbox", title: "Open a record first", text: `Edit and close work on one record: open it in ${kind.name} and use its buttons.`, action: link(`Open ${kind.name}`, recordsHash(kind.name), "btn btn-secondary") }) }));
    return;
  }

  const slot = el("div", { class: "form-page" }, card({ children: el("div", { class: "stack" }, [el("span", { class: "skeleton w-50" }), el("span", { class: "skeleton w-90" }), el("span", { class: "skeleton w-70" })]) }));
  content.appendChild(slot);

  let loaded: Loaded | undefined;
  if (spec.needsRecord && route.id !== null) {
    const got = await ctx.call<GetAnswer>("get", { kind: kind.name, ids: [route.id] });
    if (!ctx.current()) return;
    const item = got.ok ? got.value.items[0] : undefined;
    if (item === undefined) {
      slot.replaceChildren(card({ children: emptyState({ icon: "inbox", title: got.ok ? `No record ${route.id} in ${kind.name}` : "The record could not be read", text: got.ok ? "It may have been removed." : `${got.error.code}: ${got.error.message}` }) }));
      return;
    }
    loaded = { id: item.id, hash: item.hash, record: item.record };
  }

  // Options of the link pickers (dash_records of each target kind).
  const linkOptions = new Map<string, { id: string; label: string }[]>();
  const targets = [...new Set(spec.fields.filter((f) => f.control === "link" && f.link !== null).map((f) => f.link as string))];
  const answers = await Promise.all(targets.map((t) => ctx.call<RecordsAnswer>("dash_records", { kind: t, order: [{ field: "id", dir: "asc" }], limit: LINK_OPTIONS })));
  if (!ctx.current()) return;
  targets.forEach((t, i) => {
    const a = answers[i];
    if (a !== undefined && a.ok) linkOptions.set(t, a.value.items.map((it) => ({ id: String(it.record.id), label: recordLabel(ctx, t, it.record) })));
  });

  const keys = new RequestKeys(randomBytes);
  drawForm(ctx, slot, spec, route, loaded, linkOptions, keys);
}

/** A short label for a record in a picker: the first string field that is not an envelope field. */
function recordLabel(ctx: AppContext, kind: string, r: RecordValue): string {
  const k = ctx.meta.kinds.find((x) => x.name === kind);
  const f = k === undefined ? undefined : fieldsOf(k.schema).find((x) => (x.type === "string" || x.type === "enum") && !["id", "kind", "schemaVersion"].includes(x.name) && typeof r[x.name] === "string");
  const text = f === undefined ? "" : String(r[f.name]);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

interface FieldView {
  field: FormField;
  node: HTMLElement;
  setError(message: string | null): void;
  /** The message for a text the browser cannot read as a date or number (its `value` is then ""), or null. */
  badInput(): string | null;
  focus(): void;
}

let formSeq = 0;

function drawForm(ctx: AppContext, slot: HTMLElement, spec: FormSpec, route: FormRoute, loaded: Loaded | undefined, linkOptions: Map<string, { id: string; label: string }[]>, keys: RequestKeys): void {
  const kind = spec.kind;
  const n = ++formSeq;
  const state: FormState = initialState(spec, loaded?.record);
  const life = kind.write?.lifecycle ?? null;
  const closedNow = loaded !== undefined && life !== null && loaded.record[life.field] === life.closed;

  const formErrors = el("div", { class: "form-errors", role: "alert" });
  const views = spec.fields.map((f) => fieldView(f, state[f.key] as FieldState, spec, loaded, linkOptions, n));
  const submit = button({ label: spec.verb === "add" ? `Add ${kind.write?.noun ?? "record"}` : spec.verb === "edit" ? "Save changes" : life !== null ? `Close as ${life.closed}` : "Close", variant: "primary", type: "submit", disabled: closedNow });
  const cancel = link("Cancel", recordsHash(kind.name, loaded?.id ?? null), "btn btn-ghost");

  const intro: Child[] = [];
  if (closedNow) intro.push(note(`This record is ${life?.closed}; closed records cannot be changed.`, "warn"));
  if (spec.verb === "close" && loaded !== undefined) intro.push(recordSummary(ctx, spec, loaded));
  if (spec.verb === "edit") intro.push(el("p", { class: "muted small" }, "Only the fields you change are sent. Remove clears an optional field."));

  const form = el("form", { class: "form", id: `form-${n}`, "aria-label": `${spec.tool} form`, novalidate: true }, [
    ...intro,
    formErrors,
    views.length > 0 ? el("div", { class: "form-fields" }, views.map((v) => v.node)) : el("p", { class: "muted" }, "This tool takes no further input."),
    el("div", { class: "form-actions" }, [
      submit,
      cancel,
      el("span", { class: "form-key muted small", title: "The request key makes a retry of the same data safe" }, [icon("key", "ico-xs"), el("span", { class: "key-text" }, "A new request key is made when the data changes")]),
    ]),
  ]);

  const keyText = form.querySelector(".key-text") as HTMLElement;

  function clearErrors(): void {
    formErrors.replaceChildren();
    for (const v of views) v.setError(null);
  }

  function showErrors(fields: Record<string, string>, messages: string[], reload = false): void {
    const list: Child[] = messages.map((m) => el("li", {}, m));
    for (const [key, msg] of Object.entries(fields)) views.find((v) => v.field.key === key)?.setError(msg);
    if (list.length > 0 || reload) {
      formErrors.replaceChildren(
        el("div", { class: "note note-warn" }, [
          icon("alert", "ico-sm"),
          el("div", { class: "stack-sm" }, [
            list.length > 0 ? el("ul", { class: "plain" }, list) : null,
            reload ? button({ label: "Reload the record", icon: "refresh", size: "sm", variant: "secondary", onClick: () => ctx.go(formatHash(route)) }) : null,
          ]),
        ]),
      );
    }
    const firstInvalid = views.find((v) => fields[v.field.key] !== undefined);
    if (firstInvalid !== undefined) firstInvalid.focus();
    else formErrors.querySelector<HTMLElement>("button")?.focus();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.getAttribute("aria-disabled") === "true" || submit.disabled) return;
    clearErrors();
    // An unreadable text reads as "": an error to show, never an empty value.
    const bad: Record<string, string> = {};
    for (const v of views) {
      const message = v.badInput();
      if (message !== null) bad[v.field.key] = message;
    }
    if (Object.keys(bad).length > 0) {
      showErrors(bad, []);
      return;
    }
    const built = buildArgs(spec, state, loaded);
    if (!built.ok) {
      showErrors(built.fields, built.form);
      return;
    }
    const requestKey = keys.keyFor(built.args);
    keyText.textContent = `Request key ${requestKey}`;
    setLoading(submit, true);
    const r = await ctx.call<WriteResult>(spec.tool, { ...built.args, requestKey });
    setLoading(submit, false);
    if (!ctx.current()) return;
    if (!r.ok) {
      if (r.error.code === "UNAVAILABLE") {
        showErrors({}, [`${r.error.message}. The request key is kept, so submitting the same data again is safe.`]);
        return;
      }
      const mapped = mapWriteError(spec, r.error);
      if (mapped.newKey) {
        keys.replace();
        keyText.textContent = "A new request key is made on the next submit";
      }
      showErrors(mapped.fields, mapped.form, mapped.reload);
      return;
    }
    keys.replace();
    slot.replaceChildren(resultView(ctx, spec, r.value, route));
    // Record counts in the sidebar follow the write.
    void ctx.refreshMeta();
    ctx.toasts.show(`${spec.verb === "add" ? "Added" : spec.verb === "edit" ? "Saved" : "Closed"} ${r.value.kind}/${r.value.id}`, "ok");
  });

  slot.replaceChildren(card({ className: "card-form", title: spec.verb === "add" ? `New ${kind.write?.noun ?? "record"}` : `${spec.verb === "edit" ? "Edit" : "Close"} ${loaded?.id ?? ""}`, sub: `${kind.name} · ${spec.tool}`, children: form }));
  views[0]?.focus();
}

function recordSummary(ctx: AppContext, spec: FormSpec, loaded: Loaded): HTMLElement {
  const fields = new Map(fieldsOf(spec.kind.schema).map((f) => [f.name, f]));
  // The kind's default template (a visible plugin's), otherwise the default columns.
  const template = ctx.preset(spec.kind.name, null);
  const cols = columnsOf(spec.kind, template !== null && template !== "unresolved" ? template.columns : undefined).filter((c) => c !== "id");
  return el("dl", { class: "dl summary" }, cols.map((c) => [el("dt", {}, c), el("dd", {}, formatValue(loaded.record[c], fields.get(c)?.format) || "—")]));
}

function hintOf(f: FormField): string | null {
  const parts: string[] = [];
  const i = f.info;
  if (f.link !== null) parts.push(`Link to ${f.link}`);
  if (f.control === "list") parts.push(`One item per row${i.maxItems !== undefined ? `, up to ${i.maxItems}` : ""}`);
  if (i.type === "integer") parts.push(`Whole number${i.minimum !== undefined ? `, at least ${i.minimum}` : ""}`);
  if (i.type === "number") parts.push(`Number${i.minimum !== undefined ? `, at least ${i.minimum}` : ""}`);
  const maxLen = f.control === "list" ? i.items?.maxLength : i.maxLength;
  if (maxLen !== undefined) parts.push(`Up to ${maxLen} characters`);
  if (f.info.nullable) parts.push("None sends an empty value");
  return parts.length > 0 ? parts.join(" · ") : null;
}

function fieldView(f: FormField, st: FieldState, spec: FormSpec, loaded: Loaded | undefined, linkOptions: Map<string, { id: string; label: string }[]>, n: number): FieldView {
  const id = `f${n}-${f.group}-${f.name}`;
  const errorEl = el("div", { class: "field-error", id: `${id}-error`, hidden: true });
  const hint = hintOf(f);
  const hintEl = hint !== null ? el("div", { class: "field-hint", id: `${id}-hint` }, hint) : null;
  const describedBy = (err: boolean): string | undefined => [err ? `${id}-error` : null, hint !== null ? `${id}-hint` : null].filter((x) => x !== null).join(" ") || undefined;
  const controls: Ctl[] = [];
  let getControls = (): Ctl[] => controls;
  let controlNode: HTMLElement;

  const common = (c: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): void => {
    const d = describedBy(false);
    if (d !== undefined) c.setAttribute("aria-describedby", d);
    if (f.required) c.setAttribute("aria-required", "true");
    controls.push(c);
  };

  // The value decides too: a one-line input would drop the line breaks of a loaded text.
  const control = f.control === "text" && hasLineBreak(st.text) ? "textarea" : f.control;
  switch (control) {
    case "text":
    case "textarea":
    case "number":
    case "date": {
      const c =
        control === "textarea"
          ? el("textarea", { class: "input", id, rows: 4, maxlength: f.info.maxLength }, st.text)
          : el("input", {
              class: "input",
              id,
              type: control === "number" ? "number" : control === "date" ? "date" : "text",
              value: st.text,
              maxlength: control === "text" ? f.info.maxLength : undefined,
              step: control === "number" ? (f.info.type === "integer" ? "1" : "any") : undefined,
              min: control === "number" ? f.info.minimum : undefined,
              inputmode: control === "number" ? (f.info.type === "integer" ? "numeric" : "decimal") : undefined,
              autocomplete: "off",
            });
      c.addEventListener("input", () => {
        st.text = c.value;
      });
      common(c);
      controlNode = c;
      break;
    }
    case "select":
    case "boolean":
    case "link": {
      const values: { value: string; label: string }[] =
        f.control === "boolean"
          ? [{ value: "true", label: "true" }, { value: "false", label: "false" }]
          : f.control === "select"
            ? f.info.enumValues.map((v) => ({ value: String(v), label: String(v) }))
            : (linkOptions.get(f.link as string) ?? []).map((o) => ({ value: o.id, label: o.label === "" ? o.id : `${o.id} · ${o.label}` }));
      if (st.text !== "" && !values.some((v) => v.value === st.text)) values.unshift({ value: st.text, label: st.text });
      const empty = f.required ? "Choose…" : spec.verb === "edit" ? "Not set" : "Not set";
      const c = el("select", { class: "select", id }, [el("option", { value: "" }, empty), ...values.map((v) => el("option", { value: v.value, selected: v.value === st.text }, v.label))]);
      c.addEventListener("change", () => {
        st.text = c.value;
      });
      common(c);
      controlNode = el("span", { class: "select-wrap" }, [c, icon("chevronDown", "ico-sm")]);
      if (f.control === "link" && !linkOptions.has(f.link as string)) controlNode = el("div", { class: "stack-sm" }, [controlNode, el("span", { class: "muted small" }, `The ${f.link} records could not be loaded.`)]);
      break;
    }
    case "list": {
      const le = listEditor(f, st, id, describedBy(false), () => st.none || st.remove);
      controlNode = le.node;
      getControls = le.controls;
      break;
    }
    default:
      controlNode = el("p", { class: "muted small" }, "This field cannot be entered in a form.");
  }

  // The "none" toggle (nullable) and the "remove" toggle (edit, optional and set).
  const toggles: HTMLElement[] = [];
  const setDisabled = (): void => {
    const off = st.none || st.remove;
    for (const c of getControls()) c.disabled = off;
    controlNode.classList.toggle("is-off", off);
  };
  if (f.info.nullable && f.control !== "unsupported") {
    toggles.push(toggle({ id: `${id}-none`, label: "None", checked: st.none, onChange: (on) => {
      st.none = on;
      setDisabled();
    } }));
  }
  const isSet = loaded !== undefined && loaded.record[f.name] !== undefined;
  if (spec.verb === "edit" && f.removable && isSet) {
    toggles.push(toggle({ id: `${id}-remove`, label: "Remove", checked: st.remove, onChange: (on) => {
      st.remove = on;
      setDisabled();
    } }));
  }
  setDisabled();

  const labelFor = f.control === "list" ? `${id}-0` : id;
  const node = el("div", { class: `field form-field${control === "textarea" || control === "list" ? " field-wide" : ""}` }, [
    el("div", { class: "field-head" }, [
      el(f.control === "list" ? "span" : "label", { class: "field-label", for: f.control === "list" ? undefined : labelFor, id: `${id}-label` }, [f.name, f.required ? el("span", { class: "req" }, "required") : null]),
      toggles.length > 0 ? el("div", { class: "field-toggles" }, toggles) : null,
    ]),
    controlNode,
    hintEl,
    errorEl,
  ]);
  if (f.control === "list") {
    node.setAttribute("role", "group");
    node.setAttribute("aria-labelledby", `${id}-label`);
  }

  return {
    field: f,
    node,
    setError(message) {
      errorEl.textContent = message ?? "";
      errorEl.hidden = message === null;
      for (const c of getControls()) {
        if (c instanceof HTMLButtonElement) continue;
        if (message === null) c.removeAttribute("aria-invalid");
        else c.setAttribute("aria-invalid", "true");
        const d = describedBy(message !== null);
        if (d !== undefined) c.setAttribute("aria-describedby", d);
      }
    },
    badInput() {
      // A disabled control (None or Remove is on) can report `badInput` too; its text does not count.
      const c = getControls().find((x): x is HTMLInputElement => x instanceof HTMLInputElement && !x.disabled && x.validity.badInput);
      if (c === undefined) return null;
      if (c.type === "date") return "Enter a complete date";
      return (f.control === "list" ? f.info.items : f.info)?.type === "integer" ? "Enter a whole number" : "Enter a number";
    },
    focus() {
      const c = getControls().find((x) => !x.disabled);
      c?.focus();
    },
  };
}

/** The list editor of an array field: one input per item (multi-line when its text has a line break), a remove button per row, and "Add item" up to `maxItems`. */
function listEditor(f: FormField, st: FieldState, id: string, describedBy: string | undefined, isOff: () => boolean): { node: HTMLElement; controls: () => Ctl[] } {
  const rows = el("ol", { class: "list-editor" });
  const max = f.info.maxItems;
  const item = f.info.items;
  const addBtn = button({ label: "Add item", icon: "plus", size: "sm", variant: "ghost" });
  let current: Ctl[] = [];
  if (st.list.length === 0) st.list.push("");

  const draw = (focusIndex: number | null = null): void => {
    current = [];
    rows.replaceChildren(
      ...st.list.map((v, i) => {
        const attrs = { class: "input", id: `${id}-${i}`, maxlength: item?.maxLength, autocomplete: "off", "aria-label": `${f.name}, item ${i + 1}`, "aria-describedby": describedBy } as const;
        // The text of a textarea is its child: it has no `value` attribute.
        const input = hasLineBreak(v)
          ? el("textarea", { ...attrs, rows: 2 }, v)
          : el("input", { ...attrs, type: item?.type === "date" ? "date" : item?.type === "integer" || item?.type === "number" ? "number" : "text", value: v });
        input.addEventListener("input", () => {
          // An unreadable text reads as "": keep the last readable value, so that drawing the rows again does not empty this one.
          if (!input.validity.badInput) st.list[i] = input.value;
        });
        const remove = button({
          label: `Remove item ${i + 1}`,
          icon: "x",
          iconOnly: true,
          size: "sm",
          variant: "ghost",
          onClick: () => {
            st.list.splice(i, 1);
            if (st.list.length === 0) st.list.push("");
            draw(Math.min(i, st.list.length - 1));
          },
        });
        input.disabled = isOff();
        remove.disabled = isOff();
        current.push(input, remove);
        return el("li", { class: "list-editor-row" }, [el("span", { class: "list-editor-n", "aria-hidden": "true" }, String(i + 1)), input, remove]);
      }),
    );
    addBtn.disabled = isOff() || (max !== undefined && st.list.length >= max);
    if (focusIndex !== null) rows.querySelectorAll<HTMLElement>("input, textarea")[focusIndex]?.focus();
  };
  addBtn.addEventListener("click", () => {
    st.list.push("");
    draw(st.list.length - 1);
  });
  draw();
  return { node: el("div", { class: "list-wrap" }, [rows, addBtn]), controls: () => [...current, addBtn] };
}

function resultView(ctx: AppContext, spec: FormSpec, r: WriteResult, route: FormRoute): HTMLElement {
  const records = resultRecords(r);
  const verb = spec.verb === "add" ? "Added" : spec.verb === "edit" ? "Saved" : "Closed";
  const roleText = { written: spec.verb === "add" ? "added" : spec.verb === "edit" ? "changed" : "closed", derived: "derived", closed: "closed by an effect" } as const;
  const roleTone = { written: "ok", derived: "info", closed: "accent" } as const;
  const actions: Child[] = [link(`Open ${r.id}`, recordsHash(r.kind, r.id), "btn btn-primary")];
  if (spec.verb === "add") actions.push(button({ label: `Add another ${spec.kind.write?.noun ?? "record"}`, icon: "plus", variant: "secondary", onClick: () => ctx.go(formatHash({ ...route, id: null })) }));
  actions.push(link(`Back to ${spec.kind.name}`, recordsHash(spec.kind.name), "btn btn-ghost"));
  return card({
    className: "card-form card-result",
    title: `${verb} ${r.kind}/${r.id}`,
    sub: `${spec.tool} · hash ${r.hash}`,
    children: [
      el("div", { class: "result-head" }, [el("span", { class: "result-icon" }, icon("check")), el("p", {}, records.length > 1 ? `The server also wrote ${records.length - 1} record${records.length > 2 ? "s" : ""} by itself. They are listed so you do not repeat them by hand.` : "Nothing else was written.")]),
      el(
        "ul",
        { class: "rec-list" },
        records.map((x) =>
          el("li", { class: "rec-row" }, [
            link([icon("link", "ico-xs"), `${x.kind}/${x.id}`], recordsHash(x.kind, x.id), "rec-link"),
            badge(roleText[x.role], roleTone[x.role]),
            x.by !== null ? el("span", { class: "muted small" }, x.role === "derived" ? `by derivation ${x.by}` : `by effect ${x.by}`) : null,
            el("code", { class: "rec-hash" }, x.hash),
          ]),
        ),
      ),
      el("div", { class: "form-actions" }, actions),
    ],
  });
}

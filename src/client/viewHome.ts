/**
 * Home: server state (`status`), counts per kind, and the latest 10 call-log lines of today. `dash_meta` is
 * fetched again on every Home load. Plugins add sections (drawn next to Kinds) and the action of "Today's calls";
 * without a visible plugin Home shows only the core parts.
 */
import type { AppContext } from "./context.js";
import { el } from "./dom.js";
import { formatDate, formatTime, plural } from "./format.js";
import { recordsHash } from "./hash.js";
import type { HomeSection, ViewContext } from "./pluginTypes.js";
import type { CallLine, LogAnswer, StatusAnswer } from "./types.js";
import { badge, banner, card, emptyState, link, outcomeTone, skeletonRows, stat, table, type BadgeTone } from "./ui.js";

export function stateTone(state: string | undefined): BadgeTone {
  return state === "ok" ? "ok" : state === "blocked" ? "bad" : state === "writing" ? "info" : "neutral";
}

/** What the visible plugins add to Home, asked after the fresh meta. */
export interface HomeExtras {
  /** Each section with the view context of its plugin. */
  sections: { section: HomeSection; ctx: ViewContext }[];
  /** The action link of "Today's calls" (the first plugin's that gives one). */
  callsAction: { label: string; href: string } | null;
  /** Where a row of "Today's calls" leads, or null (rows are not actions). */
  callHash: ((line: CallLine) => string | null) | null;
}

function skeletonCard(title: string, rows = 3): HTMLElement {
  return card({ title, children: el("div", { class: "table-wrap" }, el("table", { class: "table" }, el("tbody", { "aria-busy": "true" }, skeletonRows(rows, 3)))) });
}

export async function renderHome(ctx: AppContext, content: HTMLElement, extrasOf: () => HomeExtras): Promise<void> {
  ctx.header("Conduit Dashboard", "Home");
  const statsSlot = el("div", { class: "grid grid-4" }, [0, 1, 2, 3].map(() => card({ className: "card-stat", children: el("div", { class: "stat" }, [el("span", { class: "skeleton w-50" }), el("span", { class: "skeleton w-70" })]) })));
  const noticeSlot = el("div", { class: "stack" });
  const kindsSlot = el("div", {}, skeletonCard("Kinds", 4));
  const callsSlot = el("div", {}, skeletonCard("Today's calls", 4));
  const lower = el("div", {});
  let sectionSlots: HTMLElement[] = [];
  /** Plugin sections in the narrow column, Kinds in the wide one; Kinds alone without a section. */
  const layout = (x: HomeExtras): void => {
    sectionSlots = x.sections.map(({ section }) => el("div", {}, skeletonCard(section.title, 2)));
    lower.className = sectionSlots.length > 0 ? "grid grid-1-2 grid-top" : "";
    if (sectionSlots.length === 0) lower.replaceChildren(kindsSlot);
    else lower.replaceChildren(sectionSlots.length === 1 ? (sectionSlots[0] as HTMLElement) : el("div", { class: "stack" }, sectionSlots), kindsSlot);
  };
  // The loading layout from the plugins as they are now; drawn again below only if the fresh meta changes them.
  const before = extrasOf();
  layout(before);
  content.appendChild(statsSlot);
  content.appendChild(noticeSlot);
  content.appendChild(callsSlot);
  content.appendChild(lower);

  const fresh = await ctx.refreshMeta();
  if (!ctx.current()) return;
  if (!fresh) {
    content.replaceChildren(card({ children: emptyState({ icon: "plug", title: "No answer from Conduit", text: "Home fills in once Conduit answers again." }) }));
    return;
  }
  const meta = ctx.meta;
  // The plugins as they are with the fresh meta and its header.
  const extras = extrasOf();
  if (extras.sections.length !== before.sections.length || extras.sections.some((x, i) => x.section !== before.sections[i]?.section)) layout(extras);

  // Home's own calls first, then each section's (a section starts its calls before its first await).
  const statusCall = ctx.call<StatusAnswer>("status");
  const callsCall = ctx.call<LogAnswer<CallLine>>("dash_calls", { date: meta.localDate, order: "desc", limit: 10 });
  const sectionRuns = extras.sections.map(({ section, ctx: sectionCtx }, i) => {
    const slot = sectionSlots[i] as HTMLElement;
    let run: Promise<void>;
    try {
      run = section.render(sectionCtx, slot);
    } catch (e) {
      run = Promise.reject(e);
    }
    return run.catch(() => {
      if (ctx.current()) slot.replaceChildren(card({ title: section.title, children: emptyState({ icon: "alert", title: "This section failed", text: "The rest of Home is not affected." }) }));
    });
  });
  const [status, calls] = await Promise.all([statusCall, callsCall, ...sectionRuns]);
  if (!ctx.current()) return;

  // Stats.
  const totalRecords = meta.kinds.reduce((n, k) => n + k.records, 0);
  const blocked = meta.kinds.filter((k) => k.state === "blocked").length;
  statsSlot.replaceChildren(
    card({ className: "card-stat", children: status.ok ? stat(status.value.degraded ? "Degraded" : "Running", `Conduit ${status.value.serverVersion}`, status.value.degraded ? "warn" : "ok") : stat("Unknown", "Server state", "neutral") }),
    card({ className: "card-stat", children: stat(String(totalRecords), plural(meta.kinds.length, "kind")) }),
    card({ className: "card-stat", children: stat(blocked === 0 ? "All ok" : String(blocked), blocked === 0 ? "Kind state" : plural(blocked, "blocked kind"), blocked === 0 ? "ok" : "bad") }),
    card({ className: "card-stat", children: stat(status.ok ? String(status.value.connections) : "?", "Open connections") }),
  );

  if (status.ok) {
    const s = status.value;
    if (s.degraded) noticeSlot.appendChild(banner({ tone: "warn", title: "Conduit is degraded.", text: s.degradedReason ?? "No reason given." }));
    for (const w of s.warnings) noticeSlot.appendChild(banner({ tone: "info", title: "Warning:", text: w }));
  }

  // Kinds.
  kindsSlot.replaceChildren(
    card({
      title: "Kinds",
      sub: `${plural(totalRecords, "record")} in ${plural(meta.kinds.length, "kind")}`,
      children:
        meta.kinds.length > 0
          ? el(
              "ul",
              { class: "list list-cols" },
              meta.kinds.map((k) =>
                el("li", { class: "list-row" }, [
                  el("div", { class: "list-main" }, [link(k.name, recordsHash(k.name), "list-title"), el("div", { class: "list-sub" }, `${k.part === "external" ? "external" : "state"} · schema v${k.schemaVersion}`)]),
                  el("span", { class: "list-num" }, String(k.records)),
                  badge(k.state, stateTone(k.state)),
                ]),
              ),
            )
          : emptyState({ icon: "inbox", title: "No kinds", text: "Conduit has no record kinds configured." }),
    }),
  );

  // Today's calls.
  const action = extras.callsAction;
  const callsCard = (children: HTMLElement): HTMLElement =>
    card({ title: "Today's calls", sub: `Latest 10 of ${formatDate(meta.localDate)}`, actions: action !== null ? link(action.label, action.href, "btn btn-ghost btn-sm") : undefined, children });
  if (!calls.ok) {
    callsSlot.replaceChildren(callsCard(emptyState({ icon: "alert", title: "Calls could not be read", text: `${calls.error.code}: ${calls.error.message}` })));
    return;
  }
  const lines = calls.value.items;
  const callHash = extras.callHash;
  callsSlot.replaceChildren(
    callsCard(
      table({
        caption: "The latest call-log lines of today",
        columns: [
          { key: "time", label: "Time" },
          { key: "client", label: "Client" },
          { key: "session", label: "Session" },
          { key: "operation", label: "Operation" },
          { key: "outcome", label: "Outcome" },
          { key: "duration", label: "Duration", numeric: true },
        ],
        rows: lines.map((l) => ({
          time: formatTime(l.t),
          client: l.client ?? "none",
          session: l.session ?? "no session",
          operation: l.operation,
          outcome: l.outcome,
          duration: `${l.durationMs} ms`,
        })),
        cell: (row, key, i) => (key === "outcome" ? badge(row.outcome ?? "", outcomeTone(lines[i]?.outcome ?? "")) : undefined),
        onOpen:
          callHash === null
            ? undefined
            : (i) => {
                const l = lines[i];
                const hash = l === undefined ? null : callHash(l);
                if (hash !== null) ctx.go(hash);
              },
        empty: emptyState({ icon: "clock", title: "No calls today yet", text: "Lines of the dashboard itself are left out." }),
      }),
    ),
  );
}

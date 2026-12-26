/**
 * The shell's synthetic test plugin, browser part: a registration with all five extension points,
 * pure (no DOM, no shell file at run time), so the shell's plugin mechanism is tested in Node without a real plugin.
 * Test code only: never built into dist/public and never registered by `npm start`. Its server side is the probe plugin
 * (`src/test/probe/server.ts`, read tool `probe_read`), which the fake Conduit and the MCP stub can advertise.
 *
 * Its own meta field: `synthetic: { presets, kinds }`. `active(meta)` is true only while the meta has it.
 *
 *   #/day[?date=YYYY-MM-DD]             no second segment; a date that is not one is dropped
 *   #/pair?date=YYYY-MM-DD&id=<12 hex>  both required, else not one of this screen ("Page not found")
 *   #/item/<id>                         exactly one second segment
 *
 * Navigation: "Day" after Home; a section "Views" with one entry per preset, marked while its id is in the due set. A core form whose
 * tool a preset names keeps that entry marked; Records with a preset keep it marked too. Home: one section that reads `dash_records`
 * once and marks the presets with no record; "Open day" as the action of "Today's calls"; a row with a call id leads to `#/pair`.
 * Records: a preset of the same kind is a template (crumb "Views"); the kind's default template comes from `synthetic.kinds`.
 */
import type { DashboardClientPlugin, ExtRoute, Meta, NavSection, Order, PresetTemplate, QueryPairs, Registration, Where } from "../client/pluginTypes.js";

export const SYNTHETIC_ID = "synthetic";

export type SyntheticPreset = { id: string; label: string; kind: string; columns?: string[]; order?: Order[]; where?: Where[]; form?: string };
export type SyntheticField = { presets: SyntheticPreset[]; kinds: Record<string, { columns: string[]; order: Order[] }> };
export type SyntheticMeta = Meta & { synthetic: SyntheticField };

/** The plugin's own shape check. */
export function isSyntheticMeta(meta: Meta): meta is SyntheticMeta {
  const s = (meta as { synthetic?: unknown }).synthetic;
  return typeof s === "object" && s !== null && Array.isArray((s as SyntheticField).presets) && typeof (s as SyntheticField).kinds === "object" && (s as SyntheticField).kinds !== null;
}

/** A copy of `meta` with the plugin's field. */
export function withSynthetic(meta: Meta, field: SyntheticField): SyntheticMeta {
  return { ...(JSON.parse(JSON.stringify(meta)) as Meta), synthetic: JSON.parse(JSON.stringify(field)) as SyntheticField };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CALL_ID = /^[0-9a-f]{12}$/;
const ITEM_ID = /^[a-z][a-z0-9-]{0,31}$/;

function first(query: QueryPairs, key: string): string | null {
  const hit = query.find(([k]) => k === key);
  return hit === undefined ? null : hit[1];
}

export type DayArgs = { date: string | null };
export type PairArgs = { date: string; id: string };
export type ItemArgs = { id: string };

export const itemKey = (id: string): string => `item:${id}`;
const dayHash = (date: string | null): string => (date === null ? "#/day" : `#/day?date=${date}`);
const pairHash = (date: string, id: string): string => `#/pair?date=${date}&id=${id}`;
const itemHash = (id: string): string => `#/item/${encodeURIComponent(id)}`;

/** Screens render nothing in Node; the browser never loads this module. */
const noRender = (): void => undefined;

function nav(meta: Meta, state: { due: ReadonlySet<string> }): NavSection[] {
  if (!isSyntheticMeta(meta)) return [];
  const sections: NavSection[] = [{ items: [{ key: "day", label: "Day", icon: "calendar", href: "#/day" }] }];
  if (meta.synthetic.presets.length > 0) {
    sections.push({
      label: "Views",
      items: meta.synthetic.presets.map((p) => ({
        key: itemKey(p.id),
        label: p.label,
        icon: p.form !== undefined ? "form" : "filter",
        href: itemHash(p.id),
        ...(state.due.has(p.id) ? { mark: { className: "synthetic-mark", title: "Marked", label: "marked" } } : {}),
      })),
    });
  }
  return sections;
}

function resolvePreset(meta: Meta, kind: string, preset: string | null): PresetTemplate | "unresolved" | null {
  if (!isSyntheticMeta(meta)) return preset === null ? null : "unresolved";
  const byKind = Object.hasOwn(meta.synthetic.kinds, kind) ? meta.synthetic.kinds[kind] : undefined;
  if (preset === null) return byKind === undefined ? null : { columns: byKind.columns, order: byKind.order };
  const p = meta.synthetic.presets.find((x) => x.id === preset && x.form === undefined);
  if (p === undefined || p.kind !== kind) return "unresolved";
  const columns = p.columns ?? byKind?.columns;
  const order = p.order ?? byKind?.order;
  return { crumb: "Views", label: p.label, ...(columns !== undefined ? { columns } : {}), ...(order !== undefined ? { order } : {}), ...(p.where !== undefined ? { where: p.where } : {}) };
}

export function register(): Registration {
  return {
    active: isSyntheticMeta,
    screens: [
      {
        name: "day",
        parse: (arg, query) => {
          if (arg !== undefined) return null;
          const date = first(query, "date");
          return { args: { date: date !== null && DATE.test(date) ? date : null } satisfies DayArgs };
        },
        format: (r: ExtRoute) => dayHash((r.args as DayArgs).date),
        navKey: () => "day",
        render: noRender,
      },
      {
        name: "pair",
        parse: (arg, query) => {
          if (arg !== undefined) return null;
          const date = first(query, "date");
          const id = first(query, "id");
          if (date === null || !DATE.test(date) || id === null || !CALL_ID.test(id)) return null;
          return { args: { date, id } satisfies PairArgs };
        },
        format: (r: ExtRoute) => pairHash((r.args as PairArgs).date, (r.args as PairArgs).id),
        // The pair screen belongs to the day screen: its entry stays marked.
        navKey: () => "day",
        render: noRender,
      },
      {
        name: "item",
        parse: (arg) => (arg !== undefined && ITEM_ID.test(arg) ? { args: { id: arg } satisfies ItemArgs } : null),
        format: (r: ExtRoute) => itemHash((r.args as ItemArgs).id),
        navKey: (r: ExtRoute) => itemKey((r.args as ItemArgs).id),
        render: noRender,
      },
    ],
    nav,
    formHighlight(meta, tool) {
      if (!isSyntheticMeta(meta)) return null;
      const p = meta.synthetic.presets.find((x) => x.form === tool);
      return p === undefined ? null : itemKey(p.id);
    },
    navKeyFor: (route) => (route.preset === null ? null : itemKey(route.preset)),
    home: {
      sections: [
        {
          title: "Synthetic",
          async render(ctx) {
            if (!isSyntheticMeta(ctx.meta)) return;
            const views = ctx.meta.synthetic.presets.filter((p) => p.form === undefined);
            const due = new Set<string>();
            for (const p of views) {
              const r = await ctx.call<{ total: number }>("dash_records", { kind: p.kind, where: p.where ?? [], limit: 1 });
              if (!ctx.current()) return;
              if (r.ok && r.value.total === 0) due.add(p.id);
            }
            ctx.setDue(due);
          },
        },
      ],
      callsAction: (meta) => (isSyntheticMeta(meta) ? { label: "Open day", href: dayHash(meta.localDate) } : null),
      callHash: (meta, line) => (isSyntheticMeta(meta) && typeof line.callId === "string" && CALL_ID.test(line.callId) ? pairHash(meta.localDate, line.callId) : null),
    },
    resolvePreset,
  };
}

const plugin: DashboardClientPlugin = { id: SYNTHETIC_ID, shellApi: "^0.1.0", install: () => register() };

export default plugin;

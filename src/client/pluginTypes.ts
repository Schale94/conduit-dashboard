/**
 * The types of a browser plugin. Types only: no code, no Node types. A plugin's client imports
 * them with `import type` and never imports a shell file at run time: everything it runs comes through `ShellApi`.
 *
 * `ShellApi` and `ViewContext` hold only what a plugin needs today. Every change of these types changes
 * `SHELL_API_VERSION` (`shellApi.ts`).
 */
import type { ApiError, ApiResult } from "./api.js";
import type { el, icon } from "./dom.js";
import type { Child } from "./el.js";
import type { addDays, formatDate, formatDateTime, formatHM, formatTime, isDate, isoWeek, plural } from "./format.js";
import type { Route } from "./hash.js";
import type { badge, BadgeTone, button, card, Column, dl, emptyState, link, note, progress, setLoading, SidePanel, stat, table, Toaster } from "./ui.js";
import type { CallLine, GetAnswer, LogAnswer, Meta, MetaKind, Order, RecordRef, RecordsAnswer, RecordValue, StatusAnswer, Where } from "./types.js";

/** The core types a plugin uses (`conduit-dashboard/client-types`). */
export type { ApiError, ApiResult, BadgeTone, CallLine, Child, Column, GetAnswer, LogAnswer, Meta, MetaKind, Order, RecordRef, RecordsAnswer, RecordValue, StatusAnswer, Where };

/** A route of the shell: a core view or a plugin screen. */
export type ShellRoute = Route;
/** The Records route: `#/records/<kind>`; `preset` is the address parameter `menu`. */
export type RecordsRoute = Extract<Route, { view: "records" }>;

/** The route of a plugin screen: `#/<screen>[/<arg>][?<query>]`, its arguments as the screen's `parse` returned them. */
export type ExtRoute = { view: "ext"; screen: string; args: unknown };

/** Query pairs of the hash in order, decoded; no object keyed by input. */
export type QueryPairs = readonly (readonly [string, string])[];

/**
 * What a plugin view gets from the shell: a subset of the shell's own view context. The plugin narrows `meta` with its own
 * shape check.
 */
export type ViewContext = {
  readonly meta: Meta;
  /** One API call; the shell notes the result (connection banner, recovery, plugin header) as for its own views. */
  call<T>(tool: string, args?: Record<string, unknown>, opts?: { localTimeout?: boolean }): Promise<ApiResult<T>>;
  readonly panel: SidePanel;
  readonly toasts: Toaster;
  /** Sets the header: a crumb, the page title and optional actions. */
  header(crumb: string, title: string, actions?: Child): void;
  /** Moves to a hash (a new history entry). */
  go(hash: string): void;
  /** Replaces the address with the route and draws it (Back skips the replaced address). */
  navigate(route: ShellRoute): void;
  /** False once the user has moved to another page: async work checks it before it draws. */
  current(): boolean;
  /** Run cleanup when leaving this rendering of the view. */
  onLeave(cleanup: () => void): void;
  /** Refresh a view's reads when the connection returns and the view stays open. */
  onReconnect(refresh: () => void): void;
  /** Fetches `dash_meta` again and redraws the navigation. */
  refreshMeta(): Promise<boolean>;
  /** The plugin's ids with a due mark, kept by the shell for `nav(meta, state)`. */
  setDue(ids: ReadonlySet<string>): void;
};

/** The shell's components a plugin uses. */
export type ShellUi = {
  badge: typeof badge;
  button: typeof button;
  card: typeof card;
  dl: typeof dl;
  emptyState: typeof emptyState;
  link: typeof link;
  note: typeof note;
  progress: typeof progress;
  setLoading: typeof setLoading;
  stat: typeof stat;
  table: typeof table;
};

/** The shell's formatting and calendar helpers a plugin uses (pure). */
export type ShellFormat = {
  addDays: typeof addDays;
  formatDate: typeof formatDate;
  formatDateTime: typeof formatDateTime;
  formatHM: typeof formatHM;
  formatTime: typeof formatTime;
  isDate: typeof isDate;
  isoWeek: typeof isoWeek;
  plural: typeof plural;
};

/** What the shell gives `install`. */
export type ShellApi = {
  /** `SHELL_API_VERSION` of the shell that installs the plugin. */
  readonly version: string;
  readonly el: typeof el;
  readonly icon: typeof icon;
  readonly ui: ShellUi;
  readonly format: ShellFormat;
  /** The shell's record detail panel. */
  openDetail(ctx: ViewContext, kind: MetaKind, record: RecordValue, hash: string, notice: string | null, opener: HTMLElement | null, onClose?: () => void): void;
  /** The badge tone of a call outcome. */
  outcomeTone(outcome: string): BadgeTone;
  recordsHash(kind: string, open?: string | null): string;
  formHash(tool: string, id?: string | null): string;
  /** The hash of any shell route, a plugin screen's included. */
  formatHash(route: ShellRoute): string;
};

/** One screen of a plugin. */
export type ScreenSpec = {
  /** The first path segment: `^[a-z][a-z0-9-]{0,31}$`, not a reserved name, unique across installed plugins. */
  name: string;
  /**
   * `arg` is the decoded second path segment, or undefined when there is none; a third segment never reaches `parse` (not found).
   * Returns the route's arguments, or null when the address is not one of this screen (the shell shows "Page not found").
   */
  parse(arg: string | undefined, query: QueryPairs): { args: unknown } | null;
  /** The hash of a route of this screen (starts with `#/`); `parse` of it gives the same arguments back. */
  format(route: ExtRoute): string;
  /** Draws the screen into `el`. */
  render(ctx: ViewContext, el: HTMLElement, route: ExtRoute): Promise<void> | void;
  /** The navigation key of a route of this screen (the entry of `nav` that is marked current). */
  navKey(route: ExtRoute): string;
};

/** A small mark after a navigation entry's label (a dot): its class comes from the plugin's own CSS. */
export type NavMark = { className: string; title: string; label: string };

/** One entry of a plugin's navigation. `key` is compared with the plugin's keys of the current route. */
export type NavItem = { key: string; label: string; icon: string; href: string; mark?: NavMark };

/** A group of entries: without `label` they join the shell's first group (after Home); with one they form a section of their own. */
export type NavSection = { label?: string; items: readonly NavItem[] };

/** What `nav` gets: the plugin's key of the current route (or null), and the ids the plugin marked with `setDue`. */
export type NavState = { current: string | null; due: ReadonlySet<string> };

/** A section of Home. */
export type HomeSection = {
  /** The title of the loading card shown until `render` fills the slot. */
  title: string;
  /**
   * Fills `slot` (it holds the loading card until then). Called once per Home load after the fresh meta, together with Home's own
   * calls: a section starts its calls before its first `await`.
   */
  render(ctx: ViewContext, slot: HTMLElement): Promise<void>;
};

/** Home's contributions of a plugin. */
export type HomeContribution = {
  sections?: readonly HomeSection[];
  /** The action link of "Today's calls", or null. */
  callsAction?(meta: Meta): { label: string; href: string } | null;
  /** Where a row of "Today's calls" leads (a hash), or null (the row is not an action). */
  callHash?(meta: Meta, line: CallLine): string | null;
};

/** A Records template: what a preset gives the Records view. */
export type PresetTemplate = {
  /** Replaces the crumb ("Records" or "Records · external"). */
  crumb?: string;
  /** The page title and the table caption's addition. */
  label?: string;
  columns?: readonly string[];
  order?: readonly Order[];
  /** Fixed filters, sent first in every query of the view. Ignored for the kind's default template (`preset` null). */
  where?: readonly Where[];
};

/** What `install` returns: the five extension points. */
export type Registration = {
  /** 1. True only when the meta has the plugin's own fields. */
  active(meta: Meta): boolean;
  /** 2. The plugin's screens. */
  screens: readonly ScreenSpec[];
  /** 3. The plugin's navigation entries. */
  nav?(meta: Meta, state: NavState): readonly NavSection[];
  /** 3. The key of the entry to mark current while a core form of this tool is open, or null. */
  formHighlight?(meta: Meta, tool: string): string | null;
  /** 3. The key of the entry to mark current for a Records route with a preset, or null. */
  navKeyFor?(route: RecordsRoute): string | null;
  /** 4. Home's sections and the action of "Today's calls". */
  home?: HomeContribution;
  /**
   * 5. The template of a Records preset. `preset` null: the kind's default template, or null (none). A preset: its template, or
   * "unresolved" (unknown, or of another kind).
   */
  resolvePreset?(meta: Meta, kind: string, preset: string | null): PresetTemplate | "unresolved" | null;
};

/** The default export of a plugin's `index.js`. */
export type DashboardClientPlugin = {
  id: string;
  /** The shell API range the plugin needs (`X.Y.Z` or `^0.Y.Z`). */
  shellApi: string;
  install(api: ShellApi): Registration;
};

/** One item of the `/plugins.js` module the server generates: the expected id and range, the plugin's styles and its module. */
export type PluginEntry = {
  id: string;
  range: string;
  /** Request paths of the plugin's `.css` files. */
  styles: readonly string[];
  /** The plugin module's default export (checked by the bootstrap, so unknown here). */
  module: unknown;
};

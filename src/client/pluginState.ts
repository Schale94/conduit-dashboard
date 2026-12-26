/**
 * How one API answer changes the page's plugin state, kept apart from the DOM so it can be tested.
 *
 * Order: the meta of the answer (a `dash_meta` answer) is applied first, then its `x-dashboard-plugins` header. Visibility is judged
 * only with both applied, so an open plugin screen is never drawn with the meta of an earlier answer, and `active(meta)` is only ever
 * asked about the current meta. The open plugin screen is drawn again only when its own plugin's visibility changed; a change of
 * another plugin redraws the navigation only.
 */
import { pluginVisible, readPluginsHeader } from "./pluginBoot.js";
import type { Registration } from "./pluginTypes.js";
import type { Meta } from "./types.js";

export interface PluginView {
  /** The ids of the last `x-dashboard-plugins` header. */
  active: ReadonlySet<string>;
  /** The installed plugins that were visible when last judged. */
  visible: ReadonlySet<string>;
}

export interface AnswerEffect extends PluginView {
  /** The navigation must be drawn again (a plugin's visibility changed). */
  nav: boolean;
  /** The open plugin screen must be drawn again (its own plugin's visibility changed). */
  screen: boolean;
}

/** The installed plugins visible with this active set and meta. */
export function visibleIds(installed: ReadonlyMap<string, Registration>, active: ReadonlySet<string>, meta: Meta | null): Set<string> {
  const out = new Set<string>();
  for (const [id, reg] of installed) if (pluginVisible(reg, id, active, meta)) out.add(id);
  return out;
}

/**
 * The effect of one answer, after its meta (if any) was applied: `meta` is the page's meta now. `header` is the answer's raw
 * `x-dashboard-plugins` (null or undefined: the active set stays). `openOwner` is the plugin of the open screen, or null.
 */
export function answerEffect(installed: ReadonlyMap<string, Registration>, before: PluginView, meta: Meta | null, header: string | null | undefined, openOwner: string | null): AnswerEffect {
  const active = readPluginsHeader(header) ?? before.active;
  const visible = installed.size === 0 ? new Set<string>() : visibleIds(installed, active, meta);
  let nav = false;
  let screen = false;
  for (const id of installed.keys()) {
    if (before.visible.has(id) === visible.has(id)) continue;
    nav = true;
    if (id === openOwner) screen = true;
  }
  return { active, visible, nav, screen };
}

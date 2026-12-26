/**
 * What every core view gets from the app: the plugin's view context (`ViewContext`) plus what only the
 * shell's own views use.
 */
import type { PresetTemplate, ViewContext } from "./pluginTypes.js";

/** The template of a Records preset as the visible plugins resolve it. */
export type PresetAnswer = PresetTemplate | "unresolved" | null;

export interface AppContext extends ViewContext {
  /** Replaces the hash without rendering again (for a panel opened from a row). */
  replace(hash: string): void;
  /**
   * The template of a Records preset from the visible plugins. `preset` null: the kind's default template, or null. A preset: its
   * template, or "unresolved" when no visible plugin knows it.
   */
  preset(kind: string, preset: string | null): PresetAnswer;
}

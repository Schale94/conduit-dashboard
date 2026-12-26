/**
 * The cross-fade of a theme switch (200 ms, none with reduced motion). Pure: no DOM at load, so it is tested in Node.
 *
 * The page's look changes inside one view transition: the browser takes a snapshot of the old page, applies the change, and
 * cross-fades the two snapshots on the compositor (`::view-transition-old(root)` and `-new(root)` in app.css, `--t-theme`).
 * The cost does not grow with the page. Before (until 2026-12-21) a class gave every element a 200 ms colour transition and a
 * timer removed it after 200 ms; on a large table the transitions started late and the timer cut them off midway, so the
 * colours jumped.
 */

/** What the fade needs of the document: the View Transitions API, when the browser has it. */
export interface FadeDocument {
  startViewTransition?: (update: () => void) => unknown;
}

export type FadeResult = "faded" | "instant";

/**
 * Runs `update` (the theme change) inside a view transition when the browser has the API and the user allows motion;
 * otherwise at once, with no fade. `update` runs exactly once either way.
 */
export function withThemeFade(doc: FadeDocument, reducedMotion: boolean, update: () => void): FadeResult {
  const start = doc.startViewTransition;
  if (reducedMotion || typeof start !== "function") {
    update();
    return "instant";
  }
  const transition = start.call(doc, update);
  // A transition skipped by a newer one (a second click within 200 ms) rejects `ready` and `finished`; the change itself is applied.
  quiet(transition, "ready");
  quiet(transition, "finished");
  return "faded";
}

function quiet(transition: unknown, key: "ready" | "finished"): void {
  if (typeof transition !== "object" || transition === null) return;
  const p = (transition as Record<string, unknown>)[key];
  if (p instanceof Promise) p.catch(() => undefined);
}

/**
 * Keyboard focus across a re-render inside the same page.
 *
 * Sorting or paging a table changes the address, and the page is drawn again: the control that had focus is replaced and focus
 * would fall to `body`. Controls that should keep focus carry a stable `data-focus-key` (`sort:<column>`, `pager:prev`,
 * `pager:next`). The key of the focused control is read before the re-render; afterwards focus goes to the new control with the
 * same key, else to another enabled control of the same group (the part before `:`, for example the other pager button on the
 * last page), else to the page's content region. Focus that the user moved elsewhere meanwhile is left alone. No timers.
 */

export const FOCUS_ATTR = "data-focus-key";

/** The parts of an element this module uses (`focus` is on HTML elements, not on every `Element`). */
export interface FocusEl {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(selector: string): FocusEl | null;
  focus?(options?: { preventScroll?: boolean }): void;
  readonly isConnected: boolean;
}

/** The parts of a root (the content region) this module uses. */
export interface FocusRoot extends FocusEl {
  querySelectorAll(selector: string): ArrayLike<FocusEl>;
}

/** The parts of the document this module uses. */
export interface FocusDoc {
  readonly activeElement: FocusEl | null;
  readonly body: FocusEl | null;
}

/** The focus key of the focused control (or of its nearest keyed ancestor), or null. */
export function focusKeyOf(doc: FocusDoc): string | null {
  const active = doc.activeElement;
  if (active === null || active === doc.body) return null;
  return active.closest(`[${FOCUS_ATTR}]`)?.getAttribute(FOCUS_ATTR) ?? null;
}

function usable(e: FocusEl): boolean {
  return !e.hasAttribute("disabled") && e.getAttribute("aria-disabled") !== "true";
}

/** After the re-render: focus the control with `key` in `root`, else one of its group, else `root`. Returns what was focused. */
export function restoreFocus(doc: FocusDoc, root: FocusRoot, key: string | null): FocusEl | null {
  if (key === null) return null;
  const active = doc.activeElement;
  // Focus still on a live element other than body: the user moved on (or nothing was replaced). Leave it.
  if (active !== null && active !== doc.body && active.isConnected) return null;
  const keyed = Array.from(root.querySelectorAll(`[${FOCUS_ATTR}]`)).filter(usable);
  const group = `${key.split(":")[0] ?? key}:`;
  const target = keyed.find((e) => e.getAttribute(FOCUS_ATTR) === key) ?? keyed.find((e) => e.getAttribute(FOCUS_ATTR)?.startsWith(group) === true) ?? root;
  target.focus?.({ preventScroll: true });
  return target;
}

/** Focus kept across the re-renders of one content region. */
export interface FocusKeeper {
  /**
   * A re-render inside the same page: reads the key, runs `rerender` (which resolves true when its drawing is still the current one),
   * then restores focus. A key read before a re-render that a later one superseded carries over to the later one, whose own read
   * finds focus on `body` because the earlier one already cleared the page.
   */
  change(rerender: () => Promise<boolean>): Promise<void>;
  /** A new page: focus goes to the content there, and a carried key is dropped. */
  newPage(): void;
}

export function focusKeeper(doc: FocusDoc, root: FocusRoot): FocusKeeper {
  let carried: string | null = null;
  return {
    async change(rerender) {
      const key = focusKeyOf(doc) ?? carried;
      carried = key;
      const current = await rerender();
      if (!current) return;
      carried = null;
      restoreFocus(doc, root, key);
    },
    newPage() {
      carried = null;
    },
  };
}

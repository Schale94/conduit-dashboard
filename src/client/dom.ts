/** The element helper and icon builder bound to the page's document. */
import { makeEl, makeIcon } from "./el.js";
import { ICONS } from "./icons.js";

export const el = makeEl(document);
export const icon = makeIcon(document, ICONS);

/** Removes every child of a node (no HTML involved). */
export function clear(node: Node): void {
  while (node.firstChild !== null) node.removeChild(node.firstChild);
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

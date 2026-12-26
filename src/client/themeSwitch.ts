/**
 * The theme switch: system, dark, light; kept in localStorage. Switching cross-fades the page over 200 ms
 * in one view transition (themeFade.ts); none with reduced motion or without the API. `/theme.js` applies the stored choice
 * before the first paint.
 */
import { el, icon, prefersReducedMotion } from "./dom.js";
import { withThemeFade, type FadeDocument } from "./themeFade.js";

/** The same key as in theme.ts (a classic script, so it cannot import this). */
export const THEME_STORAGE_KEY = "conduit-dashboard.theme";

export type ThemeChoice = "system" | "dark" | "light";

const CHOICES: { id: ThemeChoice; label: string; icon: string }[] = [
  { id: "system", label: "System", icon: "monitor" },
  { id: "dark", label: "Dark", icon: "moon" },
  { id: "light", label: "Light", icon: "sun" },
];

export function currentTheme(): ThemeChoice {
  const v = document.documentElement.getAttribute("data-theme");
  return v === "dark" || v === "light" ? v : "system";
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  withThemeFade(document as FadeDocument, prefersReducedMotion(), () => {
    if (choice === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", choice);
  });
  try {
    if (choice === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

/** A radio group: one tab stop, arrow keys move the choice. `compact` shows icons only. */
export function themeSwitch(compact = false): HTMLDivElement {
  let selected = currentTheme();
  const group = el("div", { class: "segmented", role: "radiogroup", "aria-label": "Theme" });
  const items = CHOICES.map((c) =>
    el(
      "button",
      {
        type: "button",
        role: "radio",
        class: "segmented-item",
        "aria-checked": c.id === selected ? "true" : "false",
        "aria-label": compact ? c.label : undefined,
        title: c.label,
        tabindex: c.id === selected ? 0 : -1,
        "data-choice": c.id,
        on: { click: () => choose(c.id) },
      },
      [icon(c.icon, "ico-sm"), compact ? null : c.label],
    ),
  );
  for (const i of items) group.appendChild(i);

  function choose(id: ThemeChoice, focus = false): void {
    selected = id;
    for (const i of items) {
      const on = i.getAttribute("data-choice") === id;
      i.setAttribute("aria-checked", on ? "true" : "false");
      i.tabIndex = on ? 0 : -1;
      if (on && focus) i.focus();
    }
    applyTheme(id);
  }

  group.addEventListener("keydown", (e) => {
    const at = CHOICES.findIndex((c) => c.id === selected);
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (at + 1) % CHOICES.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (at - 1 + CHOICES.length) % CHOICES.length;
    if (next === null) return;
    e.preventDefault();
    const c = CHOICES[next];
    if (c !== undefined) choose(c.id, true);
  });
  return group;
}

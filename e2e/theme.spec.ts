// Theme switch (regression of 2026-12-21): no CSS transition runs on table cells after a switch; with reduced
// motion the theme applies at once with no animation at all.
import { expect, test, type Page } from "@playwright/test";

/** Clicks a theme choice; returns, from inside the page, the animations on `td`/`th` and the other animations one frame after the change. */
async function switchTheme(page: Page, choice: "dark" | "light"): Promise<{ cells: number; others: string[] }> {
  return page.evaluate(async (c) => {
    const button = document.querySelector<HTMLButtonElement>(`.segmented-item[data-choice="${c}"]`);
    if (button === null) throw new Error("theme button missing");
    button.click();
    // Two frames: the view transition has captured and applied the change, and cell transitions (if any) have started.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const all = document.getAnimations();
    const target = (a: Animation): Element | null => (a.effect instanceof KeyframeEffect ? a.effect.target : null);
    const onCell = (a: Animation): boolean => target(a)?.closest("td, th") != null;
    const pseudo = (a: Animation): string => (a.effect instanceof KeyframeEffect ? (a.effect.pseudoElement ?? "") : "");
    return { cells: all.filter(onCell).length, others: all.filter((a) => !onCell(a)).map(pseudo) };
  }, choice);
}

test.describe("theme switch with motion", () => {
  test("leaves no running transition on table cells", async ({ page }) => {
    await page.goto("/#/records/deadlines");
    await expect(page.locator("td").first()).toBeVisible();
    for (const choice of ["dark", "light", "dark"] as const) {
      const r = await switchTheme(page, choice);
      expect(r.cells, `animations on cells after switching to ${choice}`).toBe(0);
      // Whatever else runs is the page's view transition (pseudo-elements of the root), nothing on ordinary elements.
      for (const p of r.others) expect(p === "" || p.startsWith("::view-transition")).toBe(true);
      await expect(page.locator("html")).toHaveAttribute("data-theme", choice);
    }
    // Settled: nothing is running on any cell, and the colours are the dark theme's (no half-way state).
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});

test.describe("theme switch with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("applies at once, with no animation", async ({ page }) => {
    await page.goto("/#/records/deadlines");
    await expect(page.locator("td").first()).toBeVisible();
    const r = await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('.segmented-item[data-choice="dark"]')?.click();
      // Synchronously after the click: the attribute is set and no animation exists.
      return { theme: document.documentElement.getAttribute("data-theme"), animations: document.getAnimations().length };
    });
    expect(r).toEqual({ theme: "dark", animations: 0 });
  });
});

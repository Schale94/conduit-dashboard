// Records columns (regression of 2026-12-21): a kind without `columns` shows `id` plus its scalar fields (12 at most) and the table
// uses the window width; at a narrow window it scrolls sideways and hides no column; a kind with `columns` shows exactly those.
// `deadlines` has no template in the fake (its default columns); `builds` has one from e2e/plugin (title, status, started).
import { expect, test, type Page } from "@playwright/test";

const DEADLINES = ["id", "what", "due", "status", "post", "topic", "who", "closedOn", "closeReason"];

async function openDeadlines(page: Page): Promise<void> {
  await page.goto("/#/records/deadlines");
  await expect(page.locator("table.table")).toBeVisible();
  await expect(page.locator("tbody td").first()).toBeVisible();
}

const scroll = (page: Page) => page.locator(".table-wrap").evaluate((w) => ({ scrollWidth: w.scrollWidth, clientWidth: w.clientWidth }));

test("a kind without columns shows id and the scalar fields in order, at most 12", async ({ page }) => {
  await openDeadlines(page);
  const heads = await page.locator("thead th").allInnerTexts();
  expect(heads.map((h) => h.trim())).toEqual(DEADLINES);
  expect(heads.length).toBeLessThanOrEqual(12);
});

test("a wide window: the table is as wide as its container", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await openDeadlines(page);
  const w = await page.evaluate(() => {
    const wrap = document.querySelector(".table-wrap") as HTMLElement;
    const table = wrap.querySelector("table") as HTMLElement;
    return { wrap: wrap.clientWidth, table: table.getBoundingClientRect().width };
  });
  expect(w.table).toBeGreaterThanOrEqual(w.wrap - 1);
});

test("a narrow window: the table scrolls sideways and no column is hidden", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await openDeadlines(page);
  const s = await scroll(page);
  expect(s.scrollWidth).toBeGreaterThan(s.clientWidth);
  const heads = page.locator("thead th");
  await expect(heads).toHaveCount(DEADLINES.length);
  for (let i = 0; i < DEADLINES.length; i++) await expect(heads.nth(i)).not.toBeHidden();
  // The last column is reachable by scrolling the container.
  const reach = await page.locator(".table-wrap").evaluate((w) => {
    w.scrollLeft = w.scrollWidth;
    const last = w.querySelectorAll("thead th")[w.querySelectorAll("thead th").length - 1] as HTMLElement;
    return { scrollLeft: w.scrollLeft, lastRight: last.getBoundingClientRect().right, wrapRight: w.getBoundingClientRect().right, win: window.innerWidth };
  });
  expect(reach.scrollLeft).toBeGreaterThan(0);
  expect(reach.lastRight).toBeLessThanOrEqual(reach.wrapRight + 1);
});

test("a kind with columns shows exactly those", async ({ page }) => {
  await page.goto("/#/records/builds");
  await expect(page.locator("table.table")).toBeVisible();
  const heads = await page.locator("thead th").allInnerTexts();
  expect(heads.map((h) => h.trim())).toEqual(["title", "status", "started"]);
});

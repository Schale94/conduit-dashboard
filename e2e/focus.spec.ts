// Focus after a real mouse click (regression): a sort header and a page button keep focus
// after the page is drawn again; focus does not fall to `body`.
import { expect, test, type Page } from "@playwright/test";

const focusKey = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-focus-key") ?? document.activeElement?.tagName ?? null);

test.beforeEach(async ({ page }) => {
  await page.goto("/#/records/deadlines");
  await expect(page.locator("table.table")).toBeVisible();
});

test("a click on a sort header keeps focus on that header", async ({ page }) => {
  await page.locator('button[data-focus-key="sort:what"]').click();
  // The click changes the address and draws the page again; wait for the new sort, then check where focus is.
  await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(/what/);
  await expect.poll(() => focusKey(page)).toBe("sort:what");
  await page.locator('button[data-focus-key="sort:what"]').click();
  await expect(page.locator('th[aria-sort="descending"]')).toHaveText(/what/);
  await expect.poll(() => focusKey(page)).toBe("sort:what");
});

test("a click on a page button keeps focus on that button", async ({ page }) => {
  await expect(page.locator(".table-foot > span")).toHaveText(/^1–2 of /);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator(".table-foot > span")).toHaveText(/^3–4 of /);
  await expect.poll(() => focusKey(page)).toBe("pager:next");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator(".table-foot > span")).toHaveText(/^5–6 of /);
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.locator(".table-foot > span")).toHaveText(/^3–4 of /);
  await expect.poll(() => focusKey(page)).toBe("pager:prev");
});

test("Skip to content moves focus to the page and leaves the address alone", async ({ page }) => {
  await page.locator(".skip").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe("main");
  expect(new URL(page.url()).hash).toBe("#/records/deadlines");
  await expect(page.locator("table.table")).toBeVisible();
});

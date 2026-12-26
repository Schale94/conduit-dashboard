// Smoke test of the browser-test setup itself: the page is served from 127.0.0.1 over the fake Conduit, the test plugin of e2e/plugin
// is installed and active (the other specs rely on its template), and the page has no console error.
import { expect, test } from "@playwright/test";

test("the preview loads over the fake Conduit with the test plugin active", async ({ page, baseURL }) => {
  expect(new URL(baseURL ?? "").hostname).toBe("127.0.0.1");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/#/records/builds");
  await expect(page.locator("table.table")).toBeVisible();
  await expect(page.locator("th")).toHaveText(["title", "status", "started"]);
  expect(errors).toEqual([]);
});

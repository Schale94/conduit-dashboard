// Addon views in a real browser: one Run sends one call, and a half-entered date is an error also when the date is optional.
import { expect, test, type Page } from "@playwright/test";

const FORM = ".card-addon-form form";

/** Counts the calls of `task` from now on. */
function countRuns(page: Page): () => number {
  let n = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/task") n++;
  });
  return () => n;
}

test("two submits at once run the action once", async ({ page }) => {
  const runs = countRuns(page);
  await page.goto("/#/addon/synth/overview_cards");
  await expect(page.locator(FORM)).toBeVisible();
  await page.evaluate((selector) => {
    const form = document.querySelector<HTMLFormElement>(selector);
    form?.requestSubmit();
    form?.requestSubmit();
  }, FORM);
  await expect(page.locator(".addon-ran")).toBeVisible();
  expect(runs()).toBe(1);
});

test("an incomplete date in an optional control is an error and nothing is sent", async ({ page }) => {
  // The fake's action needs its date: here the answer of task_help makes it optional, so only the browser knows that the text is unreadable.
  await page.route("**/api/task_help", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { args?: { required?: string[] } };
    if (body.args !== undefined) body.args.required = [];
    await route.fulfill({ response, json: body });
  });
  const runs = countRuns(page);
  await page.goto("/#/addon/synth/overview_cards");
  const date = page.locator(`${FORM} input[type="date"]`);
  await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await date.focus();
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator(`${FORM} .field-error`)).toHaveText("Enter a complete date.");
  expect(runs()).toBe(0);
});

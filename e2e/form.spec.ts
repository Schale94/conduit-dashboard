// Write forms in a real browser: what only real form controls do (line breaks, unreadable dates and numbers, two submits at once).
import { expect, test, type Page } from "@playwright/test";
import { PAGE_TOKEN } from "../playwright.config.js";

/** One API call from the page itself, with its own origin and the page token. */
async function api<T>(page: Page, tool: string, args: object): Promise<T> {
  return page.evaluate(
    async ([t, body, token]) => {
      const r = await fetch(`/api/${t}`, { method: "POST", headers: { "content-type": "application/json", "x-conduit-dash-token": token as string }, body: body as string });
      return (await r.json()) as unknown;
    },
    [tool, JSON.stringify(args), PAGE_TOKEN],
  ) as Promise<T>;
}

/** The control of a form field, by its label. */
const field = (page: Page, name: string) => page.locator(".form-field", { has: page.locator(".field-label", { hasText: new RegExp(`^${name}(required)?$`) }) });

test("a text with a line break keeps it when it is edited", async ({ page }) => {
  await page.goto("/#/home");
  const added = await api<{ id: string }>(page, "add_deadline", { requestKey: "e2e-line-break", data: { what: "line one\nline two", due: "2026-12-20" } });
  await page.goto(`/#/form/edit_deadline?id=${added.id}`);
  const what = field(page, "what").locator("input, textarea");
  await expect(what).toBeVisible();
  await what.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".card-result")).toBeVisible();
  const got = await api<{ items: { record: { what: string } }[] }>(page, "get", { kind: "deadlines", ids: [added.id] });
  expect(got.items[0]?.record.what).toBe("line one\nline two!");
});

/** Counts the POST requests of one tool from now on. */
function countCalls(page: Page, tool: string): () => number {
  let n = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === `/api/${tool}`) n++;
  });
  return () => n;
}

test("an unreadable number is an error at its field and nothing is sent", async ({ page }) => {
  await page.goto("/#/form/add_metrics");
  const calls = countCalls(page, "add_metrics");
  // Typed key by key: the browser keeps "2e" in the control and reports it as unreadable.
  await field(page, "impressions").locator("input").pressSequentially("2e");
  await page.getByRole("button", { name: /^Add / }).click();
  await expect(field(page, "impressions").locator(".field-error")).toHaveText("Enter a whole number");
  expect(calls()).toBe(0);
});

test("an incomplete date in an optional field is an error and nothing is sent", async ({ page }) => {
  await page.goto("/#/form/add_task");
  const calls = countCalls(page, "add_task");
  await field(page, "title").locator("input, textarea").fill("A synthetic task");
  await field(page, "due").locator("input").pressSequentially("12");
  await page.getByRole("button", { name: /^Add / }).click();
  await expect(field(page, "due").locator(".field-error")).toHaveText("Enter a complete date");
  expect(calls()).toBe(0);
});

test("two submits at once send one call; the same data keeps its request key and changed data gets a new one", async ({ page }) => {
  const keys: string[] = [];
  await page.route("**/api/edit_deadline", async (route) => {
    keys.push((route.request().postDataJSON() as { requestKey: string }).requestKey);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await route.fulfill({ status: 503, headers: { "x-dashboard-error": "1" }, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Conduit is not reachable" } }) });
  });
  await page.goto("/#/form/edit_deadline?id=d0001");
  const what = field(page, "what").locator("input, textarea");
  await what.fill("Review the build twice");
  const again = page.getByText("submitting the same data again is safe");
  await page.evaluate(() => {
    const form = document.querySelector<HTMLFormElement>("form.form");
    form?.requestSubmit();
    form?.requestSubmit();
  });
  await expect(again).toBeVisible();
  expect(keys).toHaveLength(1);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => keys.length).toBe(2);
  await expect(again).toBeVisible();
  expect(keys[1]).toBe(keys[0]);
  await what.fill("Review the build three times");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).not.toBe(keys[0]);
});

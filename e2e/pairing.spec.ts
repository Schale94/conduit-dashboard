// Pairing of a browser with the page token: an unpaired page, a link at load and in an open page, a link with another token in a paired
// browser, an old stored token, and localhost. The other specs start paired (playwright.config.ts).
import { expect, test, type Page } from "@playwright/test";
import { PAGE_TOKEN } from "../playwright.config.js";

const KEY = "conduit-dashboard.pairing";
const stored = (page: Page): Promise<string | null> => page.evaluate((k) => window.localStorage.getItem(k), KEY);
const notPaired = (page: Page) => page.getByText("This browser is not paired");

/** Home is drawn from Conduit's answers: its title, and no pairing message anywhere. */
async function expectHome(page: Page): Promise<void> {
  await expect(page.locator("h1")).toHaveText("Home");
  await expect(notPaired(page)).toHaveCount(0);
}

test.describe("a browser that is not paired", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the page says that it is not paired and what to do", async ({ page }) => {
    await page.goto("/");
    await expect(notPaired(page)).toBeVisible();
    await expect(page.getByText('Open the pairing link of this dashboard. If you set it up with conduit-assistant, its command "pair" opens it. Otherwise see conduit-dashboard, docs/SETUP.md, "Pair a browser".')).toBeVisible();
  });

  test("a pairing link draws Home, leaves the address without the token and lasts over a reload", async ({ page }) => {
    await page.goto(`/#pair=${PAGE_TOKEN}`);
    await expectHome(page);
    expect(page.url()).not.toContain("pair");
    await page.reload();
    await expectHome(page);
    expect(await stored(page)).toBe(PAGE_TOKEN);
  });

  test("an open page is paired by a change of the fragment", async ({ page }) => {
    await page.goto("/");
    await expect(notPaired(page)).toBeVisible();
    await page.evaluate((t) => void (window.location.hash = `#pair=${t}`), PAGE_TOKEN);
    await expectHome(page);
    expect(page.url()).not.toContain("pair");
  });

  test("on localhost nothing is stored and the page points to 127.0.0.1", async ({ page, baseURL }) => {
    const port = new URL(baseURL ?? "").port;
    await page.goto(`http://localhost:${port}/#pair=${PAGE_TOKEN}`);
    await expect(page.getByText(`Open the dashboard at http://127.0.0.1:${port}/ instead.`)).toBeVisible();
    expect(await stored(page)).toBeNull();
    expect(page.url()).not.toContain("pair");
  });
});

test("a link with another token does not unpair a paired browser, at load and in an open page", async ({ page }) => {
  const foreign = "x".repeat(40);
  await page.goto(`/#pair=${foreign}`);
  await expectHome(page);
  expect(await stored(page)).toBe(PAGE_TOKEN);
  await page.evaluate((t) => void (window.location.hash = `#pair=${t}`), foreign);
  await expect.poll(() => page.url()).not.toContain("pair");
  await expectHome(page);
  await page.reload();
  await expectHome(page);
  expect(await stored(page)).toBe(PAGE_TOKEN);
});

test.describe("a browser with an old token", () => {
  test("one good link draws Home at the first attempt", async ({ page, baseURL }) => {
    // The old token is in the storage before the page's own code runs, once.
    await page.goto("/app.css");
    await page.evaluate(([k, v]) => window.localStorage.setItem(k as string, v as string), [KEY, "old-".repeat(10)]);
    await page.goto(`${baseURL}/#pair=${PAGE_TOKEN}`);
    await expectHome(page);
    expect(await stored(page)).toBe(PAGE_TOKEN);
  });
});

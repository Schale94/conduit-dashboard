import { defineConfig } from "@playwright/test";

// Browser tests: the installed Edge only, headless, against the preview server over the fake Conduit.
// Values only: the port can be overridden with E2E_PORT.
const port = Number(process.env["E2E_PORT"] ?? "4793");

const origin = `http://127.0.0.1:${port}`;
// Made up, in the form of a real one (32 bytes as base64). The server gets it as its page token and every test page starts paired with it (e2e/pairing.spec.ts starts unpaired).
export const PAGE_TOKEN = "fake+e2e/page+token/not+a+secret+0000000000=";

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  timeout: 30_000,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: origin,
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "conduit-dashboard.pairing", value: PAGE_TOKEN }] }] },
    channel: "msedge",
    headless: true,
  },
  webServer: {
    command: `node e2e/server.mjs ${port}`,
    url: `${origin}/`,
    env: { CONDUIT_DASHBOARD_PAGE_TOKEN: PAGE_TOKEN },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

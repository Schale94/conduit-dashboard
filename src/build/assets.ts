/**
 * Build step (run by `npm run build`, never by the dashboard process): copies `public/` into `dist/public/` next to the compiled
 * client modules and writes the fixed asset list `dist/public/assets.json`, through `assetStep.ts`.
 */
import { fileURLToPath } from "node:url";
import type { ServeMode } from "../assets.js";
import { writeAssetList } from "./assetStep.js";

const root = new URL("../../", import.meta.url);

/** Pages are routed by name; every other file is served at its own name. The dashboard page is not part of the sheet. */
const APP_ONLY = new Set(["index.html", "app.js"]);
const SHEET_ONLY = new Set(["components.html", "components.js"]);

const assets = writeAssetList({
  sources: [fileURLToPath(new URL("public/", root))],
  target: fileURLToPath(new URL("dist/public/", root)),
  modesOf: (name): ServeMode[] => (APP_ONLY.has(name) ? ["app"] : SHEET_ONLY.has(name) ? ["sheet"] : ["app", "sheet"]),
  pathsOf: (name, modes) => {
    if (name === "index.html") return [{ path: "/", name, type: "", modes: ["app"] }];
    if (name === "components.html") return [{ path: "/", name, type: "", modes: ["sheet"] }, { path: "/components", name, type: "", modes: ["sheet"] }];
    return [{ path: `/${name}`, name, type: "", modes }];
  },
});
console.log(`assets: ${assets.length} entries written to dist/public/assets.json`);

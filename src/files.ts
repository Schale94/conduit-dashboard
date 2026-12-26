/**
 * The one implementation of `DashboardFiles` and the only module of the dashboard process that imports `node:fs`.
 * Assets are read from the built `public` folder next to this module (`dist/public`); plugin files from each plugin's `assetsDir`,
 * only when their canonical path lies inside the canonical `assetsDir`.
 */
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_NAME, type DashboardFiles, type PluginFile } from "./dashboardFiles.js";

function isMissing(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export function createFiles(configPath: string): DashboardFiles {
  const assetDir = new URL("./public/", import.meta.url);
  return {
    readConfig: () => readFile(configPath, "utf8"),
    async readAsset(name) {
      if (!ASSET_NAME.test(name)) return null;
      try {
        return await readFile(fileURLToPath(new URL(name, assetDir)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async readPluginFile(dir, name): Promise<PluginFile> {
      if (!ASSET_NAME.test(name)) return { found: false, reason: "name" };
      try {
        const base = await realpath(dir);
        const real = await realpath(path.join(base, name));
        const rel = path.relative(base, real);
        if (rel === "" || path.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${path.sep}`)) return { found: false, reason: "outside" };
        return { found: true, bytes: await readFile(real) };
      } catch (e) {
        if (isMissing(e)) return { found: false, reason: "missing" };
        throw e;
      }
    },
  };
}

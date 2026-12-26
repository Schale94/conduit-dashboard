/**
 * The fixed asset list: `dist/public/assets.json`, generated at build time. A request path is looked up in
 * this list as it arrives (no decoding, no joining to a folder); anything else is 404.
 */
import { ASSET_NAME } from "./dashboardFiles.js";

export type ServeMode = "app" | "sheet";

export interface AssetEntry {
  /** The exact request path, such as `/app.css`. */
  path: string;
  /** The file name in `dist/public`. */
  name: string;
  /** The Content-Type header value. */
  type: string;
  /** Which server modes serve it: the dashboard (`app`), the component sheet (`sheet`), or both. */
  modes: ServeMode[];
}

export const ASSET_LIST_NAME = "assets.json";

/** Parses `assets.json` into a path lookup for one mode. Throws on a malformed list (a build problem, not a request problem). */
export function assetTable(json: string, mode: ServeMode): Map<string, AssetEntry> {
  const parsed = JSON.parse(json) as { assets?: unknown };
  if (!Array.isArray(parsed.assets)) throw new Error("assets.json has no assets list");
  const table = new Map<string, AssetEntry>();
  for (const raw of parsed.assets as AssetEntry[]) {
    if (
      typeof raw.path !== "string" ||
      !raw.path.startsWith("/") ||
      typeof raw.name !== "string" ||
      !ASSET_NAME.test(raw.name) ||
      raw.name === ASSET_LIST_NAME ||
      typeof raw.type !== "string" ||
      !Array.isArray(raw.modes)
    ) {
      throw new Error("assets.json has a malformed entry");
    }
    if (raw.modes.includes(mode)) table.set(raw.path, raw);
  }
  return table;
}

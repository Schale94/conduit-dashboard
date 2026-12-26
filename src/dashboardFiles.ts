/**
 * The only way the dashboard process reads from disk: its own config file, its own static assets, and
 * the built client of each registered plugin. `files.ts` is the one implementation; tests pass a spy.
 */
export interface DashboardFiles {
  /** The text of the dashboard's own config file. */
  readConfig(): Promise<string>;
  /** One built asset by its file name (as listed in `assets.json`, or `assets.json` itself); null when it does not exist. */
  readAsset(name: string): Promise<Buffer | null>;
  /**
   * One file of a plugin's built client folder `dir` (its `assetsDir`), by a flat name (`ASSET_NAME`, or `assets.json`). The canonical
   * path of the file (links resolved) must lie inside the canonical `dir`; otherwise the answer is `outside` and nothing is read.
   */
  readPluginFile(dir: string, name: string): Promise<PluginFile>;
}

export type PluginFile = { found: true; bytes: Buffer } | { found: false; reason: "missing" | "outside" | "name" };

/** Asset file names are flat: letters, digits, `-`, `_` and one or more extensions. No separators, no `..`. */
export const ASSET_NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)+$/;

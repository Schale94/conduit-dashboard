/**
 * The asset step as a function (never run by the dashboard process): copies the files of its source folders into a built `public`
 * folder and writes that folder's fixed asset list `assets.json`. The shell build (`assets.ts`) and the probe
 * plugin build (`src/test/probe/buildAssets.ts`) each call it with their own sources and target.
 */
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AssetEntry, ServeMode } from "../assets.js";

export const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

export interface AssetStepOptions {
  /** The folders whose files are copied into `target` first, in order (flat, files only). */
  sources: readonly string[];
  /** The built folder: every file in it with a known type is listed. */
  target: string;
  /** Which server modes serve a file of this name. */
  modesOf(name: string): ServeMode[];
  /** The request paths of a file; the default is `/<name>`. */
  pathsOf?(name: string, modes: ServeMode[]): AssetEntry[];
}

/** Copies, lists and writes `<target>/assets.json`. Returns the entries written. */
export function writeAssetList(o: AssetStepOptions): AssetEntry[] {
  mkdirSync(o.target, { recursive: true });
  for (const source of o.sources) for (const name of readdirSync(source)) copyFileSync(path.join(source, name), path.join(o.target, name));

  const assets: AssetEntry[] = [];
  for (const name of readdirSync(o.target).sort()) {
    const dot = name.lastIndexOf(".");
    const type = dot > 0 ? ASSET_TYPES[name.slice(dot)] : undefined;
    if (type === undefined || name === "assets.json") continue;
    const modes = o.modesOf(name);
    if (o.pathsOf !== undefined) assets.push(...o.pathsOf(name, modes).map((e) => ({ ...e, type })));
    else assets.push({ path: `/${name}`, name, type, modes });
  }
  writeFileSync(path.join(o.target, "assets.json"), `${JSON.stringify({ assets }, null, 2)}\n`);
  return assets;
}

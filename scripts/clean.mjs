/**
 * Build step: removes a build output folder before the compilers run, so no stale module survives a build.
 *
 *   node scripts/clean.mjs dist             (npm run build: the whole output of both compilers and the asset step)
 *   node scripts/clean.mjs dist/test-probe  (npm run build:probe: the probe plugin's own output)
 *
 * Only these folders of this repository can be named; anything else is refused.
 */
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ALLOWED = new Set(["dist", "dist/test-probe"]);
const target = process.argv[2] ?? "";
if (!ALLOWED.has(target)) {
  process.stderr.write(`clean: refusing "${target}"; allowed: ${[...ALLOWED].join(", ")}\n`);
  process.exit(1);
}
const dir = fileURLToPath(new URL(`../${target}/`, import.meta.url));
rmSync(dir, { recursive: true, force: true });
process.stdout.write(`clean: removed ${target}\n`);

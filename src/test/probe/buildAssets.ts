/**
 * The probe plugin's asset step (`npm run build:probe`, after `tsc -p tsconfig.probe.json`): the shell's asset step as a function,
 * with the probe's sources and target. `tsc` cannot emit the probe flat while it type-checks the shell types it imports (rootDir), so
 * it emits under dist/test-probe/tsc; this step copies the probe's own compiled modules and its CSS into dist/test-probe/public and
 * writes that folder's assets.json (every file for the app mode only). Nothing of dist/test-probe/tsc/client is copied or served.
 */
import { fileURLToPath } from "node:url";
import { writeAssetList } from "../../build/assetStep.js";

const root = new URL("../../../", import.meta.url);
const assets = writeAssetList({
  sources: [fileURLToPath(new URL("dist/test-probe/tsc/test/probe/client/", root)), fileURLToPath(new URL("src/test/probe/public/", root))],
  target: fileURLToPath(new URL("dist/test-probe/public/", root)),
  modesOf: () => ["app"],
});
console.log(`probe assets: ${assets.length} entries written to dist/test-probe/public/assets.json`);

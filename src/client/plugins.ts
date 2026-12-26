/**
 * The public build's plugin list: empty. When plugins are registered, the server answers `/plugins.js`
 * in app mode with a generated module of the same shape instead of this file.
 */
import type { PluginEntry } from "./pluginTypes.js";

export default [] as readonly PluginEntry[];

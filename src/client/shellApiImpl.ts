/**
 * The shell API the page gives every plugin's `install`: the shell's element helper, icons, components,
 * formatting helpers, record detail panel and hash helpers. Frozen; the same object for every plugin. Browser only (it binds the
 * page's document through `dom.ts`).
 */
import { el, icon } from "./dom.js";
import { addDays, formatDate, formatDateTime, formatHM, formatTime, isDate, isoWeek, plural } from "./format.js";
import { formatHash, formHash, recordsHash } from "./hash.js";
import type { ShellApi } from "./pluginTypes.js";
import { SHELL_API_VERSION } from "./shellApi.js";
import { badge, button, card, dl, emptyState, link, note, outcomeTone, progress, setLoading, stat, table } from "./ui.js";
import { openDetail } from "./viewRecords.js";

export function createShellApi(): ShellApi {
  return Object.freeze({
    version: SHELL_API_VERSION,
    el,
    icon,
    ui: Object.freeze({ badge, button, card, dl, emptyState, link, note, progress, setLoading, stat, table }),
    format: Object.freeze({ addDays, formatDate, formatDateTime, formatHM, formatTime, isDate, isoWeek, plural }),
    openDetail,
    outcomeTone,
    recordsHash,
    formHash,
    formatHash,
  });
}

/**
 * The shell API version and its range check. Shared by the server (start-up refusal) and the page (the
 * bootstrap check). The range syntax is that of an addon's `apiVersion` (Conduit docs/ADDONS.md): an exact `X.Y.Z` requires this
 * version; `^0.Y.Z` requires the same minor and at least that patch. No older minor is listed as compatible.
 */
export const SHELL_API_VERSION = "0.1.0";

/** A plugin id; also the second segment of its asset routes `/plugins/<id>/<name>`. */
export const PLUGIN_ID = /^[a-z][a-z0-9-]{0,31}$/;

const EXACT = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const CARET = /^\^0\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** True when `range` is a string in the range syntax that this shell's version satisfies. */
export function supportsShellApi(range: unknown, version: string = SHELL_API_VERSION): boolean {
  if (typeof range !== "string") return false;
  const host = EXACT.exec(version);
  if (host === null) return false;
  if (EXACT.test(range)) return range === version;
  const caret = CARET.exec(range);
  if (caret === null) return false;
  return host[1] === "0" && host[2] === caret[1] && Number(host[3]) >= Number(caret[2]);
}

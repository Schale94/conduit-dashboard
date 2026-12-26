/**
 * The one shape of the page token and the remote token. No DOM and no Node API at load: the server (`config.ts`, which checks the
 * environment variable at start) and the page (`pairing.ts`, which checks the `#pair=` fragment) import the same constants, so a value the
 * server accepts is never silently dropped by the page. It lives under `src/client` because that is the one folder both builds
 * (`tsconfig.json` for the server, `tsconfig.client.json` for the page) can reach; the server already imports `pairing.ts` from there.
 */

/** The shortest page or remote token. */
export const REMOTE_TOKEN_MIN_LENGTH = 32;
/** The longest page or remote token. */
export const REMOTE_TOKEN_MAX_LENGTH = 256;
/** Printable ASCII without space (`!` to `~`), 32 to 256 characters: a valid header value and a safe fragment. */
export const REMOTE_TOKEN_SHAPE = new RegExp(`^[!-~]{${REMOTE_TOKEN_MIN_LENGTH},${REMOTE_TOKEN_MAX_LENGTH}}$`);

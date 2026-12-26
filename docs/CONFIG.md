# Configuration

The dashboard process has one config file, a small JSON document of four required keys and two optional keys (`pageTokenEnv`, the variable of the page token, and `remote`, for phone access). Everything else the process needs comes from Conduit (`dash_meta`) or is fixed in the code (see [Fixed values](#fixed-values-not-configurable)). Plugins are never configured here: an entry point chooses them in code ([PLUGINS.md](PLUGINS.md)).

Sources: `config/dashboard.config.schema.json`, `src/config.ts`, `src/run.ts`, `src/server.ts`, `src/index.ts`.

## Where the config is found

| Way | Example | Notes |
| --- | --- | --- |
| Argument `--config <path>` | `node dist/index.js --config "<path>\dashboard.config.json"` | Wins over the environment variable. The path may contain spaces if quoted. |
| Environment variable `CONDUIT_DASHBOARD_CONFIG` | `$env:CONDUIT_DASHBOARD_CONFIG = "<path>"` | Used when `--config` is not given. The name is fixed in the code. |

With neither, the process does not start: `conduit-dashboard: refusing to start: no config: pass --config <path> or set CONDUIT_DASHBOARD_CONFIG` on stderr, exit code 1. A file that cannot be read gives `the config file cannot be read` (same exit code). The file is read once, at start; to change a value, restart the process.

The file is UTF-8 JSON. One leading byte order mark is accepted (Windows PowerShell 5.1 writes one). A file in another encoding, or not JSON, gives `config is not valid JSON`.

## Keys

Four keys are required; `pageTokenEnv` and `remote` are optional (next sections). No other key is allowed, and no other key is allowed inside `remote`: the schema has `additionalProperties: false`, so a misspelt or extra key refuses the start with `config does not match dashboard.config.schema.json: <detail>`.

| Key | Type | Default | Required | Effect |
| --- | --- | --- | --- | --- |
| `version` | number, exactly `1` | none | yes | The config format version. Any other value is refused. |
| `port` | integer, 1024 to 65535 | none | yes | The TCP port the dashboard listens on. It binds `127.0.0.1` only (the address is not configurable). Open the page at `http://127.0.0.1:<port>/`. `http://localhost:<port>/` is answered too, but the page keeps no token there, so it cannot be paired and only points to the first address. Requests with any other `Host` header get 403 (except the Host of `remote`). If the port is taken, the process ends with Node's `EADDRINUSE` error and exit code 1. |
| `conduitUrl` | string | none | yes | Conduit's MCP endpoint. It must be exactly `http://127.0.0.1:<port>/mcp`: scheme `http`, host `127.0.0.1` (`localhost` is refused, because Conduit accepts only that Host), port 1 to 65535 except 80, path `/mcp`, no user name, password, query or fragment. Any other form gives `config does not match dashboard.config.schema.json: <detail>`; port 80 gives `conduitUrl must be http://127.0.0.1:<port>/mcp (loopback only)`; a port above 65535 gives `conduitUrl is not a URL`. |
| `tokenEnv` | string, `^[A-Z][A-Z0-9_]{0,63}$` | none | yes | The **name** of the environment variable that holds the dashboard client's token. The value is read once at start and sent only as `Authorization: Bearer ...` to Conduit. If the variable is unset or empty the process refuses to start with `environment variable <NAME> is not set`; only the name is ever printed. |
| `pageTokenEnv` | string, `^[A-Z][A-Z0-9_]{0,63}$` | `CONDUIT_DASHBOARD_PAGE_TOKEN` | no; default `CONDUIT_DASHBOARD_PAGE_TOKEN` | The **name** of the environment variable that holds the page token, which every non-GET request on `127.0.0.1` and `localhost` must carry. Only the key is optional: without a usable token in the variable the process refuses to start. It must differ from `tokenEnv`. See [below](#pagetokenenv-optional-the-page-token). |
| `remote` | object with `host` and `tokenEnv` | none (no extra Host) | no | One extra Host for phone access. See [below](#remote-optional-one-extra-host-for-phone-access). |

Example (`examples/dashboard.config.json`):

```json
{
  "version": 1,
  "port": 4791,
  "conduitUrl": "http://127.0.0.1:47615/mcp",
  "tokenEnv": "CONDUIT_TOKEN_DASHBOARD"
}
```

The token variables (the Conduit token and the page token) must be set in the terminal that starts the dashboard. Do not store them as user environment variables: every program you start could read them. How to keep and load them: [SETUP.md](SETUP.md#start).

## `pageTokenEnv` (optional): the page token

Every non-GET request on `127.0.0.1` and `localhost` needs the page token in the header `X-Conduit-Dash-Token`; without it, or with a wrong one, the answer is 401. A browser gets the token once, by pairing. How to create, load and pair: [SETUP.md](SETUP.md#page-token). What is checked on each request: [ARCHITECTURE.md](ARCHITECTURE.md#request-checks-every-request). What the token does and does not stop: [SECURITY.md](../SECURITY.md).

The key is needed only when the variable should have another name than `CONDUIT_DASHBOARD_PAGE_TOKEN`, for example when two dashboards are started from one environment:

```json
{
  "version": 1,
  "port": 4791,
  "conduitUrl": "http://127.0.0.1:47615/mcp",
  "tokenEnv": "CONDUIT_TOKEN_DASHBOARD",
  "pageTokenEnv": "MY_DASHBOARD_PAGE_TOKEN"
}
```

With this config the default variable is not looked at.

- The value must be **32 to 256 characters of printable ASCII without a space** (`!` to `~`), the same shape as the remote token, and **without `"`, `<`, `>` and the backtick**: a browser changes these four in a link, so it could never be paired. (For the remote token they are not refused, only advised against.) The block in [SETUP.md](SETUP.md#page-token) makes a valid value. Nothing is trimmed, so a trailing space or line break makes it invalid.
- It must differ from the Conduit token's value.
- It is read **once**, at start, after the Conduit token: with neither set, the message names the Conduit token's variable. To change it, load the new value in the terminal that starts the process and restart it; every browser on this computer must then be paired again.
- Unlike the remote token it is required: a missing or unusable value refuses the start. The messages are under [What is refused](#what-is-refused). They name the variable, never a value.
- With `--components` it is not read.

## `remote` (optional): one extra Host for phone access

Without `remote` the dashboard answers only `127.0.0.1:<port>` and `localhost:<port>`, and nothing in this section applies.

With `remote` the dashboard also answers one more Host, the `*.ts.net` name that `tailscale serve` shows for your computer inside your private tailnet, so that you can open the dashboard from your phone. The process still binds `127.0.0.1` only; `tailscale serve` runs outside it and forwards to that address. The extra Host has a token of its own, separate from the page token (the dashboard has no user login), and the page pairs a browser with that token once. How to set all of this up, step by step: [SETUP.md](SETUP.md#phone-access-remote-host). What is checked on each request: [ARCHITECTURE.md](ARCHITECTURE.md#the-remote-host). What it exposes and what guards it: [SECURITY.md](../SECURITY.md).

`remote` is an object with exactly two keys, both required. Any other key inside it, or a missing one, is refused with `config does not match dashboard.config.schema.json: <detail>`.

| Key | Type | Default | Required | Effect |
| --- | --- | --- | --- | --- |
| `remote.host` | string, at most 260 characters | none | yes (inside `remote`) | The `Host` header exactly as the browser sends it: `<label>.<label>[.<label>...].ts.net`, optionally followed by `:<port>` with a port from 1024 to 65535. A label is lower-case letters, digits and `-`, at most 63 characters, starting and ending with a letter or digit. At least two labels must come before `ts.net` (the computer name and the tailnet name). No wildcard, user name, scheme or path. The comparison with the request's `Host` header is exact: the same port, the same letters. Write the port: another service may already hold port 443 of the same name, so this dashboard is served on another HTTPS port such as 8443, and the browser then sends `Host: <name>:8443`. |
| `remote.tokenEnv` | string, `^[A-Z][A-Z0-9_]{0,63}$` | none | yes (inside `remote`) | The **name** of the environment variable that holds the remote token. It must differ from the top-level `tokenEnv` and from the page token's variable (`pageTokenEnv` or its default), and the **value** must differ from the Conduit token's and the page token's values too ([below](#the-remote-token)). The value must be 32 to 256 printable ASCII characters (`!` to `~`, no space). |

Examples (the names are synthetic):

```json
{
  "version": 1,
  "port": 4791,
  "conduitUrl": "http://127.0.0.1:47615/mcp",
  "tokenEnv": "CONDUIT_TOKEN_DASHBOARD",
  "remote": { "host": "dash.tail1234.ts.net:8443", "tokenEnv": "CONDUIT_DASHBOARD_REMOTE_TOKEN" }
}
```

Without a port (the browser sends `Host: dash.tail1234.ts.net`, which is the case for HTTPS on port 443):

```json
"remote": { "host": "dash.tail1234.ts.net", "tokenEnv": "CONDUIT_DASHBOARD_REMOTE_TOKEN" }
```

`examples/dashboard.config.json` has no `remote` key.

### What is refused

All of these refuse the start (stderr `conduit-dashboard: refusing to start: <reason>`, exit code 1). The table covers both optional keys, `pageTokenEnv` and `remote`. The config is checked before any token is looked at.

| Config or variable | Message |
| --- | --- |
| `remote.host` with a port below 1024 (also an explicit `:443`: to mean 443 leave the port out) or above 65535, a leading zero in the port, a wildcard (`*.ts.net`), a name that does not end in `.ts.net`, only one label before `ts.net`, an upper-case letter, a user name (`user@...`), a path, a scheme, or any other character outside the pattern | `config does not match dashboard.config.schema.json: <detail>` (the detail is the schema validator's text; the exact wording is not fixed by this project) |
| `remote` with a missing key, an extra key, or `remote.tokenEnv` that does not match the variable-name pattern | the same message |
| `remote.tokenEnv` equal to `tokenEnv` | `remote.tokenEnv must differ from tokenEnv: the remote token is not the Conduit token` |
| `remote.tokenEnv` equal to `pageTokenEnv`, or to `CONDUIT_DASHBOARD_PAGE_TOKEN` when `pageTokenEnv` is absent | `remote.tokenEnv must differ from pageTokenEnv: the remote token is not the page token` |
| `pageTokenEnv` that does not match the variable-name pattern | `config does not match dashboard.config.schema.json: <detail>` |
| `pageTokenEnv` equal to `tokenEnv`, or `tokenEnv` equal to `CONDUIT_DASHBOARD_PAGE_TOKEN` when `pageTokenEnv` is absent | `pageTokenEnv must differ from tokenEnv: the page token is not the Conduit token` |
| The page token's variable is not set or empty | `environment variable <NAME> is not set: it holds the page token (docs/SETUP.md, "Page token")` |
| The page token has fewer than 32 characters | `environment variable <NAME> is not a valid page token (too-short): use 32 to 256 printable ASCII characters without a space` |
| The page token has a character outside `!` to `~`, or more than 256 characters | `environment variable <NAME> is not a valid page token (bad-shape): use 32 to 256 printable ASCII characters without a space` |
| The page token has a `"`, `<`, `>` or backtick | ``environment variable <NAME> is not a valid page token: a browser changes the characters ", <, > and ` in a link, so use a value without them`` |
| The page token has the same value as the Conduit token | `environment variable <NAME> holds the Conduit token: the page token must be a different value` |

The names of the variables are compared at config time, the values later, when the tokens have been read. A page token equal to the Conduit token refuses the start (last row). A remote token equal to one of the other two does not: the remote Host stays off, see [The remote token](#the-remote-token).

### The remote token

The variable named by `remote.tokenEnv` is read **once**, at start, together with the other start-up checks.

- It must be set, not empty, **32 to 256 characters** of **printable ASCII without a space** (`!` to `~`; the one shape `REMOTE_TOKEN_SHAPE` with `REMOTE_TOKEN_MIN_LENGTH` 32 and `REMOTE_TOKEN_MAX_LENGTH` 256 in `src/client/tokenShape.ts`) and **different from the Conduit token and from the page token**. The value is used as it is: nothing is trimmed, so a trailing space or line break is part of it and makes the value `bad-shape`. The same constants are used by the page when it takes the `#pair=` fragment, so a value the server accepts is never silently dropped by the page. A hex or base64url value is safe (why: [SETUP.md](SETUP.md#phone-access-remote-host)). `REMOTE_TOKEN_MIN_LENGTH` is still re-exported from `src/config.ts`.
- A missing, empty, too short or badly shaped variable, or a value equal to the Conduit token or the page token, is **not** a start-up error. The remote Host simply stays off: every request to it gets 403, exactly like a request with an unknown Host. The dashboard on `127.0.0.1` is not affected; it keeps asking for the page token. The process writes one log line with the reason and the variable's name, never a value:

```text
{"t":"<ISO time>","event":"remote_disabled","reason":"too-short","variable":"CONDUIT_DASHBOARD_REMOTE_TOKEN"}
```

| Field | Value |
| --- | --- |
| `reason` | `not-set` (the variable does not exist in the process's environment), `empty` (it exists and is the empty string), `too-short` (fewer than 32 characters), `bad-shape` (32 or more characters, but a character outside `!` to `~`, such as a space, a tab, a line break or a non-ASCII character, or more than 256 characters; checked after `too-short`), `same-as-conduit` (the value is exactly the Conduit token's value) or `same-as-page` (the value is exactly the page token's value) |
| `variable` | the value of `remote.tokenEnv` (the name; for `same-as-conduit` and `same-as-page` too, never a value) |

The line is written once, before `listening`. To turn the remote Host on, set a proper value in the terminal that starts the dashboard and restart; the value is not read again while the process runs.

**The tokens must differ (`same-as-conduit`, `same-as-page`).** The pairing link carries the remote token to your phone. If that value were also the Conduit token (the one in `tokenEnv`), the phone would hold a credential with which Conduit itself could be reached, not only this dashboard. If it were also the page token, a lost phone would mean a new pairing of the browsers on this computer too. So after the variables have been read, the process compares the remote token with each of the other two for plain string equality inside the process (`src/run.ts`; no value is printed, logged or returned). When it equals one of them:

- the remote Host stays off exactly as for a missing variable: every request to it gets 403 (reason `host`, like an unknown Host), also with the shared value as the token;
- the dashboard on `127.0.0.1` works, with the page token;
- the start is **not** refused; one line is written, before `listening`, with the reason `same-as-conduit` or `same-as-page`:

```text
{"t":"<ISO time>","event":"remote_disabled","reason":"same-as-conduit","variable":"CONDUIT_DASHBOARD_REMOTE_TOKEN"}
```

The check comes after `resolveRemoteToken`, which has four reasons (`not-set`, `empty`, `too-short`, `bad-shape`); `same-as-conduit` and `same-as-page` are added only where the event is written. When the variable is unusable for one of those four reasons, only that reason is logged (the equality check is not reached). To fix `same-as-conduit` or `same-as-page`, give the variable named by `remote.tokenEnv` its own random value and restart (how: [SETUP.md](SETUP.md#2-set-the-token-variable)). Two different values of the same length are fine.

- The token of a request is compared with `crypto.timingSafeEqual`. It never appears in a log line, an error message, a response or a page (a test scans for it).
- With `--components` (the component sheet) `remote` is ignored: that mode reads only `port`.

## `--components`

`node dist/index.js --components --config "<path>"` starts the component sheet instead of the dashboard. It reads **only** `port`; the other keys may be missing or invalid, and no token (neither the Conduit token nor the page token) and no Conduit is needed. A missing or bad port gives `config needs an integer port between 1024 and 65535`. The sheet serves `/` and `/components` and no API (`POST /api/...` is 404).

## Command-line arguments of the process

| Argument | Meaning |
| --- | --- |
| `--config <path>` | The config file (above). If it is the last argument with no value, it counts as not given. |
| `--components` | Start the component sheet (above). |

Other arguments are ignored. The library entry (`runDashboard`) also accepts a `portOverride` that is not settable from the command line (used by tests, where `0` means any free port).

## Environment variables

| Name | Who reads it | Meaning |
| --- | --- | --- |
| `CONDUIT_DASHBOARD_CONFIG` | the process, and `npm run test:contract` | Path of the config file. |
| the one named by `tokenEnv` (for example `CONDUIT_TOKEN_DASHBOARD`) | the process, and `npm run test:contract` | The dashboard client's token (the Conduit token). |
| `CONDUIT_DASHBOARD_PAGE_TOKEN`, or the one named by `pageTokenEnv` | the process only | The page token: 32 to 256 printable ASCII characters (no space, `"`, `<`, `>` or backtick) and a value different from the Conduit token's; otherwise the process does not start ([above](#pagetokenenv-optional-the-page-token)). Not used by `--components` and not by the contract test. |
| the one named by `remote.tokenEnv` (for example `CONDUIT_DASHBOARD_REMOTE_TOKEN`); only when `remote` is configured | the process only | The remote token: 32 to 256 printable ASCII characters (no space) and a value different from the Conduit token's and the page token's; otherwise the remote Host stays off ([above](#the-remote-token)). Not used by the contract test. |

Test tooling uses two more variables of its own (`CONDUIT_DASHBOARD_PREVIEW_TOKEN` in `src/test/devServer.ts`, `CONDUIT_DASHBOARD_PACK_CHECK_TOKEN` in `scripts/pack-check.mjs`); both hold synthetic values written in the code and are not for you to set. The same two programs, and the browser tests (`playwright.config.ts`), also give the dashboard they start a synthetic page token in `CONDUIT_DASHBOARD_PAGE_TOKEN`; a value you have set in that variable is not used by them. `E2E_PORT` is for you to set: the port of the browser tests (default 4793).

## The config schema

`config/dashboard.config.schema.json` is JSON Schema draft 2020-12 and part of the program: the process loads it as a JSON module (not through its file interface) and validates with the MCP SDK's bundled validator. The schema is also shipped in the package (`files` in `package.json`). `conduitUrl` is checked twice: by the schema's pattern and then by `checkConduitUrl` in `src/config.ts`.

## Fixed values (not configurable)

These are constants in the code. They are listed so that nobody searches the config for them.

| Value | Where | Meaning |
| --- | --- | --- |
| Bind address `127.0.0.1` | `src/server.ts` | The server never listens on another address. |
| Request body limit 1 MiB (`MAX_BODY_BYTES`) | `src/client/api.ts`, used by `src/server.ts` | A larger `POST` gets 413. The page checks the size of an upload before sending. |
| Page call timeout 10 s | `src/client/api.ts` | A call with no answer in time is `UNAVAILABLE`, or, for calls that ask for a local timeout (addon and job calls), the page's own `TIMEOUT`. |
| Long MCP timeout 310 s | `src/sdkSession.ts` | Only for the tools `task` and `dash_addon_input` between the process and Conduit. Every other tool uses the MCP SDK's default request timeout of 60 s (`DEFAULT_REQUEST_TIMEOUT_MSEC` in the installed SDK 2.4.0). |
| Session end limit 2 s (`END_SESSION_MS`) | `src/sdkSession.ts` | How long the process waits for Conduit's answer when it ends a session (HTTP `DELETE`), after a lost connection, after a connect attempt that fails once the session is open, or at stop. Stopping the process can therefore take up to 2 s. |
| Reconnect backoff 1 s doubling to 30 s | `src/mcpClient.ts` | Process to Conduit. "Retry" in the page resets it to 1 s. |
| Page poll 5 s | `src/client/app.ts` | While the page shows the "not reachable" banner it asks `dash_meta` every 5 s. |
| Records page size 50 | `src/client/records.ts` | Rows per page of a Records view. |
| MCP client name `conduit-dashboard`, version `0.0.0` | `src/lib.ts` | What the process announces to Conduit. |
| Shape of the page token and the remote token: minimum 32 (`REMOTE_TOKEN_MIN_LENGTH`), maximum 256 (`REMOTE_TOKEN_MAX_LENGTH`), printable ASCII without space (`REMOTE_TOKEN_SHAPE`) | `src/client/tokenShape.ts` (`REMOTE_TOKEN_MIN_LENGTH` is re-exported from `src/config.ts`) | The one shape of both values; `resolvePageToken` in `config.ts` also refuses `"`, `<`, `>` and the backtick. `config.ts` (`resolveRemoteToken`, which `resolvePageToken` uses too) and `pairing.ts` (`takePairing`) import it. It lives under `src/client` because that is the one folder both builds (`tsconfig.json` for the server, `tsconfig.client.json` for the page) reach; it has no DOM and no Node API at load. |
| Token header `X-Conduit-Dash-Token` (page token and remote token), pairing key `conduit-dashboard.pairing`, pairing fragment `#pair=` | `src/client/pairing.ts` | See [ARCHITECTURE.md](ARCHITECTURE.md#pairing-in-the-page). |
| Theme key `conduit-dashboard.theme` | `src/client/themeSwitch.ts`, `src/client/theme.ts` | The value the page keeps in the browser's `localStorage` for the theme (`dark` or `light`; absent means follow the system). The page also keeps the pairing token under another key (see above), on `http://127.0.0.1:<port>` and on the remote origin; on `localhost` and `[::1]` nothing of a pairing is stored. |

# Architecture

How the dashboard is built, as the code is. Facts here come from `src/`; each section names its files.

## In one picture

```text
 browser page  --- HTTP, 127.0.0.1 only --->  dashboard process  --- MCP over HTTP, 127.0.0.1 --->  Conduit
 (dist/public)  <--------------------------   (dist/*.js, Node)    <---------------------------     (/mcp)
  app.js, plugins                              serves assets, proxies        one session, own token
  state in memory + URL hash                   POST /api/<tool>              dash_meta, dash_records, ...
```

- The **process** has three jobs: serve the built page and its assets, proxy a fixed set of tools from the page to Conduit, and keep one MCP session to Conduit alive (reconnecting when it breaks). It holds the Conduit token; the page never sees it. The page proves itself with another token, the page token ([request checks](#request-checks-every-request)).
- The **page** is vanilla TypeScript compiled to ES modules, with no framework and no bundler. It draws every view from `dash_meta` and the other tool answers.
- **Conduit** is the only source of data. The dashboard stores nothing.

The same process can start in two modes (`ServeMode`, `src/assets.ts`):

| Mode | Started by | Serves | API | Token and Conduit |
| --- | --- | --- | --- | --- |
| `app` | `node dist/index.js --config ...` | `/` (the dashboard), its modules, plugin files | `POST /api/<tool>` | required (the Conduit token and the page token) |
| `sheet` | `node dist/index.js --components --config ...` | `/` and `/components` (the component sheet) | none (404) | not used |

## Server modules (`src/`)

| File | Responsibility |
| --- | --- |
| `index.ts` | The CLI of the package. Calls `runDashboard` with `productionDeps()`, `process.argv`, `process.env` and **no plugins**. On a refused start prints `conduit-dashboard: refusing to start: <reason>` to stderr and sets exit code 1; on success stops cleanly on SIGINT and SIGTERM (exit code 0; up to 2 s when Conduit does not answer the end of the session). |
| `lib.ts` | The package entry (`import ... from "conduit-dashboard"`): exports `runDashboard`, `productionDeps`, `SHELL_API_VERSION`, `DASHBOARD_VERSION` and the plugin types. No side effects on import. `productionDeps()` wires the real files, the real MCP SDK session factory and a stdout logger. |
| `run.ts` | Start-up order: read config, (components: serve the sheet and stop here), validate config, resolve the Conduit token, resolve the page token (a missing or unusable one refuses the start), check the plugins, read the remote token if `remote` is configured (and log `remote_disabled` when it cannot be used or equals the Conduit token or the page token), create `ConduitClient`, start the HTTP server, begin the first connect in the background. Every outside effect (files, sessions, logger, timer) is passed in, so tests run it in-process. Returns `{ ok: true, server, client, stop() }` or `{ ok: false, error }`. `stop()` closes the HTTP server, then the `ConduitClient`, which ends the session at Conduit ([below](#flow-connect-and-reconnect-mcpclientts-sdksessionts)). |
| `config.ts` | Parses and validates the config (schema plus the loopback check of `conduitUrl`), reads the Conduit token from the variable the config names, reads the required page token (`resolvePageToken`: the variable of `pageTokenEnv` or the default `CONDUIT_DASHBOARD_PAGE_TOKEN`), reads the optional remote token (`resolveRemoteToken`, which returns a reason code, never a value), parses `port` alone for `--components`. See [CONFIG.md](CONFIG.md). |
| `server.ts` | The HTTP server (Node `http`, no framework): Host, Origin and Content-Type checks, the token check of every non-GET request in app mode (`startServer` throws `app mode needs a page token` without one), the 1 MiB body limit, security headers, asset and plugin routes, and the `POST /api/<tool>` hand-off. `startServer` returns a `RunningServer`: `address` and `port` as the socket reports them after binding (`address` is `127.0.0.1`), and `close()`. The `listening` log line shows the same address. |
| `api.ts` | The proxy rules: which tool names are routes, what arguments an addon call may carry, plugin availability, the error marking and the response headers. See [the API](#the-api-the-process-serves). |
| `mcpClient.ts` | `ConduitClient`: the one session to Conduit, its state (`starting`, `ready`, `unavailable`, `no-dashboard`), the latest `dash_meta`, the session's tool list, reconnect with backoff. |
| `sdkSession.ts` | The real session factory over the MCP SDK client (`@modelcontextprotocol/client`, Streamable HTTP). Puts the token in the `Authorization` header only, classifies SDK errors, reads Conduit's answer (one text block of JSON; `isError` means `{ code, message, details? }`). Closing a session first ends it at Conduit (HTTP `DELETE`, at most 2 s). |
| `assets.ts` | The shape of `assets.json` and `assetTable()`, which turns it into a path lookup for one mode. |
| `dashboardFiles.ts` | The interface `DashboardFiles` (`readConfig`, `readAsset`, `readPluginFile`) and the flat asset-name pattern. |
| `files.ts` | The one implementation of `DashboardFiles`, and the only process module that imports `node:fs`. Reads the config, the built assets from `dist/public/` and plugin files (only if the real path lies inside the plugin's folder). |
| `dashboardPlugins.ts` | The server side of plugins: the `DashboardPlugin` descriptor, the start-up checks, the plugin route table, and the generated `/plugins.js`. |
| `log.ts` | The logger: one JSON line per event to stdout. |
| `spike.ts` | A manual probe of the SDK client (`node dist/spike.js --url ... --token-env ...`): connects, calls `ping` once, prints the result. Not used by the dashboard and not in the package. See [SCRIPTS.md](SCRIPTS.md#distspikejs). |
| `build/assets.ts`, `build/assetStep.ts` | The asset build step: copy `public/` into `dist/public/` and write `assets.json`. Run by `npm run build`, never by the process. |

A few pure modules of `src/client/` (`api.ts` for `MAX_BODY_BYTES`, `pairing.ts` for the token header name, `types.ts`, `shellApi.ts`) are imported by the process as well; they have no DOM dependency. A test (`boundary.test.ts`) keeps the process's import graph to its own modules, `node:` built-ins and the SDK client, and keeps `node:fs` confined to `files.ts`.

## Browser modules (`src/client/`)

Built to `dist/public/` as flat ES modules. `app.ts` is the page's entry (`/app.js`); `components.ts` is the component sheet's (`/components.js`); `theme.ts` is a classic script (`/theme.js`).

| File | Responsibility |
| --- | --- |
| `app.ts` | The page: layout shell, hash router, connection banners and recovery, navigation, plugin boot. `boot(plugins)` at the end of the module first takes a pairing fragment (`takePairing`), then installs the plugins, then `start()` draws the first view. The `hashchange` listener first calls `pairOnHashChange`, so a `#pair=` fragment opened in an already open tab is taken before the route is parsed. On a new page it moves focus to the content region; on a change inside the same page it renders through `focusKeeper` so keyboard focus stays on the sort or pager control ([below](#keyboard-focus-after-sort-and-paging)). |
| `api.ts` | `callTool`: `POST /api/<tool>` with a 10 s timeout; reads the answer, the error marker and the three `x-dashboard-*` headers; adds the pairing header when the page has a token, sends a call once more when a 401 leaves another token to try, and otherwise turns the 401 into the page's own `UNPAIRED` code ([pairing](#pairing-in-the-page)). |
| `tokenShape.ts` | The one shape of the page token and the remote token: `REMOTE_TOKEN_MIN_LENGTH` (32), `REMOTE_TOKEN_MAX_LENGTH` (256) and `REMOTE_TOKEN_SHAPE` (`^[!-~]{32,256}$`). No DOM and no Node API at load. Imported by `config.ts` (server, `resolveRemoteToken` and `resolvePageToken`) and `pairing.ts` (page, `takePairing`), so both sides accept exactly the same values. It sits under `src/client` because that is the one folder both builds (`tsconfig.json` and `tsconfig.client.json`) can reach. |
| `pairing.ts` | Pairing of a browser with the dashboard, on `127.0.0.1` and on the remote Host: `isTokenOrigin` (does this address keep and send a token; false on `localhost`, `[::1]` and without a hostname), `takePairing` (takes the `#pair=` fragment: always removed from the address bar, stored only on a token origin, only with the token shape and only when no other token is stored; returns whether it stored), `pairOnHashChange` (the same step for an open tab), `pairingHeaders` (the token header), `retryAfter401` (what to do after a 401), `unpairedText` (what the page tells the user), and the unpaired flag (`isUnpaired`, `markUnpaired`, `clearUnpaired`). No DOM at module load, so the server and the tests import it. |
| `connection.ts` | The page's connection state (banner, recovery, "config changed"), kept apart from the DOM. |
| `focusKeep.ts` | Keyboard focus across a re-render inside the same page: `FOCUS_ATTR` (`data-focus-key`), `focusKeyOf` (the key of the focused control), `restoreFocus` (focus the control with the same key, else one of its group, else the content region) and `focusKeeper` (one per content region; `change(rerender)` and `newPage()`). No DOM at module load and no timers; it uses only a few methods of the document and elements (`FocusDoc`, `FocusEl`, `FocusRoot`), so the tests drive it with a stand-in DOM. ([details](#keyboard-focus-after-sort-and-paging)) |
| `hash.ts` | The URL hash grammar: `parseHash` (total: any input gives a route), `formatHash`, screen registration for plugins. |
| `pluginTypes.ts` | Types only: the plugin contract (`DashboardClientPlugin`, `Registration`, `ShellApi`, `ViewContext`, ...). Published as `conduit-dashboard/client-types`. |
| `pluginBoot.ts`, `pluginState.ts`, `plugins.ts` | Installing plugins, judging which are visible, and the public build's empty plugin list. |
| `shellApi.ts`, `shellApiImpl.ts` | The shell API version and range check, and the frozen `ShellApi` object each plugin's `install` receives. |
| `context.ts` | `AppContext`: the view context of the shell's own views (the plugin `ViewContext` plus `preset` and `replace`). |
| `viewHome.ts` | Home: `status`, counts per kind, today's latest calls, plugin sections. |
| `viewRecords.ts`, `records.ts` | Records: the table view and its pure model (columns, typed filters, sort, `dash_records` arguments, paging); the detail panel. `records.ts` holds the default-column rule: `defaultColumns(kind)` (`id` plus the top-level scalars in schema order, at most `MAX_DEFAULT_COLUMNS` = 12 columns) and `columnsOf(kind, columns)` (a template's list as given, else the default); see [Flow: Records](#flow-records-load-sort-page). |
| `viewForm.ts`, `forms.ts` | Write forms and their pure model (fields from the tool's input schema, request key, `expectedHash`, error-to-field mapping). `forms.ts` decides what an edit sends; `viewForm.ts` picks the control for a text with a line break and stops a submit with a date or number the browser cannot read ([details](#flow-write-actions-viewformts-formsts)). |
| `viewAddon.ts`, `addons.ts`, `addonDisplay.ts` | Addon report and upload views: the view model (controls, `task` arguments, JSON pointers, formats), the drawing and the result display. |
| `viewJobs.ts`, `jobs.ts` | The job page of an addon (drafts, estimate, confirm, check) and its model. |
| `schema.ts` | Fields of a JSON Schema object, as forms and tables need them. |
| `types.ts` | The shapes of Conduit's dashboard tools as the page reads them (`Meta`, `MetaKind`, addon views, jobs). Core fields only. |
| `ui.ts` | The components (button, card, table, badge, banner, side panel, toasts, ...). Each builds nodes with the element helper. `table()` gives each sort button `data-focus-key="sort:<column key>"` and `pager()` gives its buttons `pager:prev` and `pager:next`. |
| `el.ts`, `dom.ts`, `icons.ts` | The element helper (no HTML string is ever parsed), its binding to the page's `document`, and the SVG icon paths. |
| `format.ts` | Dates (`dd.mm.yyyy`), times, plurals, ISO weeks; pure. |
| `theme.ts`, `themeSwitch.ts` | The theme: system, dark, light (the colours themselves are in `public/app.css`). `theme.ts` is the classic script `/theme.js` that sets `data-theme` before the first paint; `themeSwitch.ts` is the radio group in the sidebar and `applyTheme`, which changes the attribute through `withThemeFade` and stores the choice ([details](#theme-switch-and-its-cross-fade)). |
| `themeFade.ts` | The cross-fade of a theme switch: `withThemeFade(doc, reducedMotion, update)` runs the change inside one view transition (`document.startViewTransition`) when the browser has the API and motion is allowed, otherwise at once; returns `"faded"` or `"instant"`. No DOM at module load (it takes the document as an argument), so the tests import it in Node; `themeSwitch.ts` cannot be, because it imports `dom.ts`. ([details](#theme-switch-and-its-cross-fade)) |
| `components.ts` | The component sheet. |

`public/` holds `index.html`, `components.html` and `app.css`.

## Build and output

`npm run build` (see [SCRIPTS.md](SCRIPTS.md)) runs four steps: delete `dist/`; `tsc -p tsconfig.json` (everything under `src/` to `dist/`, as Node ES modules with declarations); `tsc -p tsconfig.client.json` (`src/client/` again, as browser modules, to `dist/public/`); `node dist/build/assets.js` (copies `public/` into `dist/public/` and writes `dist/public/assets.json`).

`assets.json` is the fixed list of what the server may serve: each entry has `path` (the request path), `name` (the file in `dist/public/`), `type` (Content-Type) and `modes`. `/` and `app.js` are app mode only; `/`, `/components` and `components.js` are sheet mode only; every other file (`app.css`, `theme.js` and the shared modules) is served in both. A request path is looked up as it arrives (no decoding, no joining to a folder); anything not in the list is 404. The server reads the list once at start and refuses to start without it (`dist/public/assets.json is missing: run npm run build`).

`npm run build:probe` builds the synthetic test plugin into `dist/test-probe/`; only tests and the preview server use it.

## The API the process serves

Only in app mode. The browser calls `POST /api/<tool>` with a JSON object of the tool's arguments as the body. `<tool>` must match `^[a-z][a-z0-9_]{0,63}$`.

### Request checks (every request)

1. `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, or, only when `remote` is configured and its token is usable, exactly `remote.host`; otherwise 403 and the log event `request_rejected` (reason `host`).
2. A non-GET request must have `Origin` equal to `http://<Host>` and a JSON `Content-Type`; otherwise 403 (reason `origin-or-content-type`). On the remote Host the `Origin` is `https://<Host>` ([below](#the-remote-host)).
3. In app mode a non-GET request, on every Host, must carry a token in the header `X-Conduit-Dash-Token`: the page token on `127.0.0.1` and `localhost`, the remote token on the remote Host. Missing or wrong is 401 (reason `page-token` or `remote-token`). It is checked before the body is read and before the route, so an unknown path or method without the token is 401 too. A `GET` needs no token: it returns only the page's own files and those of plugins, no records.
4. The body is at most 1 MiB; otherwise 413 and the connection is closed (reason `body-size`).
5. Every response carries the security headers (`x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer` and a Content Security Policy that limits scripts, styles and connections to the same origin; images may also be `data:` and `blob:`), and `cache-control: no-store`. There are no CORS headers. The reasons are in [SECURITY.md](../SECURITY.md).
6. `GET` serves assets (and plugin files); `POST` outside `/api/` and any other method is 404.

**Every Host needs a token.** The Host header is chosen by the client, so it only selects the token (remote token or page token) and the scheme of `Origin`. It never switches the check off. A proxy such as `tailscale serve` can bring in a request that names a loopback Host; such a request needs the page token, and forwarding headers are not looked at.

### The remote Host

Only in app mode, only when the config has `remote` and the variable named by `remote.tokenEnv` holds a token of the one remote token shape (printable ASCII `!` to `~` without space, 32 to 256 characters) that is not the value of the Conduit token or of the page token (otherwise the Host is off, and a request with it is 403 with reason `host`, like any unknown Host). Setup: [SETUP.md](SETUP.md#phone-access-remote-host); config: [CONFIG.md](CONFIG.md#remote-optional-one-extra-host-for-phone-access). The process still listens on `127.0.0.1`; the remote Host name arrives through `tailscale serve`, which is outside this process.

Checks on a request whose `Host` equals `remote.host` exactly (string comparison, port included), in this order:

| Step | Rule | Failure | Log (`request_rejected`) |
| --- | --- | --- | --- |
| Host | exactly `remote.host`; every other Host is judged by the loopback rule | 403 | `host` |
| GET | assets, `/plugins.js` and plugin files are served **without** a token: the page must load before it can be paired, and they hold no record data (the same as on loopback) | none | none |
| Origin and Content-Type (every non-GET) | `Origin` exactly `https://<remote.host>` (not `http://`), and a JSON `Content-Type` | 403 | `remote-origin` |
| Token (every non-GET) | the header `X-Conduit-Dash-Token` is present and equal to the remote token (the page token is a wrong token here) | 401 | `remote-token` |
| Body limit and routes | as on loopback (1 MiB: 413; routes and the API: [above](#which-tools-are-routes)) | 413 and so on | `body-size` and so on |

The first three points hold for the page token on loopback as well.

- **403 before 401.** The Origin and Content-Type check comes first. A request with the wrong Origin gets 403 even with a right token; a request with the right Origin and no or a wrong token gets 401. The token is checked before the body is read, so an unauthenticated request cannot make the server read a large body.
- **Constant time.** The header value and the token are compared as UTF-8 buffers with `crypto.timingSafeEqual` when their lengths are equal; a length difference is a plain mismatch (`tokenMatches` in `src/server.ts`). A header value that is not a single string is a mismatch.
- **Nothing secret in the log.** A log line has the reason and the status only; no header value, no Host, no Origin.
- **Where the token is read.** `src/run.ts` reads the variable once at start (`resolveRemoteToken` in `src/config.ts`) and passes the value to `startServer` as `remote: { host, token }`. When it cannot be used (reasons `not-set`, `empty`, `too-short`, `bad-shape`), the process logs `remote_disabled` and passes `token: null`, which turns the Host off. When it resolves but its value equals the Conduit token's value (plain string equality in `run.ts`; neither value is printed or logged), the process does the same with the reason `same-as-conduit`: the pairing link carries the remote token, so a phone must never hold the Conduit token. A value equal to the page token's gives `same-as-page`: with a shared value a lost phone would mean a new pairing of the browsers on the computer too. The page token is read in the same file, before the plugins are checked, by `resolvePageToken`, and passed as `pageToken`; it is required, so an unusable one refuses the start instead. The remote token lives only in the process's memory; it is never sent to the page (the page gets it only from the pairing link you build yourself).
- **Component sheet.** In `--components` mode the remote Host is never served.

### Pairing in the page

Source: `src/client/pairing.ts`, used by `src/client/api.ts` and `src/client/app.ts`.

The page is paired per origin: `http://127.0.0.1:<port>` with the page token, `https://<remote.host>` with the remote token. `isTokenOrigin(env)` is true for these addresses. **The page keeps no token on `localhost` and `[::1]`**: another program can listen on the IPv6 address of `localhost` and would get it. An empty hostname (a window without a location) is no token origin either.

1. `boot()` calls `takePairing` first (and the `hashchange` listener calls `pairOnHashChange`, see step 6), before the first route is parsed and before any call. A fragment `#pair=<token>` is removed from the address bar with `history.replaceState` at once on **every** origin (path and query stay; the fragment goes). On a token origin it is stored in `localStorage` under the key `conduit-dashboard.pairing`, when it matches `REMOTE_TOKEN_SHAPE` (32 to 256 printable ASCII characters, no space) and no other token is stored. **A pairing link never replaces a stored token that still works: the new token waits and is used only after the server refused the stored one.** (Any web page can open this address with any fragment, so a link alone must not unpair the browser.) The waiting token is a module variable, so it is gone when the page is closed or reloaded. `takePairing` returns `true` only when it stored a value. Another fragment (a route such as `#/home`) is left alone. If storage is blocked, nothing is stored and the page stays unpaired.
2. `callTool` adds the header `X-Conduit-Dash-Token` with the stored value on every `POST /api/<tool>` made from a token origin. On `localhost`, on `[::1]` and without a stored value it adds nothing, and the server answers 401.
3. After a **401** on a token origin, `callTool` asks `retryAfter401`. If the stored token is no longer the one this call sent (another call or another tab replaced it), or a token from a link is waiting (it is stored now), the same call is sent again with that token. This is safe also for a write or a paid start, because a call that got 401 never reached Conduit. Otherwise the stored key is removed, the page is marked as unpaired and the call returns the page's own error code `UNPAIRED` ("This browser is not paired: open the pairing link"). On `localhost` and `[::1]` a 401 gives `UNPAIRED` at once and leaves the storage alone. The server never sends that code: it is made in the page from the 401. It is not `UNAVAILABLE`: there is no "not reachable" banner, no Retry and no polling for it.
4. The page shows **one line** for it ([VIEWS.md](VIEWS.md#connection-states)): a warning banner once the page is drawn, or, before the first answer, the empty state "This browser is not paired" on the "No connection" screen. The text comes from `unpairedText`: open the pairing link (on `127.0.0.1` it says that the command `pair` of conduit-assistant opens the link, for a dashboard set up with it, and otherwise names the section "Pair a browser" of SETUP.md; on the remote Host it names only "Phone access (remote Host)"); or, on `localhost` and `[::1]`, open `http://127.0.0.1:<port>/` instead; or, when `localStorage` is blocked, that this browser cannot be paired. The state ends when a link is stored in this page (step 6) or with the next successful answer (`noteResult` in `app.ts`), for example after the browser was paired in another tab.
5. The dashboard never builds, stores or shows the pairing link, and the token never appears in a page, a response or a log line.
6. **Pairing in an already open tab.** Opening the link in a tab where the page is loaded changes only the fragment: no reload, no `boot`. The `hashchange` listener in `start()` therefore calls `pairOnHashChange(browserEnv(), onPaired)` first, before `render()` and before the route is parsed. It runs `takePairing`; when that stored a value (also when it equals the stored one) it calls `clearUnpaired()` (the page's unpaired flag from an earlier 401 goes) and then `onPaired`, which redraws the banners ("This browser is not paired." goes) and, when `dash_meta` is already loaded, runs the same `recover(false)` a reconnect runs, so `dash_meta` and the visible data are fetched again with the new token header. When no meta is loaded yet, `render()` does that recovery itself. The fragment never reaches `parseHash`: the address has no fragment afterwards, so the page is Home. A bad-shape value, `localhost`, `[::1]`, an empty hostname or blocked storage store nothing: the fragment is still removed, the page stays as it was and `onPaired` is not called. The same holds for a value that waits behind another stored token; it is tried when a call gets 401. A fragment that is not `#pair=` is ignored by this step.

### Which tools are routes

`handleApi` in `src/api.ts` answers 404 (an unknown route, with no MCP call) for any tool not in this table.

| Tool | Route exists when | Notes |
| --- | --- | --- |
| `dash_meta`, `dash_calls`, `status` | always | Core reads. |
| `dash_records`, `get` | the latest `dash_meta` lists at least one kind (or no `dash_meta` is known yet: the call then answers `UNAVAILABLE`) | A Conduit without kinds has no records to show; both are 404 without an MCP call. |
| `add_<noun>`, `edit_<noun>`, `close_<noun>` | the latest `dash_meta` lists them in `kinds[].write` (`noun` plus `tools`) | Before the first `dash_meta`, any name of this shape answers `UNAVAILABLE`. |
| `task`, `task_help`, `dash_addon_jobs`, `dash_addon_input` | always a route, but see the argument rules | Before the first `dash_meta`: 503 `UNAVAILABLE`. |
| a plugin's read tools | the plugin registered them | See [PLUGINS.md](PLUGINS.md). |

### Addon argument rules

An addon call is forwarded only if the latest `dash_meta` authorises it; otherwise the answer is the neutral `200 { error: { code: "INVALID_REQUEST", message: "unknown or not allowed action" } }` and Conduit is not called.

- `task`: keys `addon`, `action`, `args` only (plus `requestKey` for a keyed job call); `task_help`: `addon`, `action`; `dash_addon_jobs`: `addon`, `state`, `limit`; `dash_addon_input`: `addon`, `requestKey`. Any other key (such as `session`) is refused.
- A report or upload call must name an `addon` and an `action` that one of that addon's `report` or `upload` views names.
- A job call needs a `jobs` view for the addon. `dash_addon_jobs` takes an optional `state` of the known job states and a `limit` of 1 to 200. `dash_addon_input` and keyed `task` calls need a `requestKey` of 8 to 64 characters of letters, digits, `.`, `_`, `-`; a keyed `task` is either the view's check action with no arguments, or the view's start action with exactly one argument `decision` of `start` or `discard`. `task_help` for the jobs view's draft, start and check actions is allowed.

### Answers

| Case | Status | Body | Headers |
| --- | --- | --- | --- |
| A tool answered | 200 | the tool's JSON, unchanged | `x-dashboard-config-hash` (when known), `x-dashboard-plugins` (while a ready session exists) |
| Conduit answered with an error | 200 | `{ error: { code, message, details? } }` as Conduit sent it | the above plus `x-dashboard-error: 1` |
| Conduit not reachable, or no session | 503 | `{ error: { code: "UNAVAILABLE", message } }` | the above plus `x-dashboard-error: 1` |
| Body is not a JSON object | 400 | `INVALID_REQUEST` | marked |
| Addon call not allowed | 200 | `INVALID_REQUEST`, "unknown or not allowed action" | marked |
| Plugin tool of an inactive plugin | 404 | `UNAVAILABLE_PLUGIN` | marked |
| Token missing or wrong (from the request checks, before the API) | 401 | empty | none of the above |
| Not a route | 404 | empty | none of the above |
| Unexpected error in the process | 500 | empty | `request_error` logged |

The page reads `body.error` **only** when `x-dashboard-error: 1` is present, so an addon result that happens to have a top-level `error` key stays a result. `x-dashboard-retry: 1` on a request makes the process reset the backoff and try to connect before the call ("Retry" in the banner). `x-dashboard-config-hash` is the `configHash` of the latest `dash_meta`; the page compares it with the hash of its own first `dash_meta` (see [Config changed](#flow-recovery-and-config-changed)).

## Data flows

### Flow: start

1. `index.ts` calls `runDashboard`. A missing config path, an unreadable file, an invalid config, a missing Conduit token, a missing or unusable page token or a plugin that fails its check returns `{ ok: false, error }` before any socket is opened.
2. `ConduitClient` and the HTTP server are created; the server listens on `127.0.0.1:<port>` (it logs `listening`).
3. `client.start()` runs in the background. Until it succeeds, every API call answers `UNAVAILABLE`. The page therefore loads even when Conduit is down.

### Flow: connect and reconnect (`mcpClient.ts`, `sdkSession.ts`)

1. A session is opened (MCP initialize, token in the `Authorization` header).
2. `dash_meta` is called. If Conduit answers an error or does not know the tool (403, or a protocol error), the status is `no-dashboard` ("Conduit has no dashboard client for this token") and the attempt is repeated like any failed one. A network failure or a refused token (401) leaves `unavailable`.
3. The session's tool list is fetched (all pages) and bound to that session. A failure is logged (`conduit_tools_list_failed`) and leaves the list unknown: every plugin inactive, the core still works.
4. Status becomes `ready`; the latest `dash_meta` and its `configHash` are kept (`conduit_connected` is logged).
5. On a later call that fails with a network error, HTTP 404 (session gone, for example after a Conduit restart), 401 or 403, the session is dropped (`conduit_disconnected`) and a new attempt is scheduled. The delay is 1 s, doubling to 30 s (1, 2, 4, 8, 16, 30, 30 ...); a failure after a working session starts again at 1 s; a user retry resets it and tries at once; concurrent retries share one attempt. A failure of one answer that only cannot be read (a protocol failure) keeps the session.
6. After every reconnect `dash_meta` is fetched again, so the next page call sees the new meta and tool list.
7. **End of a session** (`endSession` in `sdkSession.ts`). Closing the SDK client alone leaves the session open at Conduit, so the dashboard first sends an HTTP `DELETE` with the session's `mcp-session-id`, waits at most 2 s (`END_SESSION_MS`) for the answer, and then closes the client.
   - It happens when a session is dropped, when a connect attempt fails once the session is open, for example without `dash_meta` (each repeated attempt ends its own session), and when the process stops. When the connect itself fails after Conduit opened the session (the handshake breaks off), no `DELETE` is sent, because the SDK has closed the transport by then; that session stays open until Conduit drops it.
   - An error answer (for example 404, the session is already gone) or a network error is ignored. If Conduit does not answer in time, the session stays open there until Conduit itself drops it.
   - Dropping a session does not wait for the `DELETE`: the next attempt is scheduled at once. After such an attempt and at stop the process waits, so a stop can take up to 2 s. A stop does not wait for a connect attempt that is still running, and a killed process sends no `DELETE`; such a session also stays open at Conduit.

### Flow: page load

1. The browser loads `/` (`index.html`): `/theme.js` (sets `data-theme` from `localStorage` before first paint), `/app.css`, `/app.js`.
2. `app.js` imports `/plugins.js` (the empty list `export default [];` for the public shell, or a module generated at request time when plugins are registered) and calls `boot(plugins)`: each plugin is checked and installed, then `start()` builds the shell and renders the current route.
3. `render()` has no meta yet, so it calls `dash_meta` (`recover`). If that works, the view is drawn; if not, the "Conduit is not reachable" banner is shown and the page polls `dash_meta` every 5 s until it answers.
4. The route lives in the URL hash ([hash grammar](#the-url-hash)); a change of the hash renders again. Every call goes through `ctx.call`, which notes the answer: connection state, the meta of a `dash_meta` answer, then the `x-dashboard-plugins` header.

### Flow: recovery and config changed

- **Unavailable.** Any answer with code `UNAVAILABLE` shows the banner and starts the 5 s poll; the next answer of any other kind removes it. When `dash_meta` answers again, a view that saw `UNAVAILABLE` is drawn again and a toast says "Connected to Conduit again". An open form and an open addon view are not redrawn: their input, request key and last result stay.
- **Local timeout.** A job or addon call that gets no answer within 10 s gives the page's own `TIMEOUT` code. It says nothing about the connection: no banner, nothing cleared. The page does not repeat the call.
- **Config changed.** The page remembers the `configHash` of its first `dash_meta`. A later `dash_meta`, or the hash header of any answer, that differs shows "Server config changed: reload the page" with a Reload button. A reload starts from the new hash, so no banner. The process also logs `conduit_config_changed` once when its own `dash_meta` hash changes.

### Flow: Records (load, sort, page)

1. Route: `#/records/<kind>?f=<field>:<value>&sort=<field>:<asc|desc>&offset=<n>&open=<id>` (`menu=<preset>` for a plugin's preset).
2. The kind comes from `meta.kinds`. Its columns come from `columnsOf(kind, template?.columns)` in `records.ts`:
   - **A template with a non-empty `columns` list** (a plugin's preset, or the plugin's default template for the kind; in a plugin's setup these come from Conduit's `dashboard.kinds[].columns` config) is used exactly as given: same names, same order, same length. The shell does not add `id` to it and does not shorten it. A list without `id` therefore shows no `id` column; the fix for that is the list, not the shell.
   - **No template, or an empty `columns` list**: `defaultColumns(kind)`, which is `id` followed by the top-level properties of the kind's schema in schema order (the order of the keys of `properties`) that are scalar (`isScalar` in `schema.ts`: string, enum, date, date-time, number, integer or boolean, also when nullable), leaving out `kind`, `schemaVersion` (and a schema property named `id`, which is already first), objects, arrays and properties of unknown type. The list is cut at `MAX_DEFAULT_COLUMNS` = 12 columns, `id` included, so at most 11 scalars; the scalars after the 11th are not columns (the detail panel shows every field of the record).
   - **Why 12**: it is the maximum of a configured `columns` list (`dashboard.kinds[].columns`, 1 to 12 items, in Conduit's config), so a default table is never wider than a configured one may be. A shorter default would leave most of a wide screen empty while the record has more fields.
   - **Width**: the table sits in a `.table-wrap` box with `overflow: auto`, so when the columns are wider than the page the table scrolls sideways inside the box (and vertically, with a sticky header); nothing is hidden. Cells do not wrap (`white-space: nowrap`), and a cell is cut with an ellipsis at `22rem`.
   - The close form's summary of the loaded record uses the same rule (the kind's default template, else the default columns, each without `id`), so with the default it lists up to 11 fields.

   A plugin's preset can also give the order and a fixed filter.
3. `records.ts` builds one `dash_records` call: `{ kind, where?, order?, offset, limit: 50 }`. Each filter is an `eq` test on a scalar field whose value is typed by the field's schema and sent as JSON (`{ const: <value> }`); at most 8 per address. A plugin's fixed `where` comes first; a clicked sort replaces the template's order.
4. **Sort**: clicking a header of a scalar column rewrites the hash (`sort=`) and renders again; there is no client-side sorting. **Paging**: the next offset is `offset + items.length`; the answer's `truncated` flag (Conduit cut the answer at its size limit) is honoured, so a page can hold fewer than 50 rows. After either re-render keyboard focus returns to the same sort or pager button ([keyboard focus](#keyboard-focus-after-sort-and-paging)).
5. A click on a row, or `open=<id>` for a record on the loaded page, opens the detail panel without a call; `open=<id>` for another record makes one `get { kind, ids: [id] }`. Links in a record open the linked record. Edit and Close open forms.
6. A preset that no visible plugin resolves shows a note with a link to the unfiltered records and calls nothing.

### Flow: write actions (`viewForm.ts`, `forms.ts`)

1. Route `#/form/<tool>?id=<record id>`: only tools that `dash_meta` lists (`kinds[].write`). There are no forms for anything else.
2. The form's fields come from the tool's input schema in `dash_meta.kinds[].write.inputSchemas`. An edit or close form first calls `get` and sends the record's hash as `expectedHash`; what an edit sends is described [below](#what-an-edit-sends).
3. Before the arguments are built, submit asks every field for a text the browser cannot read (`FieldView.badInput`). An incomplete date or a number such as `2e` gives the control the value `""` with `validity.badInput` set, so without this check an optional field would be left out silently. The message ("Enter a complete date", "Enter a whole number", "Enter a number") goes to the field and nothing is sent. Disabled controls (**None** or **Remove** is on) are skipped. The same check runs in list rows. While a row is unreadable the form's state keeps its last readable value, so drawing the rows again (Add item, or removing a row) shows that value instead of an empty row.
4. Submit sends `POST /api/<verb>_<noun>` with the arguments and a `requestKey` (`dash-` plus 16 lowercase letters). The key is kept while the data stays the same, so submitting again after a lost answer is safe (Conduit answers the same); it is replaced when the data changes or after `KEY_MISMATCH`.
5. Errors map to fields (by the path in `details`); `HASH_CONFLICT` offers to reload the record; `INVALID_STATE` shows Conduit's message. On success the form shows the result with links to the written record and to every `derived` and `closed` record.

#### What an edit sends

`buildArgs` (`forms.ts`) compares each field of `changes` with the form's starting state for the loaded record:

| Field | What is sent |
| --- | --- |
| Not touched (same text, rows, None and Remove as at the start) | Nothing, and it is never an error. This holds also for a value the form cannot show or would write differently. |
| **Remove** is on (offered for optional fields the record has) | Its name in `remove`. |
| Changed, but the value equals the record's | Nothing. |
| Changed text, number, date or choice | The new value in `changes`. |
| **None** switched on (nullable fields) | `null` in `changes`. |
| Changed list | The whole list in `changes`. A row whose text equals that of a loaded item is that item, unchanged (with its spaces, `""` or `null`). Any other row is trimmed and typed by the item's schema; an empty one is dropped. |
| List left with empty rows only | A field that must exist (not in the `remove` list of the tool's schema) with no `minItems`: `[]`. An optional one: the error "Empty: use Remove to clear this field". With `minItems`: "This field cannot be cleared". |

If `changes` and `remove` are both empty the form says "Nothing to change: no field differs from the record" and calls nothing. One limit: when every row with text is removed, the list counts as empty even if the record also had empty or `null` items.

An add form sends every entered field in `data`. A required list left empty is sent as `[]`, or is "Required" when its schema has `minItems`; a required field that no control can enter says "This field cannot be entered in a form".

**Line breaks.** A one-line input drops line breaks. `controlOf` (`forms.ts`) therefore gives a text a `textarea` when its `maxLength` is over 200; every other text is a one-line input, in which Enter submits the form. In addition the view looks at the value itself (`hasLineBreak`): a loaded text or list row that has a line break gets a `textarea` also when its schema alone would give a one-line input. A `textarea` turns `\r\n` into `\n` in a text the user changes.

### Flow: addon reports and uploads (`viewAddon.ts`, `addons.ts`)

1. The sidebar lists enabled addons that have views; "About" opens `task_help({ addon })` as text in a panel.
2. Opening `#/addon/<addon>/<view>` calls `task_help({ addon, action })`. The view's controls (`date`, `select`, `number`, `text`) are checked against that action's argument schema; a mismatch is shown as a view error.
3. Run sends `task { addon, action, args }`; control values are kept in the hash. The answer is shown by the view's `display`: cards, a table or a list, with values taken by JSON pointer and formatted (`text`, `number`, `h:mm`, `date`, `usd`, `boolean`). Every value reaches the DOM as text.
4. An upload view reads one file (types from the view's `accept`), refuses it locally if it exceeds `upload.maxBytes` from `task_help` or if the encoded request would exceed 1 MiB, and sends it base64-encoded, in the argument that `task_help` names (`upload.argument`), in the same `task` call. Only control values go into the hash, never the file.
5. A control whose text the browser cannot read (`validity.badInput`) is an error at that control, "Enter a complete date." or "Enter a number.", and no `task` call is made. In an upload view it also keeps Import disabled.
6. `taskError(error, names, writes)` turns a `task` error into what the view shows. `writes` is true for a run with a file (`runView`), because the user must then learn what happened to the data:

   | Error | Shown |
   | --- | --- |
   | `INVALID_REQUEST` | At the control that `details` names, or as a note in the form; "This view is not available" for the proxy's refusal. |
   | `UNPAIRED` | "This browser is not paired". |
   | with `writes`: `COMMIT_PENDING` | "The write is not finished": Conduit's message and "Restart Conduit, then check the records before you import again." |
   | with `writes`: `INTERNAL_ERROR` with exactly the message "the write is done; the answer could not be built" | "The data was written": Conduit's message and "Check the records before you import again." |
   | with `writes`: `IO_ERROR` | "The write did not finish", with the same text. |
   | with `writes`: any other `INTERNAL_ERROR` | "The action failed": "The data may have been written. Check the records before you import again." Conduit's message is not shown. |
   | with `writes`: `INVALID`, `SECRET`, `DEGRADED`, `BLOCKED`, `HASH_CONFLICT`, `LINK`, `FORBIDDEN_FIELD`, `KEY_MISMATCH` | "Conduit refused the write": code, message and up to three places from `details` (a list, or `details.issues`). For `SECRET` only the path and the pattern id, never a value. |
   | `UPSTREAM`, `NOT_FOUND`, `INVALID_STATE` | A title of their own with Conduit's message. |
   | anything else, and the codes marked "with `writes`" in a report | "The action failed" with a fixed text that points to Conduit's log; Conduit's message is not shown. |

   A local timeout and a lost connection are handled before this table: an import then asks the user to check first. The status line next to the button repeats the title.

### Flow: jobs (`viewJobs.ts`, `jobs.ts`)

1. A `jobs` view lists the addon's jobs (`dash_addon_jobs`), newest first, grouped by state; discarded jobs are hidden behind a toggle. The page sends no `limit`, so Conduit's default applies (50 in the test fake). `JobList.total` is the answer's `total` when it is an integer, else `null`. When it is larger than the number of received jobs, the page says "Showing the newest <n> of <total> jobs. Older jobs, also paid ones, are not listed."; otherwise an answer with `truncated: true` gives "The list was shortened. Some jobs are missing."
2. A draft card can load its input image (`dash_addon_input`). The page checks that the answer matches the draft and has a PNG, JPEG or WebP signature; if the image changed, Generate is hidden.
3. Generate opens a confirmation with the addon and the USD estimate, then sends one `task { addon, action, requestKey, args: { decision: "start" } }`. With an unknown cost only Cancel is offered. Discard sends `decision: "discard"`; Check sends the check action with no arguments. A card shows the job's `ref` as "Service job id" when it has one, and a submitted job says to press Check until it is done. An `INTERNAL_ERROR` with exactly the message "the output file cannot be written" is shown as "The output file could not be written. Check the output folder and free disk space (Conduit's log has the reason), then press Check again soon."; any other one keeps the fixed text.
4. The page **never repeats a start**. After a start that fails, times out or loses its connection it reloads the list; a `pending` job means the start is still running.

### The URL hash

`parseHash` is total and never builds an object from input keys. Names are checked against strict patterns; a bad argument is dropped, a bad view is "Page not found". At most 4096 characters, 8 filters, 500 characters per value.

```text
#/home
#/records/<kind>[?menu=<preset>][&f=<field>:<value>]...[&sort=<field>:<asc|desc>][&offset=<n>][&open=<id>]
#/form/<tool>[?id=<record id>]
#/addon/<addon id>/<view id>[?<control name>=<value>]...
#/<screen>[/<arg>][?<query>]        a plugin's screen (its own parser reads it)
```

### Keyboard focus after sort and paging

Sorting and paging change the hash, and the page is drawn again: the button that had focus is removed with the old table, and the browser would put focus on `body`, so a keyboard user would have to Tab back from the top. `src/client/focusKeep.ts` keeps focus on the equivalent control.

- **Stable keys.** Controls that keep focus carry `data-focus-key`. The shell sets it in `ui.ts`: each sort button of `table()` has `sort:<column key>` (for example `sort:title`), the pager buttons have `pager:prev` and `pager:next`. The part before `:` is the key's group (`sort`, `pager`). Nothing else carries a key.
- **When it applies.** The `hashchange` listener in `app.ts` compares the route key (`routeKey`: the view and, for Records, the kind or preset; for forms the tool; for addons the addon and view; for a plugin screen its key) of the new hash with the last one.
  - *Same page* (sort, paging, filters, `open=`): `focus.change(renderCurrent)`. Before the render, `focusKeyOf(document)` reads the key of the focused element or of its nearest ancestor with a key. `renderCurrent` runs `render()` and resolves `true` only if no later render started meanwhile (the render token). Then `restoreFocus` runs.
  - *New page*: `focus.newPage()` drops any carried key, the page renders, and focus goes to the content region `#main` and the window scrolls to the top, as before.
- **Where focus goes** (`restoreFocus(document, content, key)`), searching only inside the content region `#main` and only enabled controls (no `disabled` attribute and not `aria-disabled="true"`):
  1. the new control with the same key (the same column's sort button, the same pager button);
  2. else the first enabled control of the same group (on the last page Next is disabled, so focus goes to Previous; on the first page, Previous is disabled, so it goes to Next);
  3. else the content region `#main` itself (it has `tabindex="-1"`), for example when the re-render drew an error card with no table. The sr-only table caption is not used.
  Focus moves with `preventScroll: true`.
- **What it leaves alone.** No key (focus was on `body`, on a filter field, on a row): nothing is restored, so after a filter change (its form is drawn again too) focus is on `body`. If, when the render ends, focus is on a live element other than `body` (the user clicked or tabbed somewhere while the page loaded, or nothing was replaced), it is left there. A render that a later one superseded does not move focus.
- **Superseded renders.** If a second change starts while the first is still loading, the first render has already cleared the page, so focus is on `body` when the second reads its key. The keeper therefore carries the key read before the first render over to the next one: pressing Next twice quickly still ends with focus on Next. A new page drops the carried key.
- **No timers.** The restore runs when the render's promise resolves; there is no `setTimeout` or `requestAnimationFrame`.
- **Plugins.** A plugin screen that draws its table with the shell's `ui.table` gets the `sort:` keys too, and its sort keeps focus when its `onSort` changes the hash within the same route key (the same screen). A table re-drawn without a hash change is not covered.

**Skip to content.** The first link of the page has `href="#main"`, but the URL hash holds the route, so following it would open "Page not found". Its click handler (`shell()` in `app.ts`) prevents that and focuses the content region `#main` itself; the hash does not change and nothing is drawn again.

### Theme switch and its cross-fade

The theme is the attribute `data-theme` on `<html>`: `dark`, `light`, or absent for "system" (the colours then follow `prefers-color-scheme`). All colours are CSS custom properties in `public/app.css` that change with it.

- **Before the first paint.** `/theme.js` (`src/client/theme.ts`, a blocking classic script in `<head>`, not inline because of the CSP) reads `localStorage` key `conduit-dashboard.theme` and sets `data-theme` when the value is `dark` or `light`. Blocked storage means "system". So a stored choice never flashes, and there is no fade on load.
- **Switching.** The radio group at the foot of the sidebar (`themeSwitch.ts`, one Tab stop, arrow keys move the choice) calls `applyTheme(choice)`. It sets or removes `data-theme` inside `withThemeFade(document, prefersReducedMotion(), update)` (`themeFade.ts`), then stores the choice (`dark`/`light`) or removes the key (`system`); a storage error is ignored.
- **The cross-fade is one view transition.** When the motion preference allows it and `document.startViewTransition` is a function, `withThemeFade` calls it on the document (`start.call(doc, update)`; the method must be called on the document) with the attribute change as the update callback. The browser takes a snapshot of the page in the old theme, runs the change, and cross-fades the old snapshot into the live new page. `public/app.css` sets the duration and easing of the root transition only:

  ```css
  ::view-transition-group(root), ::view-transition-old(root), ::view-transition-new(root) { animation-duration: var(--t-theme); animation-timing-function: ease-out; }
  :root:active-view-transition * { transition: none !important; }
  ```

  `--t-theme` is `200ms` (a duration only, because it is used as `animation-duration`; it was `200ms ease-out` while it was used in `transition`). The second rule turns off the elements' own CSS transitions (for example a button's colour on hover) while the view transition runs, so that colours do not fade a second time inside the new snapshot. No element gets a `view-transition-name`, so the whole page is one group (`root`).
- **Why a view transition.** The animation is drawn from two snapshots, so its cost does not grow with the number of elements on the page, and nothing ends it early. An earlier fade added the class `.theme-fading`, which gave every element a 200 ms colour transition with `!important`, and a 200 ms `setTimeout` removed the class. On a large table the style recalculation after the click delayed the start of the transitions, so the timer removed the class while many of them had not progressed yet, and a varying number of elements jumped to the new colour instead of fading: a visible stutter that grew with the table. The class and the timer are gone.
- **When there is no fade.** The theme changes at once, with no animation, and `withThemeFade` returns `"instant"`, when:
  - the user's system asks for reduced motion (`prefers-reduced-motion: reduce`, read by `prefersReducedMotion()` in `dom.ts`): the script does not start a transition. The reduced-motion block of `app.css` also sets `animation: none !important` on `::view-transition-group(*)`, `::view-transition-old(*)` and `::view-transition-new(*)`, so a view transition that starts anyway has no animation;
  - the browser has no View Transitions API (`document.startViewTransition` is missing).

  In every path, faded or not, the change itself runs exactly once.
- **A quick second click.** A new view transition skips one that is still running. The skipped one rejects its `ready` and `finished` promises; `withThemeFade` attaches a `catch` to both, so nothing surfaces as an unhandled rejection, and the skipped change is still applied (the browser runs its update callback).
- **What the browser needs.** Same-document view transitions (`document.startViewTransition`) need Chromium 111 or later (Chrome, Edge, Brave and other Chromium browsers); the `:active-view-transition` pseudo-class needs Chromium 125 or later. In a browser with the API but without the pseudo-class, the fade works but the rule that turns off the elements' own transitions is dropped, so an element with its own colour transition may also run it in the new view while the cross-fade plays (a small double fade, not a jump). In a browser without the API the theme changes at once (no fade, no stutter). These version numbers were not checked in this repository.
- **Tests.** `theme.test.ts` ("theme fade") drives `withThemeFade` with a stand-in document: with the API it starts the transition on the document and runs the change once; with reduced motion, or without the API, it runs the change once and starts nothing; a skipped transition's rejected promises are caught. It also checks the CSS rules above, `--t-theme: 200ms`, and that `themeSwitch.ts` uses the helper and has no `setTimeout` or `classList`. "F6 13.11 reduced motion" checks the reduced-motion block and that `theme-fading` appears nowhere in `app.css`. The animation itself is not run by any test (no real browser).

## The plugin interface of the shell

A plugin has a **server descriptor** (`DashboardPlugin`: `id`, `shellApi`, `readTools`, `assetsDir`) and a **browser client** (`index.js`, default export `DashboardClientPlugin`). An entry point passes the descriptors to `runDashboard({ ..., plugins })`; nothing in the config or the environment can add one. At start the process checks each descriptor and the plugin's `assets.json`, serves the listed files under `/plugins/<id>/<name>`, and serves a generated `/plugins.js` that imports each `index.js`. In the page, `pluginBoot.ts` checks the module against the registered id and range, loads its styles, and calls `install(shellApi)` once; the returned `Registration` has five extension points (`active`, `screens`, navigation, Home, Records presets). A plugin contributes only while its id is in the last `x-dashboard-plugins` header (the session advertises all its read tools) and its `active(meta)` is true. Every detail, with an example entry point, is in [PLUGINS.md](PLUGINS.md).

## Where state lives

| State | Where | Lifetime |
| --- | --- | --- |
| Config | read once from the file at start | the process |
| Conduit token | the process's memory (from the variable named by `tokenEnv`) | the process; never logged, never sent to the page |
| Page token | the process's memory (from the variable named by `pageTokenEnv`, default `CONDUIT_DASHBOARD_PAGE_TOKEN`) | the process; never logged, never sent to the page |
| Remote token (only with `remote`) | the process's memory (from the variable named by `remote.tokenEnv`) | the process; never logged, never sent to the page |
| Pairing (the page token or the remote token as the browser holds it) | `localStorage` key `conduit-dashboard.pairing` of `http://127.0.0.1:<port>` or of the remote origin; a waiting token from a link and the unpaired flag are module variables in `pairing.ts` | the browser, until a 401 clears it or you clear the site data; the waiting token and the flag last at most for the page load |
| MCP session, status, latest `dash_meta`, `configHash`, tool list, backoff | `ConduitClient` in the process | until the session drops or the process ends |
| Plugin descriptors and their route table | `PluginSet` in the process (from `checkPlugins`) | the process |
| Asset list | `assetTable` in the process | the process |
| Current meta, installed plugins, banners, poll timer, open panel | module variables in `app.ts` | the page load |
| The current view and its arguments | the URL hash | the browser tab (survives reload) |
| Form input, request key, addon control values and result | the open view's closures | the view; kept across a recovery |
| Preview images of jobs | `blob:` URLs | revoked on replacement and when leaving the page |
| Theme choice | `localStorage` key `conduit-dashboard.theme`; in the page, the `data-theme` attribute of `<html>` | the browser |

The process writes no file and keeps no record data beyond the latest `dash_meta`.

## Error handling

| Where | What happens |
| --- | --- |
| Start-up | A problem in config, token or plugins returns `{ ok: false, error }`; the CLI prints one line and exits 1. The error names a variable or a plugin and a problem, never a value or file content. A busy port or a missing build (`assets.json`) makes start-up throw (Node prints the error, exit code 1). |
| Conduit unreachable | `UNAVAILABLE` (503) to the page, reconnect with backoff, banner and recovery in the page. |
| Conduit without a dashboard client | Status `no-dashboard`, message "Conduit has no dashboard client for this token", retried like an outage. |
| A 401 (token missing or wrong, on any Host) | If another token is left to try, the call is sent again with it. Otherwise the page's own `UNPAIRED` code: the stored token is cleared and the page says "This browser is not paired"; no banner of lost connection, no polling. See [Pairing in the page](#pairing-in-the-page). |
| An answer the process cannot read | `INTERNAL_ERROR` "Conduit gave an answer the dashboard cannot read" (200, marked). The session is kept; no banner. |
| Conduit's own error | Passed through unchanged (code, message, `details`) with `x-dashboard-error`; the view maps it to a field, a note or a toast. |
| A view throws | The page shows a card "This view failed" with the message; the shell stays usable. A throw from a plugin's extension point is contained: the shell goes on without that contribution. |
| Failed plugin at page boot | The plugin is not installed; Home shows one warning line. |
| Failed plugin file at request time | 404 (a path outside the plugin folder is also logged: `plugin_file_refused`); an unreadable `index.js` makes `/plugins.js` the empty list (`plugins_module_stub`). |

## Logging

One JSON line per event on stdout: `{ "t": <ISO time>, "event": <name>, ...fields }`. Fields are names and counts, never tokens or record content. `request_rejected` has the reasons `host`, `origin-or-content-type`, `page-token`, `remote-origin`, `remote-token` and `body-size`. `remote_disabled` (written once at start, before `listening`, only when `remote` is configured) has the fields `reason` (`not-set`, `empty`, `too-short`, `bad-shape`, `same-as-conduit` or `same-as-page`) and `variable` (the name of the remote token variable, never a value). Events: `listening`, `request_rejected`, `request_error`, `plugin_file_refused`, `plugins_module_stub`, `conduit_connected`, `conduit_connect_failed`, `conduit_disconnected`, `conduit_call_failed`, `conduit_config_changed`, `conduit_tools_list_failed`, `remote_disabled`. The preview server adds `fake_call` lines on request and one plain line with its pairing address.

## What is deliberately not here

- **No stored data.** No database, cache or file written by the process.
- **No other network.** The dashboard listens on `127.0.0.1` and calls only Conduit's loopback endpoint. The optional remote Host is reached through `tailscale serve`, which is outside the process; the dashboard never binds another address and never uses Funnel. No external fonts, scripts, images or hosts; the page's CSP is `script-src 'self'`.
- **No framework, bundler or CSS framework.** One runtime dependency: the MCP SDK client (exact version).
- **No kind-, field- or addon-specific code.** Columns, filters, forms, labels and addon views come from `dash_meta` and the tools' schemas. Anything specific to one Conduit setup is a plugin.
- **No forms for `propose`, rules, personas or permissions**, and no tool outside the proxy's list.
- **No plugin selection by config.** Plugins are chosen only in the code of an entry point.
- **No automatic repeat of a paid job start**, and no retry of a write after a lost answer other than the user's own submit with the same request key.
- **No HTML parsing in the page.** The element helper builds nodes and text only; no `innerHTML`, `eval` or inline script (a test scans for them).

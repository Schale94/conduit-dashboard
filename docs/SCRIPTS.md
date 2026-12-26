# Scripts

Every npm script of `package.json`, every file in `scripts/`, and the programs under `dist/` that you can run by hand. Commands are PowerShell; type `npm.cmd` instead of `npm` if PowerShell refuses `npm` because script execution is disabled. Run them in the repository root.

Exit codes: `0` is success. A refusal or failure is `1`, except `dist/spike.js`, which uses `2` for a missing argument or variable (see its entry).

## npm scripts

| Script | Command it runs | What it does | Needs |
| --- | --- | --- | --- |
| `build` | `node scripts/clean.mjs dist` then `tsc -p tsconfig.json` then `tsc -p tsconfig.client.json` then `node dist/build/assets.js` | Deletes `dist/`, compiles the server and the tests to `dist/`, compiles the browser modules to `dist/public/`, copies `public/` into `dist/public/` and writes `dist/public/assets.json`. | `node_modules` (TypeScript). |
| `build:probe` | `node scripts/clean.mjs dist/test-probe` then `tsc -p tsconfig.probe.json` then `node dist/test/probe/buildAssets.js` | Builds the synthetic test plugin's browser client into `dist/test-probe/public/` with its own `assets.json`. | `npm run build` first (it runs two files that build produces). |
| `start` | `node dist/index.js` | Starts the dashboard. | A build, a config (see below), the variables of the Conduit token and of the page token ([SETUP.md](SETUP.md#page-token)). |
| `components` | `node dist/index.js --components` | Starts the component sheet. | A build and a config with a port. |
| `pretest` | `npm run build:probe` | A lifecycle script: npm runs it by itself before `npm test` (not before any other script), so that the probe plugin the tests use exists even though `build` deletes it. You do not call it. | `npm run build` first (as for `build:probe`). |
| `test` | `node --test "dist/test/*.test.js"` | Runs the local test suite. | A build. The probe build is done by `pretest`. |
| `test:contract` | `node --test --test-timeout=60000 "dist/test/contract/*.test.js"` | Checks a live Conduit's answers against the documented shapes. | A build, a running Conduit, the config and the Conduit token's variable (not the page token). |
| `test:e2e` | `npm run build` then `playwright test` | Builds, then runs the browser tests in the installed Edge (headless) against a local server on `127.0.0.1`. | `node_modules` (`@playwright/test`), Microsoft Edge, a free port (4793 or `E2E_PORT`). |

Notes that apply to all of them:

- `npm run build` deletes the whole of `dist/`, including `dist/test-probe/`. `npm test` rebuilds the probe itself (`pretest`), so `npm run build` followed directly by `npm test` works. Run `npm run build:probe` by hand only for what uses the probe without `npm test`: `node dist/test/devServer.js --probe` (and `--probe-tools-file`), or `node --test` on a test file typed by hand. Without the probe, the tests that use it fail with `plugin probe: assetsDir has no assets.json` or an `ENOENT` error for `dist/test-probe/public`.
- `start` and `components` take no config by themselves. Set `CONDUIT_DASHBOARD_CONFIG`, or pass arguments after `--`: `npm start -- --config "<path>"`. See [CONFIG.md](CONFIG.md).
- Nothing here installs packages. `npm ci` (install the locked dependencies) is a separate step of [SETUP.md](SETUP.md).

### `npm run build`

```powershell
npm run build
```

Output (counts change when files are added):

```text
clean: removed dist
assets: 39 entries written to dist/public/assets.json
```

Exit code is non-zero if a compiler step reports an error (the later steps do not run). Writes only `dist/`.

### `npm run build:probe`

```powershell
npm run build:probe
```

Output:

```text
clean: removed dist/test-probe
probe assets: 2 entries written to dist/test-probe/public/assets.json
```

Writes only `dist/test-probe/`. It needs `dist/test/probe/buildAssets.js`, which `npm run build` produces; run on a tree that was never built, it fails because that file is missing. `npm test` runs it for you as `pretest`; run it by hand before `devServer.js --probe`.

### `npm test`

```powershell
npm test
```

npm first runs `pretest` (`npm run build:probe`, with the two output lines shown above), then the tests. Prints one line per test and a summary. On the current tree: `tests 230`, `pass 229`, `fail 0`, `skipped 1`. Exit code 0 when no test fails; if `pretest` fails, the tests do not run and the exit code is non-zero. What the tests cover and which one is skipped: [TESTING.md](TESTING.md). It does not compile the sources: after a source change run `npm run build` first (and then `npm test` directly). `pretest` does not run for `npm run test:contract` or for `node --test` typed by hand. The tests remove the temporary folders they make (see [TESTING.md](TESTING.md#fixtures-and-temporary-folders)).

### `npm run test:e2e`

```powershell
npm run test:e2e
$env:E2E_PORT = "4801"; npm run test:e2e   # another port
```

Runs `npm run build` (which deletes and rebuilds `dist/`), then `playwright test` with `playwright.config.ts`. Playwright starts `node e2e/server.mjs <port>` (the dashboard over the fake Conduit plus a test plugin from `e2e/plugin/`), waits for `http://127.0.0.1:<port>/`, runs the 22 tests of the specs in `e2e/` one at a time in the installed Microsoft Edge (`channel: "msedge"`, headless, no retries), and stops the server. The port is `4793` unless `E2E_PORT` is set; it must be free, because an existing server is never reused.

- Output: one line per test and a summary (`list` reporter). Failure artefacts go to `test-results/` (git-ignored). Nothing else is written outside `dist/` and `test-results/`.
- Exit code: `0` when every test passes. Non-zero when a test fails, when the build fails (the browser tests then do not run), when Edge is not installed (the browser cannot be launched; nothing is downloaded), or when the server cannot start (for example the port is in use).
- Side effect on `dist/`: the build deletes `dist/test-probe/`, so `npm test` run after it still works because its `pretest` rebuilds the probe. Other tests started by hand (`node --test ...`) need `npm run build:probe` again.
- It is not run by `npm test` and needs no Conduit and no token of yours: `playwright.config.ts` holds a made-up page token, gives it to the server in `CONDUIT_DASHBOARD_PAGE_TOKEN` and puts it in the storage of each test's browser context. What the specs check, and what they do not: [TESTING.md](TESTING.md#browser-tests).

### `npm run test:contract`

```powershell
$env:CONDUIT_DASHBOARD_CONFIG = "<path to dashboard.config.json>"
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_TOKEN_DASHBOARD = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt" | ConvertTo-SecureString)).Password
npm run test:contract
```

The variable is the one your config's `tokenEnv` names; the file is described in [SETUP.md](SETUP.md#conduit-side). Connects with the real SDK client to the Conduit of the config and compares the answers of read tools with the shape of the examples copied into `src/test/apiExamples.ts`. It never prints the token. Without the config variable it fails with `set CONDUIT_DASHBOARD_CONFIG to the dashboard config of the running Conduit`. It is not part of `npm test`.

What it calls: `dash_meta`, `dash_records`, `get`, `dash_calls`, `status`, `task_help`, `dash_addon_jobs`, `dash_addon_input`, and two calls that must fail (an unknown kind, a future date; the error must be `UNKNOWN_KIND` and `INVALID_REQUEST` with `/date` in its details). These are exactly the tools the shell forwards (`READ_TOOLS` and `ADDON_TOOLS` in `src/api.ts`) except `task`: it never calls `task`, so it runs no addon action and writes no record, but each call adds one line to Conduit's call log as the dashboard client. It does not call `dash_contexts` or `dash_hours`: only a plugin calls those tools (the shell answers 404 for them, see `boundary.test.ts`), and their contract belongs to that plugin's repository. It needs a Conduit with at least one loaded record kind. Addon and job checks are skipped with a message when `dash_meta` shows no addon views or no jobs view. A test in `npm test` (`d2r.test.ts`) reads the source of the contract test and fails if it calls a tool the shell does not forward, misses one it does (other than `task`), or calls `dash_hours`, `dash_contexts` or `task`.

## Files in `scripts/`

### `scripts/clean.mjs`

```powershell
node scripts/clean.mjs dist
node scripts/clean.mjs dist/test-probe
```

Deletes one build output folder so that no stale module survives a build. Only these two arguments are allowed. Output on success: `clean: removed <folder>` (also when the folder did not exist). Any other argument, or none, is refused:

```text
clean: refusing "foo"; allowed: dist, dist/test-probe
```

on stderr with exit code 1, and nothing is deleted. Used by `build` and `build:probe`.

### `scripts/pack-check.mjs`

```powershell
node scripts/pack-check.mjs
```

The release check of the public shell: it builds the package, packs it and examines the result. No arguments. It runs without a network: npm is told to work offline, the only sockets are on `127.0.0.1`, and the unpacked package reaches its dependency through a directory junction to this repository's `node_modules`.

Steps, in order:

1. Places a stale private module (`stalePrivate.*`) in `dist/client/` and `dist/public/`, runs `npm run build`, and checks that the build removed it.
2. Runs `npm pack --pack-destination release` and writes `release/conduit-dashboard-<version>.tgz`.
3. Unpacks the tarball into its own folder under the system temporary directory and checks: the file list holds no test, probe, preview, build step, fixture, script, report or task; the run-time files and declarations are present; the stale module is absent from the tarball and from both asset tables; every file is text; no name that belongs to a private plugin appears (module names, routes, labels, read tools, CSS selectors and class strings).
4. Imports `dist/lib.js` of the unpacked package in a child process and checks that it starts no server and exports exactly `DASHBOARD_VERSION`, `SHELL_API_VERSION`, `productionDeps`, `runDashboard`.
5. Starts the unpacked `dist/index.js` over a minimal MCP endpoint backed by the test fake, with a synthetic Conduit token and a synthetic page token (`CONDUIT_DASHBOARD_PAGE_TOKEN`) in its environment; its own API requests carry that page token. It checks that `GET /` serves `index.html`, `/plugins.js` is the empty list, `dash_meta` goes through the real SDK client, tools no plugin registered are 404 and never reach the fake, and the Conduit token of the environment variable is what was sent to the endpoint.
6. Type-checks a small consumer of the unpacked package (`conduit-dashboard` and `conduit-dashboard/client-types`) with this repository's `tsc`.
7. Removes its temporary folder and the junctions and checks that this repository's `node_modules` is intact.

Output: one `PASS` or `FAIL` line per check, the list of the tarball's files, then

```text
SHA256 <hash>  release/conduit-dashboard-0.3.0.tgz
pack-check: PASS
```

Exit code 0 when every check passes; 1 with `pack-check: FAIL (<n>): <names>` otherwise; a failed `npm` step ends it too: Node prints the error with the command's output and exits with code 1. Writes `dist/` (rebuilt, which removes `dist/test-probe/`; `npm test` afterwards rebuilds it through `pretest`, but `devServer.js --probe` needs `npm run build:probe` by hand), `release/` (ignored by git) and a temporary folder that it removes in `finally`.

Version rule: a shell change that reaches a tarball must carry a new `package.json` version (the shell API version `0.1.0` is a separate number and changes only with the plugin contract). A consumer that locks the package with `npm ci` records the tarball's integrity hash in its `package-lock.json`; a different tarball under the same version fails that check.

## Programs under `dist/`

### `dist/index.js`

The CLI of the package, what `npm start` runs. Arguments `--config <path>` and `--components`; see [CONFIG.md](CONFIG.md). Refusals print `conduit-dashboard: refusing to start: <reason>` and exit with code 1. Stops on Ctrl+C (SIGINT) and SIGTERM with exit code 0: it closes the HTTP server, then ends its session at Conduit, waiting at most 2 s for the answer. A process that is killed ends no session.

### `dist/test/devServer.js`

The local preview: the dashboard over the fake Conduit of the tests (synthetic data, no token to set, no config file). Test code; `npm start` never uses it.

```powershell
node dist/test/devServer.js --port 4792
```

After the `listening` line it prints the address to open, which pairs the browser with this preview:

```text
preview: open http://127.0.0.1:4792/#pair=fake+preview/page+token/not+a+secret+000000=
```

The page token in it is made up and written in the code, so it may be printed; the real process never prints a token or a pairing link. The address without `#pair=` works too once the browser is paired.

| Argument | Meaning |
| --- | --- |
| `--port <n>` | Port to listen on (default 4792). |
| `--down-file <path>` | While this file contains the word `down`, the fake answers like a stopped Conduit (to see the banner and recovery). Any other text brings it back. |
| `--probe` | Registers the probe plugin (needs `npm run build:probe`); the fake then advertises the probe's tool `probe_read`. Ignored with `--bare`. |
| `--probe-tools-file <path>` | Makes the fake Conduit advertise the probe's tool `probe_read` (as `--probe` does), but under your control: while the file contains the word `off` the fake stops advertising it, and any other content brings it back. A switch ends the fake's open sessions, as a Conduit restart with another tool list would. Use it with `--probe` to watch the probe plugin become inactive and active again; without `--probe` it shows the public shell (no plugin registered) over a session that advertises the tool. Needs `npm run build:probe` only together with `--probe`. |
| `--call-log` | Prints every tool call the fake receives to stdout as a `fake_call` line with its arguments. |
| `--menu-where` | Adds a view menu item `open-deadlines` with a fixed filter to the fake's metadata. |
| `--page-items <n>` | Cuts every list answer at `n` items (1 to 999; another value is ignored) so paging shows with few records. |
| `--bare empty` or `--bare one-kind` | Serves the shell alone over a bare core: no kinds and no addons, or one writable kind and one addon. Any other value: `preview: --bare takes empty or one-kind`, exit code 1. |

On a refused start it prints `preview: <error>` to stderr and exits 1. Stop with Ctrl+C. The same code path as the real process (`runDashboard`) runs, with the fake in place of Conduit.

### `dist/spike.js`

A manual probe of the MCP SDK client against a live Conduit; not used by the dashboard and not part of the package.

```powershell
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_TOKEN_DASHBOARD = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt" | ConvertTo-SecureString)).Password
node dist/spike.js --url http://127.0.0.1:<conduit port>/mcp --token-env CONDUIT_TOKEN_DASHBOARD
```

Connects, prints the server's name, version and protocol, calls the tool `ping` once and prints what came back (`serverVersion`, `client`, `role`). Never prints the token. Exit codes: `0` ok; `1` the connection or the call failed, or `ping` answered an error; `2` an argument is missing (`usage: ...`) or the named variable is not set. The URL is not checked as loopback here; use only your own Conduit's address.

### `dist/build/assets.js` and `dist/test/probe/buildAssets.js`

The asset steps that `build` and `build:probe` run (`src/build/assets.ts`, `src/test/probe/buildAssets.ts`). They copy their source folders into a `public` folder and write its `assets.json`; run by npm, not by hand.

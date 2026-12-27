# Setup

How to install, build, test and run the dashboard on Windows 11. Download the repository first (on GitHub: **Code > Download ZIP**, or `git clone`). Commands are PowerShell, run in the folder of the repository; type `npm.cmd` instead of `npm` if PowerShell refuses `npm` because script execution is disabled. What each script does is in [SCRIPTS.md](SCRIPTS.md); the config in [CONFIG.md](CONFIG.md).

## Requirements

- Node.js 22 or later and npm (`engines.node` is `>=22`; developed on Node 25.8.1, npm 11.11.0).
- A web browser. The theme switch's cross-fade uses the View Transitions API (Chromium 111 or later, so current Chrome, Edge and Brave); a browser without it changes the theme at once, and nothing else depends on it ([ARCHITECTURE.md](ARCHITECTURE.md#theme-switch-and-its-cross-fade)). Pairing a browser was tried in Brave, Edge and Chrome on Windows, not in Firefox.
- For normal use: a running AI Cortex Conduit with a dashboard client for this dashboard's token (see [Conduit side](#conduit-side)). Without Conduit you can still use the [preview](#preview-without-conduit).
- Microsoft Edge, installed, only to run the browser tests (`npm run test:e2e`). The dashboard itself does not need Edge, and `npm test` does not either. The browser tests never download a browser; without Edge they fail.
- The repository path may contain spaces; quote it in your own commands.

## Install

```powershell
npm ci
```

`npm ci` installs exactly what `package-lock.json` locks. The one runtime dependency is the MCP SDK client (`@modelcontextprotocol/client`, exact version); the dev dependencies are `typescript`, `@types/node` and `@playwright/test` (the browser tests; it installs no browser). This step needs the network; nothing else here does.

## Build

```powershell
npm run build
```

Deletes `dist/`, compiles the server and the browser modules and writes the asset list `dist/public/assets.json`. Without this build the process refuses to start (`dist/public/assets.json is missing: run npm run build`). Details: [ARCHITECTURE.md](ARCHITECTURE.md#build-and-output).

## Test

```powershell
npm test
```

`npm test` first runs the `pretest` script (`npm run build:probe`, which npm starts by itself), which builds the synthetic test plugin into `dist/test-probe/`; `npm run build` deletes that folder, so the probe is rebuilt on every `npm test`. Run `npm run build` before it, and again after any source change: `npm test` does not compile the sources. `npm test` should report `tests 230`, `pass 229`, `fail 0`, `skipped 1`. The tests remove the temporary folders they make, so a run leaves nothing in the system temporary directory (a run that is killed, for example with Ctrl+C, can still leave one). Coverage and known gaps: [TESTING.md](TESTING.md).

The browser tests are a separate step: `npm run test:e2e` builds and then drives the installed Edge, headless, against a local server on `127.0.0.1:4793` (port override: `E2E_PORT`). See [TESTING.md](TESTING.md#browser-tests).

`pretest` runs only for `npm test`. It does not run for `npm run test:contract` or for `node --test` typed by hand; the probe is needed by the tests of `npm test` only.

## Config

The dashboard reads one file, given by `--config <path>` or the environment variable `CONDUIT_DASHBOARD_CONFIG`:

```json
{ "version": 1, "port": 4791, "conduitUrl": "http://127.0.0.1:47615/mcp", "tokenEnv": "CONDUIT_TOKEN_DASHBOARD" }
```

Copy [examples/dashboard.config.json](../examples/dashboard.config.json), then set `port` and `conduitUrl` (the port of your Conduit's MCP endpoint, path `/mcp`, host exactly `127.0.0.1`). `tokenEnv` is the **name** of the environment variable that will hold the Conduit token. The page token ([below](#page-token)) is read from `CONDUIT_DASHBOARD_PAGE_TOKEN` unless the optional key `pageTokenEnv` names another variable. Every key, its limits and its errors: [CONFIG.md](CONFIG.md).

## Conduit side

The dashboard is an MCP client of Conduit and needs a client entry on the Conduit side whose token Conduit accepts for the dashboard tools; the dashboard reads the kinds, limits and addons from `dash_meta`. An unknown token (HTTP 401) shows **Conduit is not reachable** and logs `conduit_connect_failed` with `kind` `unauthorized`; **Conduit has no dashboard client for this token** appears on HTTP 403 or when the session has no `dash_meta`. The dashboard keeps retrying in both cases. How to configure that entry is in Conduit's [Setup](https://github.com/Schale94/ai-cortex-conduit/blob/main/docs/SETUP.md#dashboard). Conduit must be started with the same token value in its own terminal. The list of tools the dashboard calls is in [ARCHITECTURE.md](ARCHITECTURE.md#which-tools-are-routes).

**The token files.** The blocks below read tokens from files in the folder `tokens` of your Conduit instance; `<your instance folder>` is the folder of that instance. Conduit's Quick start already makes `CONDUIT_TOKEN_DASHBOARD.txt` and `CONDUIT_DASHBOARD_PAGE_TOKEN.txt`. If you followed it, skip the block that creates the page token: running it again replaces the token, and every browser must be paired again. If you set Conduit up another way, store the dashboard client's token once. This block asks for the value and stores it encrypted for your Windows account:

```powershell
$tokens = "<your instance folder>\tokens"
New-Item -ItemType Directory -Path $tokens -Force | Out-Null
Read-Host -AsSecureString "Token of the dashboard client" | ConvertFrom-SecureString | Set-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt"
```

## Page token

Every request of the page that reads or changes data needs the **page token**. It keeps out other Windows accounts, sandboxed programs and anything that reaches the port through a proxy. Create it once. The block stores it encrypted for your Windows account and prints nothing:

```powershell
$tokens = "<your instance folder>\tokens"
New-Item -ItemType Directory -Path $tokens -Force | Out-Null
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_PAGE_TOKEN.txt"
```

Load it in the terminal that starts the dashboard, next to the Conduit token:

```powershell
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_DASHBOARD_PAGE_TOKEN = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_PAGE_TOKEN.txt" | ConvertTo-SecureString)).Password
```

Without it the dashboard does not start. The value must differ from the Conduit token. A value of your own must not contain `"`, `<`, `>` or a backtick: a browser changes them in a link, so the dashboard refuses them at start. Do not store it as a user environment variable: every program you start could read it.

(`CONDUIT_DASHBOARD_PAGE_TOKEN` is the default name. If your config has `pageTokenEnv`, set the variable it names instead. The rules for the value and the messages of a refused start are in [CONFIG.md](CONFIG.md#pagetokenenv-optional-the-page-token).)

## Start

Load both tokens in the terminal that starts the dashboard, then start. The page token comes from the file made in [Page token](#page-token). The Conduit token is the one Conduit expects from the dashboard client, kept in a file of the same kind ([Conduit side](#conduit-side)):

```powershell
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_TOKEN_DASHBOARD = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt" | ConvertTo-SecureString)).Password
$env:CONDUIT_DASHBOARD_PAGE_TOKEN = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_PAGE_TOKEN.txt" | ConvertTo-SecureString)).Password
```

```powershell
node dist/index.js --config "<path to dashboard.config.json>"
```

The name of the first variable must be the `tokenEnv` of your config. Do not store it as a user environment variable: every program you start could read it. Open `http://127.0.0.1:<port>/`. The first time, [pair the browser](#pair-a-browser).

The process writes no files and prints one JSON line per event to stdout (no tokens, no record content). Ctrl+C stops it: it closes the page's server and then ends its session at Conduit, so with a Conduit that does not answer the stop can take up to 2 s. `npm start` is the same command; extra arguments go after `--`: `npm start -- --config "<path>"`.

How you know it works: the first line is `listening`; once Conduit answers, `conduit_connected` follows:

```text
{"t":"<ISO time>","event":"listening","url":"http://127.0.0.1:4791/","mode":"app"}
{"t":"<ISO time>","event":"conduit_connected","configChanged":false}
```

With no Conduit on that port you instead see `conduit_connect_failed` lines (`kind` `network`, `retryMs` 1000, 2000, 4000, ... up to 30000), and the page shows the banner. The event names are listed in [ARCHITECTURE.md](ARCHITECTURE.md#logging).

While Conduit is not reachable the process retries in the background (1 s, doubling to 30 s) and the page shows a banner and asks again every 5 s; it fills itself in once Conduit answers. **Retry** in the banner tries at once. When Conduit's config changes, the page shows "Server config changed: reload the page".

## Pair a browser

Once per browser, while the dashboard runs. Open a new terminal and run the block with the `port` of your config. It opens the dashboard in your default browser:

```powershell
$tokens = "<your instance folder>\tokens"
$page = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_PAGE_TOKEN.txt" | ConvertTo-SecureString)).Password
Start-Process "http://127.0.0.1:4791/#pair=$page"
```

The page removes the token from the address and keeps it in the storage of this browser for `http://127.0.0.1:<port>`. Pair and open the dashboard only at that address, not at `http://localhost:<port>/`: another program on this computer can listen on the IPv6 address of `localhost` and would get the token from the link.

If the dashboard opens but still says **This browser is not paired**, or you want another browser, put the link on the clipboard in the same terminal, paste it into the address bar of the browser and press Enter:

```powershell
Set-Clipboard -Value "http://127.0.0.1:4791/#pair=$page"
```

Then clear the clipboard:

```powershell
Set-Clipboard -Value $null
```

This does not clear the clipboard history of Windows (Win+V) or its sync to your other devices: delete the entry there too.

When the browser is paired, close the terminal: it still holds the token.

- A pairing link never replaces a stored token that still works, so a link on another web page cannot unpair your browser.
- The page removes the link from the address bar, but the browser may keep it in its history, and in the history it syncs to your other devices. Delete that history entry, or make a new token if you share the history.
- The browser stays paired after a restart of the dashboard or the computer. A private window, or a browser that clears site data on exit, must be paired each time.
- To unpair every browser, create a new token ([Page token](#page-token)), load it again in the terminal that starts the dashboard ([Start](#start)) and restart the dashboard. Then pair each browser again. A browser that is still paired afterwards means that the old token is still loaded.
- **This browser is not paired** means that the token is missing or old: run the block again.

## Phone access (remote Host)

Optional. It lets you open the dashboard from your phone through `tailscale serve` inside your own private tailnet. Skip it if you use the dashboard only on this computer. The config key is described in [CONFIG.md](CONFIG.md#remote-optional-one-extra-host-for-phone-access); what the extra Host exposes and what guards it is in [SECURITY.md](../SECURITY.md); the request rules are in [ARCHITECTURE.md](ARCHITECTURE.md#the-remote-host).

How it works in one line: `tailscale serve` receives HTTPS inside the tailnet and forwards it to `127.0.0.1:<port>`; the dashboard accepts that traffic only for the one Host name you put in `remote.host`, and only with the remote token that your phone's browser has been paired with once. (A client in the tailnet can also send a loopback Host name. It then needs the page token, so keep that token as safe as the remote one.) The dashboard itself still listens on `127.0.0.1` only, and it never uses Tailscale Funnel or any public address: do not use Funnel for this.

### 1. Choose the Host and the port

`remote.host` is the name your browser shows in the address bar, with the port. Another service may already use port 443 of the same tailnet name (`<computer>.<tailnet>.ts.net`). A second service cannot take that port, so serve this dashboard on another HTTPS port such as 8443. The browser then sends `Host: <computer>.<tailnet>.ts.net:8443`, and that is what you write in the config, port included. (If you serve it on 443, leave the port out. An explicit `:443` is refused by the config check.) Example, with a synthetic name:

```json
"remote": { "host": "dash.tail1234.ts.net:8443", "tokenEnv": "CONDUIT_DASHBOARD_REMOTE_TOKEN" }
```

Add that object to your own config file (not to the example in the repository).

### 2. Set the token variable

The remote token is a secret of its own, different from the Conduit token and from the page token: **the values must differ**, not only the variable names. The pairing link carries the remote token to your phone, and a phone holding the Conduit token could reach Conduit itself. If it were also the page token, a lost phone would mean a new pairing of the browsers on this computer too. If the remote token equals one of the other two, the dashboard still starts, but the remote Host stays off (see below). Make it random and long: **32 to 256 characters of printable ASCII, from `!` to `~`, without a space** (one shape, checked by the dashboard at start and by the page when it takes the link; both use the same constants in `src/client/tokenShape.ts`). A hex, base64 or base64url value is safe. A value outside that shape (a space, a tab or line break, a non-ASCII character, more than 256 characters) keeps the remote Host off with the reason `bad-shape`, so a token that the server accepted can never be silently dropped by the page. Characters such as `"`, `<`, `>` or a backtick are inside the shape but are changed by the browser inside an address fragment, so avoid them; `#` is allowed by the shape but is pointless in a link. The value is used exactly as it is, with no trimming, so no trailing space or line break.

This block makes a random value and stores it encrypted for your Windows account, as for the page token. It prints nothing:

```powershell
$tokens = "<your instance folder>\tokens"
New-Item -ItemType Directory -Path $tokens -Force | Out-Null
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_REMOTE_TOKEN.txt"
```

Load it in the terminal that starts the dashboard, next to the Conduit token and the page token (see [Start](#start); all variables are read once, at start). Use the name you put in `remote.tokenEnv`:

```powershell
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_DASHBOARD_REMOTE_TOKEN = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_REMOTE_TOKEN.txt" | ConvertTo-SecureString)).Password
```

```powershell
node dist/index.js --config "<path to dashboard.config.json>"
```

With the same file the value stays the same after a restart, and the phones stay paired. A **new value means every phone must be paired again**. Do not store it as a user environment variable: every program you start could read it.

When the variable is missing, empty, shorter than 32 characters, outside the token shape (see above), or holds exactly the same value as the Conduit token or the page token, the dashboard still starts, the remote Host stays off (every request to it gets 403; the dashboard on `127.0.0.1` is not affected and keeps using the page token), and you see one line before `listening`:

```text
{"t":"<ISO time>","event":"remote_disabled","reason":"too-short","variable":"CONDUIT_DASHBOARD_REMOTE_TOKEN"}
```

(`reason` is `not-set`, `empty`, `too-short`, `bad-shape`, `same-as-conduit` or `same-as-page`; the line names the variable of `remote.tokenEnv`, and no value is ever printed. For `same-as-conduit` and `same-as-page`, set a different random value in that variable, as above, and restart.)

### 3. Serve the dashboard with `tailscale serve`

This step is outside this repository and **unverified**: the Tailscale command line was not checked when this was written. Run `tailscale serve --help` and read what your installed version offers. What you need is an HTTPS listener of your tailnet name on a port other than 443 (for example 8443) that forwards to `http://127.0.0.1:<port>`, where `<port>` is the `port` of this dashboard's config (4791 in the example). Use Serve, never Funnel: Funnel publishes the service on the public internet. HTTPS for the tailnet may need to be enabled in Tailscale's admin settings (unverified; see Tailscale's own documentation).

Also unverified: which `Host` header `tailscale serve` passes to the dashboard on a port other than 443. The dashboard expects what a browser sends, `<name>.<tailnet>.ts.net:<port>`. If the service rewrites it, the dashboard answers 403 and logs `request_rejected` with reason `host`; the value of `remote.host` then has to be changed to what the service really sends (the log does not print the Host; see Troubleshooting below).

### 4. Put the pairing link on the clipboard

The dashboard never builds or shows the pairing link, so that the token is never on a page. This block puts the link `https://<remote.host>/#pair=<token>` on the clipboard and prints nothing. Replace the host (the same text as `remote.host`, with the port). It reads the token from the file of step 2, so it works in a new terminal:

```powershell
$tokens = "<your instance folder>\tokens"
$remote = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_REMOTE_TOKEN.txt" | ConvertTo-SecureString)).Password
Set-Clipboard -Value "https://dash.tail1234.ts.net:8443/#pair=$remote"
```

The link is the credential. Get it to your phone by a private route you trust (for example a clipboard that syncs between your own devices, or a note only you can read), and clear the clipboard afterwards (`Set-Clipboard -Value $null`). This does not clear the clipboard history of Windows (Win+V) or its sync to your other devices: delete the entry there too, and close the terminal. Anyone who holds the link can pair a browser.

### 5. Open the link on the phone

Open the link in the phone's browser, in a **new tab**. The page loads without a token (it holds no record data). On load it reads the `#pair=` fragment, stores the token in the browser's `localStorage` for that origin under the key `conduit-dashboard.pairing` (unless another token is already stored there; see below), and removes the fragment from the address bar at once, so it is not in the page's address any more. A fragment is never sent to a server. From then on every request the page makes carries the token in the header `X-Conduit-Dash-Token`, and the dashboard works as on the computer. The address bar then shows the page without `#pair=`; bookmark that address, not the link.

If you open the link in a tab where the dashboard page is already loaded, only the fragment changes and the page does not start again. The page listens for `hashchange` and takes a `#pair=` fragment first, before it reads the route: the fragment leaves the address bar, a well-formed value is stored (when no other token is stored), the "This browser is not paired." banner goes and the page asks the dashboard again with the new token, so you do not have to reload. A value outside the token shape is removed from the address too, but nothing is stored and the page stays unpaired. (Covered by unit tests with a fake window and, on `127.0.0.1`, by a browser test in Edge; not tried on a phone.)

A pairing link never replaces a stored token that still works. If the browser already holds another token for this address, the link's token waits in the open page and is used only after the server refused the stored one; then it is stored and the refused call is sent once more by itself. So after you changed the token, one opening of the new link is enough.

The pairing is per browser and per origin: a second phone or browser needs the link too. Both the remote Host and loopback use the same pairing, each with its own token: `https://<remote.host>` with the remote token, `http://127.0.0.1:<port>` with the page token ([Pair a browser](#pair-a-browser)). Neither token works at the other address. If you open a pairing link on `localhost` or `[::1]` by mistake, the page still removes `#pair=` from the address bar at once, but **stores and sends nothing**, and it tells you to open `http://127.0.0.1:<port>/` instead.

### Unpairing

- **One browser**: clear the site data (cookies and site data) of the `https://<remote.host>` origin in that browser. This removes the stored token. (For a browser on this computer: the site data of `http://127.0.0.1:<port>`.)
- **All browsers of the remote Host at once**: delete the remote token's file, create a new one (step 2), load it and restart the dashboard. Every such browser then gets 401 on its next request, forgets its stored token and shows **This browser is not paired** ([VIEWS.md](VIEWS.md#connection-states)). Pair again with a new link (step 4). The browsers on this computer use the page token and stay paired; to unpair those, see [Pair a browser](#pair-a-browser).
- **Remote access off**: remove `remote` from the config and restart, or stop the `tailscale serve` listener. (A variable shorter than 32 characters, outside the token shape, or equal to the Conduit token or the page token, also turns the Host off, with the log line above.)

### Troubleshooting (remote Host)

| What you see | Cause and what to do |
| --- | --- |
| The phone gets 403 for every request, the process logs `request_rejected` with reason `host` | The `Host` header is not exactly `remote.host`: another name, a missing or different port, upper case, or `tailscale serve` rewrote it (unverified, see step 3). Or the remote Host is off: look for a `remote_disabled` line at start. |
| One `remote_disabled` line at start (`not-set`, `empty`, `too-short`, `bad-shape`) | The variable named by `remote.tokenEnv` is not set in the terminal that started the dashboard, is empty, has fewer than 32 characters, or (`bad-shape`) holds a character outside `!` to `~` (a space, a tab or line break, a non-ASCII character) or is longer than 256 characters. Set a proper value and restart. |
| One `remote_disabled` line at start with reason `same-as-conduit`; the remote Host answers 403 | The variable named by `remote.tokenEnv` holds exactly the same value as the variable named by `tokenEnv` (the Conduit token). The remote Host stays off on purpose, so that a phone never holds the Conduit token; the dashboard on the computer works. Give the remote variable its own random value (step 2) and restart. |
| One `remote_disabled` line at start with reason `same-as-page`; the remote Host answers 403 | The variable named by `remote.tokenEnv` holds exactly the same value as the page token. The remote Host stays off on purpose, so that a lost phone does not force a new pairing of the browsers on this computer; the dashboard on the computer works. Give the remote variable its own random value (step 2) and restart. |
| The page loads but shows **This browser is not paired**, "Open the pairing link of this dashboard (conduit-dashboard, docs/SETUP.md, "Phone access (remote Host)")." (HTTP 401, log reason `remote-token`) | The token is missing or wrong: the browser was never paired, its storage was cleared, the variable's value changed, or the link carried the page token instead of the remote token. Pair again with a fresh link. |
| 403 on a request after the page loaded (log reason `remote-origin`) | The request's `Origin` is not exactly `https://<remote.host>`, or it has no JSON content type. Open the page through the `https` address of the remote Host, not through another name. |
| The link was opened but the browser is still not paired | The token has a character the browser changes in a fragment, or is longer than 256 characters, so the page does not store it; or the browser blocks the storage of this page (the page then says so). Use a hex, base64 or base64url value, or allow site data for this address. |
| `remote.tokenEnv must differ from tokenEnv: the remote token is not the Conduit token` at start | The two keys name the same variable. Use another name for `remote.tokenEnv`. |
| `remote.tokenEnv must differ from pageTokenEnv: the remote token is not the page token` at start | `remote.tokenEnv` names the variable of the page token (`pageTokenEnv`, or `CONDUIT_DASHBOARD_PAGE_TOKEN` when that key is absent). Use another name for `remote.tokenEnv`. |
| The dashboard does not start with `config does not match ...` after adding `remote` | `remote.host` or `remote.tokenEnv` does not fit the rules in [CONFIG.md](CONFIG.md#remote-optional-one-extra-host-for-phone-access). |

## Preview without Conduit

```powershell
node dist/test/devServer.js --port 4792
```

Needs only `npm run build` (the probe options need `npm run build:probe` run by hand too: `npm test` rebuilds the probe, but a build alone or `pack-check` leaves it absent). Serves the dashboard on `http://127.0.0.1:4792/` over the fake Conduit of the tests (synthetic data; no token to set, no config). It prints the pairing address of the preview, `preview: open http://127.0.0.1:4792/#pair=...`; open that address. The token in it is a fake one, written in the code. With `--down-file <path>`, writing `down` into that file makes the fake answer like a stopped Conduit, and any other text brings it back. All options: [SCRIPTS.md](SCRIPTS.md#disttestdevserverjs). This is test code: `npm start` never uses it.

## Component sheet

```powershell
node dist/index.js --components --config "<path to a config with a port>"
```

Open `http://127.0.0.1:<port>/components`. It reads only `port` and needs neither token nor Conduit. It shows every component in every state, both themes side by side.

## Contract test (against a running Conduit)

```powershell
$env:CONDUIT_DASHBOARD_CONFIG = "<path to dashboard.config.json>"
```

```powershell
$tokens = "<your instance folder>\tokens"
$env:CONDUIT_TOKEN_DASHBOARD = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt" | ConvertTo-SecureString)).Password
```

```powershell
npm run test:contract
```

Checks a live Conduit's read tools against the documented answer shapes. It writes no record, but each call adds one line to Conduit's call log. It is not part of `npm test`. It needs a Conduit with at least one loaded record kind; on a bare core without kinds it fails. It does not need the page token: it calls Conduit directly. It calls only the tools the shell itself forwards; tools that only a plugin calls (such as `dash_contexts` and `dash_hours`) are not called, so it does not need a Conduit that has them. What it calls and what it needs: [SCRIPTS.md](SCRIPTS.md#npm-run-testcontract). It was not run for this documentation (no live instance).

## Release build

```powershell
node scripts/pack-check.mjs
```

Builds the package, packs it to `release/conduit-dashboard-<version>.tgz`, unpacks it into a temporary folder and checks it, then prints a SHA256 and `pack-check: PASS`. It rebuilds `dist/` (and so removes `dist/test-probe/`); `npm test` afterwards works as it is, because its `pretest` step rebuilds the probe. Run `npm run build:probe` by hand only before `devServer.js --probe`. Details: [SCRIPTS.md](SCRIPTS.md#scriptspack-checkmjs).

## Troubleshooting

At start-up (the process prints `conduit-dashboard: refusing to start: <reason>` to stderr and exits with code 1):

| What you see | What to do |
| --- | --- |
| `no config: pass --config <path> or set CONDUIT_DASHBOARD_CONFIG` | Give the config path with `--config` or the environment variable. |
| `the config file cannot be read` | Check the path and that the file is readable. |
| `config is not valid JSON` | Save valid JSON as UTF-8. One leading byte order mark is accepted; a UTF-16 file (some editors) is not. |
| `config does not match dashboard.config.schema.json: ...` | A key is missing, wrong or extra. Compare with [CONFIG.md](CONFIG.md#keys). For `conduitUrl` use exactly `http://127.0.0.1:<port>/mcp`: `127.0.0.1`, not `localhost`, and the path `/mcp`. |
| `conduitUrl must be http://127.0.0.1:<port>/mcp (loopback only)` | `conduitUrl` has port 80, which is not supported. Give Conduit another port. |
| `conduitUrl is not a URL` | The port in `conduitUrl` is above 65535. |
| `environment variable <name> is not set` | Set a non-empty value for the variable named by `tokenEnv` (the Conduit token) in the terminal that starts the dashboard. Keep the value in the environment, never in a plain-text file. |
| `environment variable <name> is not set: it holds the page token (docs/SETUP.md, "Page token")` | The page token is missing or empty. Create it once and load it in the terminal that starts the dashboard ([Page token](#page-token)). With `pageTokenEnv` in the config, set the variable it names. |
| `environment variable <name> is not a valid page token (<reason>): use 32 to 256 printable ASCII characters without a space` | `<reason>` is `too-short` (fewer than 32 characters) or `bad-shape` (a space, a line break, a non-ASCII character, or more than 256 characters). Create a new one with the block in [Page token](#page-token). |
| ``environment variable <name> is not a valid page token: a browser changes the characters ", <, > and ` in a link, so use a value without them`` | The value has one of these four characters, so no browser could be paired with it. Create a new one with the block in [Page token](#page-token), or use a hex, base64 or base64url value. |
| `environment variable <name> holds the Conduit token: the page token must be a different value` | Both variables hold the same value. Create a page token of its own ([Page token](#page-token)). |
| `pageTokenEnv must differ from tokenEnv: the page token is not the Conduit token` | The two keys name the same variable, or `tokenEnv` is `CONDUIT_DASHBOARD_PAGE_TOKEN` while `pageTokenEnv` is absent. Use two names. |
| `config needs an integer port between 1024 and 65535` (with `--components`) | The config needs an integer `port` in that range; nothing else is read in this mode. |
| `dist/public/assets.json is missing: run npm run build` (a Node error with stack) | Build first. |
| `Error: listen EADDRINUSE: address already in use 127.0.0.1:<port>` (Node error, exit code 1) | The port is taken, perhaps by an earlier dashboard. Stop that process or choose another `port`. |

In the page:

| What you see | What to do |
| --- | --- |
| **Conduit is not reachable** | Check that Conduit is running and that `conduitUrl` uses its port and ends in `/mcp`. Also check the token value: the log line `conduit_connect_failed` with `kind` `unauthorized` means Conduit refused it. Select **Retry** to try immediately or wait for automatic recovery. |
| **Conduit has no dashboard client for this token** | Conduit accepts the token, but its client is not the dashboard client. Check the client's `role` and the top-level `dashboard` in Conduit's config ([Conduit side](#conduit-side)). |
| **This browser is not paired**, "Open the pairing link of this dashboard. If you set it up with conduit-assistant, its command "pair" opens it. Otherwise see conduit-dashboard, docs/SETUP.md, "Pair a browser"." (HTTP 401, log reason `page-token`) | The browser has no page token or an old one. Pair it: if you set the dashboard up with conduit-assistant, run its command `pair`, which opens the pairing link; otherwise follow [Pair a browser](#pair-a-browser). |
| **This browser is not paired**, "Open the dashboard at http://127.0.0.1:<port>/ instead." | You opened `http://localhost:<port>/`, where the page keeps and sends no token. Use the address in the message. |
| **This browser is not paired**, "This browser blocks the storage of this page, so it cannot be paired." | Allow site data for `http://127.0.0.1:<port>` in the browser, then pair it. |
| **Server config changed: reload the page.** | Select **Reload** to use Conduit's current configuration. |
| **This view is not available** (an addon view) | The addon may be disabled or Conduit restarted with other addons. Reload the page. |
| **No answer within 10 s** after confirming Generate | The dashboard reloads the job list. If the job is **pending**, the start is still running. Wait a minute and select **Refresh**. |
| **No answer within 10 s; the import may have run.** | Check the outcome in Conduit before importing again. |
| **The data was written** after an import | Conduit wrote the data but could not answer as usual. Check the records; do not import the file again unless they are missing. |
| **The write is not finished** after an import | Conduit completes the write at its next start. Restart Conduit, then check the records before you import again. |
| **The write did not finish** after an import | Nothing, or only a part, is written. The text shows Conduit's message. Check the records before you import again. |
| **The action failed** after an import, with "The data may have been written." | The page does not know whether something was written. Check the records before you import again; Conduit's log has the reason. |
| **Conduit refused the write** after an import | The text gives the code, the message and up to three places in the data. Correct the file or the values, then import again. |
| **The output file could not be written. Check the output folder and free disk space (Conduit's log has the reason), then press Check again soon.** (Jobs) | The job is done at the external service, but Conduit could not store its file: the output folder is missing or was moved, another program holds the file, or the disk is full. Fix that and press **Check** again; the service may delete the result after a while. |
| **Showing the newest ... of ... jobs. Older jobs, also paid ones, are not listed.** | The addon has more jobs than one answer holds. The page cannot show the older ones. |
| **The cost is unknown.** | Select **Cancel**. Generation requires a USD estimate in the draft. |
| **No preview** after a timeout or connection loss | Select **Show image** again when the connection is available. |
| **Jobs could not be read**, **Jobs could not be loaded** or **This job could not be read** | Select **Refresh** to request a fresh list. |
| **Not available** on a plugin page | The plugin is not active on the current Conduit connection (Conduit does not advertise all its tools). |

For what each screen does, see [VIEWS.md](VIEWS.md).

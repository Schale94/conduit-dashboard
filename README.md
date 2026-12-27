# Conduit Dashboard

The local web page for [AI Cortex Conduit](https://github.com/Schale94/ai-cortex-conduit), a server that gives the AI coding tools on your computer one shared memory of structured records. The dashboard shows those records, lets you add, edit and close them, shows the latest calls the AI tools made today, and runs the views of addons.

**Want an assistant that is ready to use?** Take [Conduit Assistant](https://github.com/Schale94/conduit-assistant) instead. It already includes this dashboard and the core, so you download only that repository. Take this repository if you run [AI Cortex Conduit](https://github.com/Schale94/ai-cortex-conduit) with your own record types, or want to build your own screens on the dashboard.

![The home page of the dashboard in Conduit Assistant: the state of the server, today's calls of the AI tools, and the number of records of each kind.](docs/images/assistant-dashboard.png)

*The dashboard as Conduit Assistant shows it, with made-up data. The screens Sessions and Hours, the menu entries and the Recurring card come from the assistant; this repository alone does not have them.*

**For you if** you run Conduit. Without it the dashboard has nothing to show, except a [preview](#preview-without-conduit) with synthetic data.

**What it does not promise**

- It is early access, tested on Windows 11 only.
- Its page token keeps out other Windows accounts and other web pages, not programs that run under your own account: they can use it, also to start paid addon jobs.

**Start here:** the [Quick start](https://github.com/Schale94/ai-cortex-conduit/blob/main/docs/QUICKSTART.md) of Conduit sets up both.

How it works: a small Node process on `127.0.0.1` connects to Conduit with its own token and serves the page. The browser talks only to this process. The process stores nothing; the browser keeps your theme choice and the token it was paired with.

This repository is the **shell**: Home, record tables with filters and paging, write forms, addon reports, file uploads and job pages, both themes, and a plugin mechanism. Screens that belong to one particular setup are not here: another entry point can add them as a plugin ([docs/PLUGINS.md](docs/PLUGINS.md)). Started as `node dist/index.js`, the shell registers no plugin.

## What it needs from Conduit

- A Conduit instance whose MCP endpoint is `http://127.0.0.1:<port>/mcp` (Streamable HTTP, loopback only).
- A client entry in Conduit for this dashboard, with a token that Conduit accepts for the dashboard tools. A token Conduit does not know shows **Conduit is not reachable**; **Conduit has no dashboard client for this token** appears when Conduit accepts the token but the client is not the dashboard client. In both cases the dashboard keeps retrying.
- The tools the dashboard calls: `dash_meta` (required; it describes the kinds, write tools, addons and limits), `dash_records`, `get`, `dash_calls` and `status` (core reads), the write tools that `dash_meta` lists (`add_<noun>`, `edit_<noun>`, `close_<noun>`), and for addons `task`, `task_help`, `dash_addon_jobs` and `dash_addon_input`. The full list and when each is proxied is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#the-api-the-process-serves).

In Conduit's config add a client with `"role": "dashboard"` and a top-level `"dashboard": {}`, and restart Conduit; see its [Setup](https://github.com/Schale94/ai-cortex-conduit/blob/main/docs/SETUP.md#dashboard). The quick start config has both.

## Status

Version 0.3.1 (0.3.0 was the first public release), licensed under Apache-2.0 ([LICENSE](LICENSE)). The shell API version for plugins is `0.1.0`. See the [changelog](CHANGELOG.md) and [security notes](SECURITY.md).

Copyright 2026 Dominik Šadek

## Requirements

- Windows 11 (the commands below are PowerShell; the code itself has no Windows-only parts, but it is untested elsewhere).
- Node.js 22 or later (developed on 25.8.1) with npm.
- A web browser. A current Chromium-based browser (Chrome, Edge, Brave; version 111 or later) also shows the 200 ms cross-fade of the theme switch; in other browsers the theme changes at once ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#theme-switch-and-its-cross-fade)). Pairing was tried in Brave, Edge and Chrome on Windows, not in Firefox.
- For normal use: a running Conduit as above. For a look without Conduit: nothing else (see the preview below).

## Quick start

Download this repository (on GitHub: **Code > Download ZIP**, or `git clone`) and open PowerShell in its folder; run the commands there. If PowerShell refuses `npm` because script execution is disabled, type `npm.cmd` instead of `npm`.

1. Install the locked dependencies and build.

   ```powershell
   npm ci
   ```

   ```powershell
   npm run build
   ```

2. Check the build. `npm test` first builds the synthetic probe plugin that some tests need (npm runs the `pretest` script, `npm run build:probe`, by itself), so nothing else is needed between the build and the tests.

   ```powershell
   npm test
   ```

   The tests do not compile the sources: after a source change run `npm run build` again. They leave no temporary folders behind. Expected: `tests 230`, `pass 229`, `fail 0`, `skipped 1` (the skipped test needs a Windows privilege for file links; see [docs/TESTING.md](docs/TESTING.md)).

   Optional: `npm run test:e2e` builds again and runs the browser tests in the installed Microsoft Edge (headless, against a local fake Conduit on `127.0.0.1:4793`; override with `E2E_PORT`). It is separate from `npm test`; see [docs/TESTING.md](docs/TESTING.md#browser-tests).

3. Write a config file. Copy [examples/dashboard.config.json](examples/dashboard.config.json) to a folder of your own, for example the settings folder of your Conduit instance (step 4 needs its path), set `port` and `conduitUrl`, and keep `tokenEnv` equal to the name of the environment variable that holds the Conduit token. All keys are in [docs/CONFIG.md](docs/CONFIG.md). Two keys are optional. `pageTokenEnv` names the environment variable of the page token (default `CONDUIT_DASHBOARD_PAGE_TOKEN`; the token itself is always required, see step 4). `remote` adds a second Host for opening the dashboard from your phone through `tailscale serve` in a private tailnet (not tried end to end); it needs its own token (a value different from the Conduit token and from the page token; if it equals one of them the remote Host stays off) and a one-time pairing of the phone, and is described in [docs/SETUP.md](docs/SETUP.md#phone-access-remote-host) and [docs/CONFIG.md](docs/CONFIG.md#remote-optional-one-extra-host-for-phone-access). Without `remote` the dashboard answers only `127.0.0.1` and `localhost`.

4. The dashboard needs two tokens: the Conduit token, and the **page token** that every request of the page that reads or changes data must carry. Create the page token once, as described in [docs/SETUP.md](docs/SETUP.md#page-token). Keep the Conduit token in an encrypted file of the same kind, `tokens\CONDUIT_TOKEN_DASHBOARD.txt` (Conduit's Quick start makes both files; without it see [docs/SETUP.md](docs/SETUP.md#conduit-side)). `<your instance folder>` below is the folder of your Conduit instance. Then load both in the terminal that starts the dashboard, and start it. The dashboard writes neither value to a file.

   ```powershell
   $tokens = "<your instance folder>\tokens"
   $env:CONDUIT_TOKEN_DASHBOARD = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_TOKEN_DASHBOARD.txt" | ConvertTo-SecureString)).Password
   $env:CONDUIT_DASHBOARD_PAGE_TOKEN = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath "$tokens\CONDUIT_DASHBOARD_PAGE_TOKEN.txt" | ConvertTo-SecureString)).Password
   ```

   ```powershell
   node dist/index.js --config "<path to dashboard.config.json>"
   ```

   `npm start` runs the same command (`npm start -- --config "<path>"`, or set `CONDUIT_DASHBOARD_CONFIG`). The process prints one JSON line per event; with a working Conduit you see `listening` and then `conduit_connected` (examples in [docs/SETUP.md](docs/SETUP.md#start)). Without one of the tokens it does not start and names the missing variable. Ctrl+C stops it.

5. Pair your browser once ([docs/SETUP.md](docs/SETUP.md#pair-a-browser)). This opens the dashboard. Afterwards open `http://127.0.0.1:<port>/` (the example config uses 4791), not `http://localhost:<port>/`: the page keeps no token there. If Conduit is not up yet, the page shows a banner and fills itself in once Conduit answers.

### Preview without Conduit

Needs only step 1 (install and build). A development server runs the dashboard against the synthetic fake Conduit of the tests. You set no token and write no config: it uses fake tokens written in the code. It is test code and is never started by `npm start`.

```powershell
node dist/test/devServer.js --port 4792
```

Open the address it prints. It pairs the browser with this preview. More options of this server are in [docs/SCRIPTS.md](docs/SCRIPTS.md#disttestdevserverjs).

### Component sheet

Every UI component in every state, both themes side by side. It needs step 1, reads only `port` from the config and needs neither token nor Conduit.

```powershell
node dist/index.js --components --config "<path to a config with a port>"
```

Open `http://127.0.0.1:<port>/components`.

## Repository layout

| Folder or file | What it holds |
| --- | --- |
| `src/` | TypeScript sources. The server process is the files directly in `src/`; `src/client/` is the browser code; `src/build/` the asset build step; `src/test/` the tests, the fake Conduit and the probe plugin. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). |
| `public/` | Hand-written page sources: `index.html`, `components.html`, `app.css`. Copied into `dist/public/` by the build. |
| `config/` | `dashboard.config.schema.json`, the JSON Schema of the dashboard's config file. |
| `examples/` | `dashboard.config.json`, an example config. |
| `e2e/`, `playwright.config.ts` | The browser tests (`npm run test:e2e`) and their server and test plugin. See [docs/TESTING.md](docs/TESTING.md#browser-tests). |
| `scripts/` | `clean.mjs` (build helper) and `pack-check.mjs` (release check). See [docs/SCRIPTS.md](docs/SCRIPTS.md). |
| `docs/` | Documentation (index below). |
| `dist/` | Build output (ignored by git): compiled server, `dist/public/` with the browser modules and `assets.json`, `dist/test/` and `dist/test-probe/`. |
| `test-results/` | Output of the browser tests (ignored by git). |
| `release/` | Output of `scripts/pack-check.mjs` (ignored by git). |
| `CHANGELOG.md`, `SECURITY.md` | Changes and security notes. |
| `CONTRIBUTING.md`, `.github/` | How to report a problem or propose a change, and the issue forms. |
| `LICENSE` | The Apache License 2.0. |

## Documentation

| Document | Read it for |
| --- | --- |
| [docs/SETUP.md](docs/SETUP.md) | Install, build, the page token, run, pairing a browser, phone access through `tailscale serve`, release build, troubleshooting. |
| [docs/CONFIG.md](docs/CONFIG.md) | Every config key (including the optional `pageTokenEnv` and `remote`), the config path, environment variables and command-line arguments. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules, data flow, the HTTP API of the process, error handling, where state lives, what is deliberately not here. |
| [docs/VIEWS.md](docs/VIEWS.md) | What each screen does and how to use it, keyboard and themes. |
| [docs/PLUGINS.md](docs/PLUGINS.md) | The plugin interface and how an entry point adds a plugin. |
| [docs/SCRIPTS.md](docs/SCRIPTS.md) | Every npm script and every file in `scripts/`. |
| [docs/TESTING.md](docs/TESTING.md) | How to run the tests (unit and browser), what they cover, known gaps. |

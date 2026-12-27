# Plugins

How the dashboard shell takes a plugin, as built in version 0.3.1 (shell API `0.1.0`).

For the author of a plugin or of a private entry point. The shell's own structure is in `docs/ARCHITECTURE.md` of the repository (not shipped in the package).

A plugin has two parts: a **server descriptor** and a **browser client** that is already built. Both are chosen in the code of an entry point. The config has no key for plugins. The public entry point of this package (`dist/index.js`) registers none.

## Entry point

```ts
import { fileURLToPath } from "node:url";
import { productionDeps, runDashboard, type DashboardPlugin } from "conduit-dashboard";

const examplePlugin: DashboardPlugin = {
  id: "example",
  shellApi: "^0.1.0",
  readTools: ["example_read"],
  assetsDir: fileURLToPath(new URL("./public/", import.meta.url)),
};

const result = await runDashboard({
  ...productionDeps(),
  argv: process.argv.slice(2),
  env: process.env,
  plugins: [examplePlugin],
});

if (!result.ok) {
  process.stderr.write(`refusing to start: ${result.error}\n`);
  process.exitCode = 1;
} else {
  const stop = () => void result.stop().finally(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
```

`runDashboard` reads the same `--config`, `CONDUIT_DASHBOARD_CONFIG` and `--components` as the public entry point. It also needs the same two tokens in `env`: the Conduit token (the variable named by `tokenEnv`) and the page token (the variable named by `pageTokenEnv`, default `CONDUIT_DASHBOARD_PAGE_TOKEN`); without one of them it returns `{ ok: false, error }`. `result.stop()` closes the HTTP server and ends the session at Conduit; when Conduit does not answer that, it takes up to 2 s, so wait for it before the process exits, as above.

## What a plugin may import

| Import | Where | What it gives |
| --- | --- | --- |
| `conduit-dashboard` | server entry | `runDashboard`, `productionDeps`, `SHELL_API_VERSION`, `DASHBOARD_VERSION`; types `DashboardPlugin`, `RunDeps`, `RunResult`, `DashboardClientPlugin`, `Registration`, `ShellApi`, `ViewContext`, `Meta` |
| `conduit-dashboard/package.json` | server entry | the package's version, for a pin check |
| `conduit-dashboard/client-types` | browser client, `import type` only | the plugin contract types and the core types a plugin uses |

Importing `conduit-dashboard` starts nothing and reads nothing. `conduit-dashboard/client-types` has types only, so there is nothing to import at run time: the browser client gets everything it runs through `ShellApi`.

## Server descriptor

| Field | Meaning |
| --- | --- |
| `id` | `^[a-z][a-z0-9-]{0,31}$`, unique among the registered plugins |
| `shellApi` | the shell API range the plugin needs |
| `readTools` | the MCP read tools the plugin's screens call |
| `assetsDir` | the folder of the built browser client, with its own `assets.json` |

### Start-up refusals

The plugins are checked before anything is served and before a Conduit session is opened. A problem refuses the start: `runDashboard` returns `{ ok: false, error }` with the text `plugin <id>: <problem>`. The problems:

- the id does not match the grammar, or a plugin with this id is already registered;
- the shell API range is not supported;
- `readTools` is not a list of names, or `assetsDir` is not a folder path;
- a read tool is not a tool name or is listed twice;
- a read tool is a core read tool (`dash_meta`, `dash_records`, `dash_calls`, `status`, `get`), has the shape of a generated write tool (`add_…`, `edit_…`, `close_…`), is an addon tool (`task`, `task_help`, `dash_addon_jobs`, `dash_addon_input`), or is already a read tool of another plugin;
- `assetsDir` has no `assets.json`, or the file resolves outside `assetsDir`;
- `assets.json` is not an asset list, lists a name that is not a flat asset name (or lists itself), lists a name twice, gives a name no type, or does not list `index.js`.

With `--components` the plugins are not checked and nothing of them is served.

### Availability on a session

At each connection the dashboard fetches the session's tool list. A plugin is **active** while the session advertises every tool of its `readTools`. If the list cannot be fetched, no plugin is active and a warning is logged.

- A read tool of an active plugin is proxied through `POST /api/<tool>`.
- A read tool of an inactive plugin on a ready session answers 404 with the code `UNAVAILABLE_PLUGIN` and no MCP call. The answer carries `x-dashboard-error`, and the page does not treat it as a lost connection.
- While a ready session exists, every API answer carries `x-dashboard-plugins`: the active ids joined by `,`, possibly empty.

## Assets and routes

`assets.json` has this shape. Only `name` and `type` are read.

```json
{ "assets": [
  { "name": "index.js", "type": "text/javascript; charset=utf-8" },
  { "name": "example.css", "type": "text/css; charset=utf-8" }
] }
```

- A name is flat: letters, digits, `-` and `_` with one or more extensions, and no separator.
- Each listed name is served by GET at `/plugins/<id>/<name>`, in the dashboard only. Other files of the folder are not served.
- A file whose real path (links resolved) lies outside `assetsDir` answers 404 and is logged.
- Every `.css` name is a stylesheet of the plugin. The page loads them in manifest order.
- With plugins registered, the server generates `/plugins.js`, which imports each plugin's `/plugins/<id>/index.js`. If an `index.js` can no longer be read, the server answers the empty list instead and logs `plugins_module_stub`.

The page's Content Security Policy limits scripts, styles and connections to the same origin, so a plugin ships its styles as `.css` files and its code as modules.

## Browser client

`index.js` has a default export of the type `DashboardClientPlugin`:

```ts
import type { DashboardClientPlugin } from "conduit-dashboard/client-types";

const plugin: DashboardClientPlugin = {
  id: "example",
  shellApi: "^0.1.0",
  install(api) {
    return { active: (meta) => Object.hasOwn(meta, "example"), screens: [] };
  },
};

export default plugin;
```

A plugin is fully trusted code: it runs in the page, can call every tool the page can call, also a paid start, and can read the token of the browser.

Before it installs a plugin, the page checks that the module's `id` and `shellApi` are the ones the server registered, that the range is supported and that `install` is a function. It loads the stylesheets and then calls `install(shellApi)` once. A plugin that fails a check, throws, or returns a registration of the wrong shape is not installed, and Home shows a warning.

A plugin contributes only while its id is in the last `x-dashboard-plugins` and `active(meta)` is true. `meta` is the answer of `dash_meta`; the plugin checks the fields it needs itself.

### Registration: five extension points

1. **`active(meta)`**: whether the plugin applies to this Conduit.
2. **`screens`**: `{ name, parse(arg, query), format(route), render(ctx, el, route), navKey(route) }`.
   - The address is `#/<name>[/<arg>][?<query>]`. `name` matches `^[a-z][a-z0-9-]{0,31}$`, is not `home`, `records`, `form`, `addon` or `notfound`, and is unique across plugins.
   - `parse` returns `{ args }`, or null for "Page not found". A third path segment is never found.
   - `format` returns a hash that starts with `#/` and that `parse` reads back.
   - A screen of an inactive plugin shows "Not available" and makes no call.
3. **Navigation**: `nav(meta, state)` returns sections of entries (`key`, `label`, `icon`, `href`, optional `mark`). A section without a label joins the first group. `state.current` is the plugin's key of the current page and `state.due` the ids set with `ctx.setDue`. `formHighlight(meta, tool)` and `navKeyFor(route)` name the entry to mark on a core form and on a Records page with a preset. A mark's class comes from the plugin's CSS. An `href` starts with `#/`.
4. **`home`**: `sections` (each `{ title, render(ctx, slot) }`), `callsAction(meta)` (the link of "Today's calls") and `callHash(meta, line)` (where a row of "Today's calls" leads).
5. **`resolvePreset(meta, kind, preset)`**: a Records template `{ crumb?, label?, columns?, order?, where? }`.
   - `preset` null asks for the kind's default template; its `where`, `crumb` and `label` are not used.
   - `columns` is used exactly as given (names, order and length): the shell does not add `id` and does not shorten the list, so include `id` if the table should show it. An absent or empty `columns` gives the shell's default: `id` plus the kind's top-level scalar fields in schema order (no `kind`, `schemaVersion`, objects or arrays), at most 12 columns in all. The table scrolls sideways when the columns do not fit. The default template's `columns` also choose the fields of the close form's record summary (without `id`).
   - A preset is the address parameter `menu`. The template's `where` is a fixed filter of every query of the view.
   - `"unresolved"` (or no visible plugin that knows the preset) shows a note with a link to the unfiltered records and reads nothing.

A throw is contained, so a plugin never breaks the shell:

- from `nav`, `formHighlight`, `navKeyFor`, `callsAction`, `callHash` or `resolvePreset` (or `active`, which then counts as false): the shell goes on without that contribution;
- from a Home section's `render` (also a rejected promise): that section's slot shows "This section failed" and the rest of Home is unaffected;
- from a screen's `render`: the page shows the card "This view failed" with the message; the navigation still works.

Values a plugin returns are checked before use: a navigation entry needs string `key`, `label` and an `href` that starts with `#/` (otherwise the entry is left out); its `icon` must be a name of the shell's icon set (otherwise `layers` is drawn); a mark's `className` must match `^[a-z][a-z0-9-]{0,40}$`. A `callsAction` or `callHash` result must also start with `#/`.

## ShellApi and ViewContext

`install` gets a frozen object:

- `version`, `el`, `icon` (the element helper builds nodes and text only: no HTML string is parsed, and `script`, `style`, `iframe`, `link`, `meta`, `base`, `svg` and similar tags are refused; `href` must start with `#`);
- `ui`: `badge`, `button`, `card`, `dl`, `emptyState`, `link`, `note`, `progress`, `setLoading`, `stat`, `table`;
  - `table` gives every sort button a stable `data-focus-key="sort:<column key>"`. When the plugin's `onSort` changes the hash and the shell draws the same screen again (the same route key), keyboard focus returns to the same column's new sort button, else to another enabled sort button on the screen, else to the content region `#main` (details: "Keyboard focus after sort and paging" in `docs/ARCHITECTURE.md` of the repository). Focus the user moved elsewhere while the screen loaded is left alone. A table the plugin re-draws itself without a hash change does not get this. The shell's pager is not part of `ui`, so the `pager:` keys are the shell's own;
- `format`: `addDays`, `formatDate`, `formatDateTime`, `formatHM`, `formatTime`, `isDate`, `isoWeek`, `plural`;
- `openDetail`, `outcomeTone`, `recordsHash`, `formHash`, `formatHash`.

The full types (`Meta`, `ViewContext`, `Registration`, `ShellApi` and the rest) are in the package's `dist/client/pluginTypes.d.ts`, imported as `conduit-dashboard/client-types`.

`render` of a screen and of a Home section gets a `ViewContext`: `meta`, `call`, `panel`, `toasts`, `header`, `go`, `navigate`, `current`, `onLeave`, `onReconnect`, `refreshMeta`, `setDue`. After an `await`, check `current()` before drawing.

## Version and range

`SHELL_API_VERSION` is the version of this contract. A range is an exact `X.Y.Z`, which needs that version, or `^0.Y.Z`, which needs the same minor and at least that patch. The server checks the descriptor's range at start, and the page checks the module's range before `install`. The two ranges of one plugin are the same string.

Checked against the code on 2026-12-18: `src/dashboardPlugins.ts`, `src/api.ts`, `src/server.ts`, `src/run.ts`, `src/lib.ts`, `src/client/pluginTypes.ts`, `src/client/pluginBoot.ts`, `src/client/pluginState.ts`, `src/client/hash.ts`, `src/client/app.ts`, `src/client/el.ts` and `src/client/shellApi.ts`; the `columns` rule against `src/client/records.ts` and `src/client/viewForm.ts` on 2026-12-21. This file is shipped in the package, so it links to no other document.

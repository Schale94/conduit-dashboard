# docs

Documentation of Conduit Dashboard as the code is. Start with the [repository README](../README.md) (what it is, quick start, layout).

| Document | Read it for |
| --- | --- |
| [SETUP.md](SETUP.md) | Requirements, install, build, test, the page token, run, pairing a browser, phone access (the optional remote Host), preview, component sheet, contract test, release build, troubleshooting. |
| [CONFIG.md](CONFIG.md) | The config file: every key with type, default and effect (including the optional `pageTokenEnv` and `remote`); how the config is found; environment variables; command-line arguments; the fixed values that are not configurable. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules and their responsibility, the HTTP API the process serves, its request checks (Host, Origin, token) and its proxy rules, pairing in the page, the data flow of connect, load, sort, page and write actions (with the Records column rule), keyboard focus after sort and paging, the theme switch and its cross-fade, the plugin interface in short, where state lives, error handling, logging, what is deliberately not here. |
| [VIEWS.md](VIEWS.md) | What each screen does and how to use it; connection states; themes, keyboard and contrast. |
| [PLUGINS.md](PLUGINS.md) | The plugin interface in full: descriptor, entry point, assets, the five extension points, the shell API, versions. Shipped in the package. |
| [SCRIPTS.md](SCRIPTS.md) | Every npm script, every file in `scripts/`, and the programs under `dist/` you can run by hand: arguments, output, exit codes, refusals, what they write. |
| [TESTING.md](TESTING.md) | How to run the tests, what each test file covers, the test support code, temporary folders, known gaps. |

Also in the repository root: [CHANGELOG.md](../CHANGELOG.md), [SECURITY.md](../SECURITY.md), [CONTRIBUTING.md](../CONTRIBUTING.md) (how to report a problem or propose a change) and [LICENSE](../LICENSE) (Apache License 2.0).

One place per fact: a document that needs a fact from another links to it instead of repeating it.

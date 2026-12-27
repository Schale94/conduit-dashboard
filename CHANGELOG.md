# Changelog

## 0.3.1 (2026-12-27)

- The page of a browser that is not paired, at `127.0.0.1`, also names the command `pair` of conduit-assistant, which opens the pairing link. The text on the remote Host is unchanged.

## 0.3.0 (2026-12-26)

First public version.

- Shows the records of a running Conduit: Home with counts and today's latest calls, a table per kind with filters, sort and paging, and a detail panel with links between records.
- Adds, edits and closes records with forms made from Conduit's schemas. An edit sends only what you changed.
- Runs the views of addons: reports, file imports, and jobs with a confirmation before a paid start.
- Needs a token for every request that reads or changes data (the page token on this computer); each browser is paired once.
- Optional phone access inside a private tailnet, with a token of its own (not tried end to end; see docs/SETUP.md).
- System, dark and light themes, keyboard control and support for reduced motion.
- Takes plugins that add screens ([docs/PLUGINS.md](docs/PLUGINS.md)).
- A preview with synthetic data, unit tests, browser tests and an optional read-only check against a running Conduit.

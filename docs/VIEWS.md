# Views

What each screen of the dashboard does and how to use it. Everything shown comes from Conduit's `dash_meta` and tool answers; the shell knows no kind, field or addon by name. A plugin can add screens, navigation entries, Home sections and Records presets ([PLUGINS.md](PLUGINS.md)); this page describes the shell alone. How the views get their data: [ARCHITECTURE.md](ARCHITECTURE.md#data-flows).

## Layout

A sidebar on the left (brand, navigation, theme switch), a header (crumb, title, actions, the **Find** form) and the page. A banner area under the header shows the connection state. "Skip to content" is the first Tab stop: Enter moves keyboard focus to the page and leaves the address as it is.

The sidebar lists, in order: **Home**; any plugin entries; **Records** with one entry per kind (its record count, or `blocked` / `…` while the kind is not loaded; external kinds, those Conduit reports as `part: external`, have their own icon and are announced as "external" to screen readers; `blocked` is the kind's state "blocked", and `…` stands for any other state that is not `ok`, such as `writing`); **Addons** with each enabled addon's views and an **About** button. A Conduit with no kinds has no Records group.

The address (`#/...`) holds the view and its arguments, so Back, Forward, reload and copying the address all work ([hash grammar](ARCHITECTURE.md#the-url-hash)).

## Home

Four stat cards (Conduit running or degraded with its version; total records over the number of kinds; how many kinds are blocked; open connections), banners for a degraded Conduit and for the warnings of `status`, the kinds with their record counts, and today's latest calls (up to 10 lines of `dash_calls`, newest first). Plugin sections are drawn next to the kinds. `dash_meta` is fetched again on every Home load. If a plugin failed to install, one warning per plugin appears at the top.

## Records

One kind's table, from the sidebar.

- **Filters**: on scalar fields (not arrays, objects, date-times or the fixed envelope fields), each an exact-match (`eq`) test whose value is typed by the field's schema (a number field takes a number, and so on); a value that does not fit the type is reported at that filter. At most 8 per address.
- **Sort**: click a column header (scalar columns and `id`), or Tab to it and press Enter or Space; Conduit does the sorting. A second activation of the same header reverses the order. After the table is drawn again, keyboard focus is back on that column's sort button, so pressing Enter again reverses the sort ([Themes and keyboard](#themes-and-keyboard)).
- **Paging**: 50 rows per page; the page controls follow the `offset`. **Previous** returns to the exact start of the page before (remembered in memory for the query, so it is exact after a cut page); without that history it goes back 50 rows. When Conduit cuts an answer at its size limit the page holds fewer rows and the next page continues exactly after them. After a page change keyboard focus stays on the pager button you used; on the last page, where **Next** is disabled, it goes to **Previous** (and on the first page, where **Previous** is disabled, to **Next**).
- **Columns**: when a plugin gives the kind a template with a `columns` list (a Records preset, or the kind's default template; in a plugin's setup that list is the `columns` of the kind in Conduit's `dashboard.kinds` config), the table shows exactly those columns in that order. The shell does not add `id` to such a list: if `id` is missing from it, the table has no `id` column (add `id` to the list to get one). Without a template, or with an empty list, the table shows `id` and then every top-level scalar field of the kind's schema (text, choice, date, date and time, number, whole number, yes/no) in schema order, leaving out `kind`, `schemaVersion`, objects and arrays, up to **12 columns** in all (`id` plus 11 fields). Fields after the eleventh are not columns; the detail panel shows them. 12 is the same maximum as a configured `columns` list, so a default table is never wider than a configured one may be. Details: [ARCHITECTURE.md](ARCHITECTURE.md#flow-records-load-sort-page).
- **Width**: when the columns are wider than the page, the table scrolls sideways inside its frame (use the scroll bar, Shift with the mouse wheel, or a touchpad swipe); no column is hidden. The header row stays at the top when the table scrolls down. A cell stays on one line, and a long value is cut with "…" (open the row to read it in full).
- **Detail**: a row opens the detail panel (click, or Enter on a focused row). Links in a record open the linked record. **Edit** and **Close** open the forms where the kind allows them.
- **Find** (header): choose a kind, type an exact record id and press Find. An id is lowercase letters, digits, `_` and `-`, at most 64 characters.

## Forms

One form per write tool that `dash_meta` lists for a kind (`add`, `edit`, `close`); the fields are generated from the tool's input schema. There are no forms for anything else.

- Edit and close load the record first and send its hash (`expectedHash`); if the record changed meanwhile you are told to reload it and enter the change again.
- The close form shows a summary of the record above its fields: the same columns as the kind's table (the plugin's default template for the kind, else the default columns), without `id`. With the default that is up to 11 fields.
- An edit sends only what you changed. A field you do not touch is never sent, and never an error, also when the form cannot show its value (an object, or a list of objects). When nothing differs from the record the form says "Nothing to change: no field differs from the record".
- In a list, the rows you do not touch stay exactly as they were, with their spaces and also when they are empty. In rows you add or change, spaces at the ends are cut, and empty ones are left out. If only empty rows are left, the list counts as empty.
- A list that the record must have can be empty, in an add form too, unless its schema asks for a minimum number of items. An optional list is cleared with **Remove**; emptying its rows gives "Empty: use Remove to clear this field".
- A new record that needs a field the form cannot show cannot be added here: that field says "This field cannot be entered in a form".
- A text field is a multi-line field when its schema allows more than 200 characters; in every other text field Enter submits the form. Multi-line is also any text or list row that already has a line break when it is loaded, so the break is kept when you edit it (`\r\n` becomes `\n` in a text you change).
- An incomplete date or a number the browser cannot read is an error at its field ("Enter a complete date", "Enter a whole number" or "Enter a number"), also in an optional field, and nothing is sent. When the rows of a list are drawn again (**Add item**, or removing a row), a row with such a text goes back to its last readable value. A field with **None** or **Remove** switched on is not checked.
- A link field is a list of the first 200 records of the linked kind, in order of their ids; a record after those cannot be chosen here.
- A form keeps its request key while the data stays the same, so submitting again after a lost answer is safe. The key changes when the data changes.
- Errors from Conduit are shown at the field they name, or as a form message.
- After a successful write the form shows the result with links to the written record and every record it derived or closed.

## Addons

Enabled addons that have views appear in the sidebar.

- **About** shows what Conduit lists for the dashboard about the addon, as text.
- A **report** view shows its controls (date, select, number, text) filled from the address; press **Run** to call it. The answer is drawn as cards, a table or a list. Control values stay in the address; the result stays on screen across a lost connection.
- An incomplete date or an unreadable number in a control, also an optional one, is an error at that control ("Enter a complete date." or "Enter a number.") and nothing is sent. An upload view shows it while you type and keeps **Import** disabled.
- An **upload** view (for example a post-analytics import) has the same controls plus a file field. Choose a file and press **Import**. The dashboard checks the file's size against the addon's limit before sending and clears the file field when a result arrives. If the answer times out or the connection drops, check the outcome before importing again.
- When an **import fails**, the result area says what is known about the write:
  - **The data was written**: Conduit wrote it but could not answer as usual. Check the records before you import again.
  - **The write is not finished**: Conduit completes it at its next start. Restart Conduit, then check the records before you import again.
  - **The write did not finish**: nothing, or only a part, is written. Check the records before you import again.
  - **Conduit refused the write**: with the code, the message and up to three places in the data. For a value that looks like a secret you see only its place and the name of the pattern, never the value.
  - An addon's service that did not answer as expected, something not found, or an action that cannot run now has its own title with Conduit's message.
  - Refused arguments are shown at their control or above the button, as in a report. For any other internal error the page says "The action failed" and "The data may have been written. Check the records before you import again.": it does not know whether something was written.

  After a failed import the chosen file stays in the file field.

## Jobs

A **jobs** view (under the addon's name in the sidebar) lists generation jobs, newest first, grouped by state. The page shows the 50 newest jobs of an addon and says when there are more: "Showing the newest 50 of 73 jobs. Older jobs, also paid ones, are not listed." The older ones cannot be opened here.

- Drafts are created by a model client; the dashboard has no form for a draft.
- Review a draft, its USD estimate and, when available, the input under **Show image**. If the image has changed since the draft, **Generate** disappears.
- **Generate** opens a confirmation naming the addon and the estimate; confirm to send **one** paid start. With an unknown cost the dialog offers **Cancel** only.
- **Discard** closes a draft. **Check** on a submitted job shows its current progress or, when done, the output file name; the latest running answer stays visible until another check or until you leave the page.
- If a start fails, times out or loses its connection, the page reloads the list and never repeats the start. A **pending** job means the start is still running; use **Refresh**. For an uncertain start, check the activity page of the external service the addon calls (outside this dashboard) before creating another draft.
- A card shows the **Service job id** once the external service has given one; use it to find the job on that service's own pages.
- A submitted job's result is fetched only by **Check**, and the service may delete it after a while, so press **Check** until the job is done (the card says so). If a message says that the output file could not be written, check the output folder and free disk space (Conduit's log has the reason) and press **Check** again soon.
- **Show discarded** reveals discarded jobs.

## Connection states

| State | What the page shows |
| --- | --- |
| Conduit not reachable (also when Conduit does not know the token) | A warning banner with **Retry**; the page asks again every 5 s and draws the view again once Conduit answers, with a "Connected to Conduit again" toast. An open form or addon view is not redrawn. |
| No dashboard client for this token (Conduit accepts the token, but the client is not the dashboard client) | The same banner with that message. |
| This browser is not paired (on every address of the dashboard: the server answered 401 because the browser has no token or an old one) | Not the "not reachable" banner, no Retry and no polling. Once the page is drawn: a warning banner "This browser is not paired." with one line that says what to do. Before the first answer (the page has no data yet): the "No connection" screen shows the empty state "This browser is not paired" with the same line instead of "No connection to Conduit yet". On `127.0.0.1` the line is "Open the pairing link of this dashboard. If you set it up with conduit-assistant, its command "pair" opens it. Otherwise see conduit-dashboard, docs/SETUP.md, "Pair a browser"." On the remote Host it is "Open the pairing link of this dashboard (conduit-dashboard, docs/SETUP.md, "Phone access (remote Host)")." On `localhost` it is "Open the dashboard at http://127.0.0.1:<port>/ instead." When the browser blocks the page's storage, it is "This browser blocks the storage of this page, so it cannot be paired." A stored token that the server refused is cleared. Pair the browser: [on this computer](SETUP.md#pair-a-browser), [on the phone](SETUP.md#4-put-the-pairing-link-on-the-clipboard). The message goes as soon as a call succeeds again, also when you paired in another tab. How it works: [ARCHITECTURE.md](ARCHITECTURE.md#pairing-in-the-page). |
| Config changed on the server (Conduit reports a different `configHash` than the one the page started with; what changes it is Conduit's business) | An info banner "Server config changed: reload the page" with **Reload**. |
| A view throws | A card "This view failed" with the message. |
| Unknown address | "Page not found" with a link to Home. |

## Themes and keyboard

- **Themes**: system, dark or light, chosen with the switch at the foot of the sidebar and kept in the browser (`localStorage`). The choice is applied before the first paint, so there is no flash. Switching cross-fades the whole page from the old theme to the new one over 200 ms, smoothly also on a large table. The theme changes at once, without a fade, when your system asks for reduced motion or when the browser has no View Transitions API (Chromium-based browsers such as Chrome, Edge and Brave have it from version 111). How it works: [ARCHITECTURE.md](ARCHITECTURE.md#theme-switch-and-its-cross-fade).
- **Tab** follows the visual order. A table takes one Tab stop; the arrow keys, Home and End move between rows and Enter opens one. The theme switch and tabs use the arrow keys. In the Generate dialog Tab and Shift+Tab cycle through its controls; Escape or Cancel closes the dialog and returns focus to Generate. Escape also closes a side panel and returns focus to what opened it.
- **Skip to content** is the first Tab stop and becomes visible when it has focus. Enter moves focus to the content of the current page, past the sidebar and header, so the next Tab goes to the first control there. The address and the drawn page do not change.
- **Focus after sort and paging**: sorting or paging draws the page again, but keyboard focus does not fall back to the top of the page. It returns to the same column's sort button or the same pager button (**Previous page**, **Next page**). If that button is disabled on the new page (Next on the last page), focus goes to the other pager button; if the new page has no such control at all (for example an error card instead of the table), focus goes to the page's content region, so the next Tab continues from there. If you move focus elsewhere while the page is loading, it stays where you put it. Pressing a pager button twice quickly still ends on that button. Opening another page (a different kind, view or screen) moves focus to the new page's content, as before; after a filter change focus is not restored. A plugin's table built with the shell's table component keeps focus on its sort buttons the same way when its sort changes the address. How it works: [ARCHITECTURE.md](ARCHITECTURE.md#keyboard-focus-after-sort-and-paging).
- **Contrast**: body and label text use colour pairs that reach 4.5:1 in both themes (a test checks every listed pair). Resting input and select borders are decorative and fall below 3:1; the fill and the label identify the control. A 2 px accent outline marks keyboard focus and reaches 3:1 against the tested surfaces.
- **Reduced motion** removes transforms and shimmer, turns off the theme cross-fade, and keeps at most a 100 ms opacity change.

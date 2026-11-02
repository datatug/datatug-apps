# UI tweaks to verify (home and project overview)

Temporary checklist for the `ui-tweaks-home-overview` branch; delete it before landing. Nothing here has been seen in a browser yet.

## /home

- [ ] DataTug.app in the /home header opens the landing page, wide and narrow, with a full page load (on datatug.app; on localhost `/` just returns to /home).
- [ ] On other pages, the narrow header brand and the side menu brand still go to /home inside the app.
- [ ] My projects and Project stores headers are bold and use the standard `ion-item-divider`; the Incident card header has the same weight.
- [ ] Theme switcher is three icons with no label, in the header at 992px and wider.
- [ ] Below 992px the icon-only switcher stays in the footer, because the header there comes from the app shell.
- [ ] Terminal and AI Agents cards show a short "Explore ↗" link on the right of the header; screen readers still get the full link name.
- [ ] Terminal card lists CLI (shell commands), TUI and Project files validator, all marked Available.

## Project overview

- [ ] One wrapping row holds the Store and Branch badges, Share, and Public data lookup; none takes a whole line.
- [ ] Each row on the Databases tab of a DataTug Cloud project has Manage access, which opens Data access with that connection selected and does not open the tables.
- [ ] Share is no longer pinned to the right edge.
- [ ] Open project graph in CodeGrapher is in the ⋯ menu for owners, for local projects, and for read-only viewers (who get a ⋯ with only that item). The new tab opens, not blocked as a popup.
- [ ] After opening a graph, Preparing, Download, messages and the publish form appear under the action row.
- [ ] Space badge is gone; the Access badge sits beside the title in the header. Check a long title on a phone.
- [ ] Boards/Queries/Meanings/Databases tabs sit on the page background, outside the card.
- [ ] Suggest an improvement is a card with text and a button at the very bottom of the page.
- [ ] Quick Search: no visible title; placeholder reads "Search tables, queries, boards…"; it sits mid-toolbar from 992px and is the first row of the page below that.
- [ ] Suggestions panel opens fully over the page from the header box, not clipped. Check ios mode too, where the toolbar is shorter.
- [ ] Long project titles truncate before reaching the search box, and the end buttons don't touch it at 992px with the side menu open.
- [ ] `/` focuses the search box, and types normally inside inputs and editors. After opening a query from the project, `/` does not jump back to the hidden project page.
- [ ] The `/` hint disappears on focus and on touch devices.
- [ ] Intro panel: expanded on a project with no database, one-line bar once it has one, and a brief flash of the expanded panel while the catalog loads is the only flicker. Expanding or collapsing by hand sticks on this device.
- [ ] Also visit the other pages that use the CodeGrapher button: their padding should be unchanged.

## Side menu

- [ ] "Powered by DALgo" is gone from the side menu. The home footer badge stays.
- [ ] "Plans and pricing" is gone, including the `?checkout=test` link handling that only it used.

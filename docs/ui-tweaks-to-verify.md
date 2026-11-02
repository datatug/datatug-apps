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

- [ ] One wrapping row holds the Store and Branch badges, Share, Public data lookup and the CodeGrapher button; none takes a whole line.
- [ ] Each row on the Databases tab of a DataTug Cloud project has Manage access, which opens Data access with that connection selected and does not open the tables.
- [ ] Space projects without a Databases list (`dedicatedSpace` false) keep a Data access button in the action row.
- [ ] Share is no longer pinned to the right edge.
- [ ] CodeGrapher's follow-up content (Download, messages, publish form) still lays out properly in that row after opening a graph.
- [ ] Space badge is gone; the Access badge sits beside the title in the header. Check a long title on a phone.
- [ ] Boards/Queries/Meanings/Databases tabs sit on the page background, outside the card.
- [ ] Suggest an improvement is a card with text and a button at the very bottom of the page.
- [ ] Also visit the other pages that use the CodeGrapher button: their padding should be unchanged.

## Side menu

- [ ] "Powered by DALgo" is gone from the side menu. The home footer badge stays.
- [ ] "Plans and pricing" is gone, including the `?checkout=test` link handling that only it used.

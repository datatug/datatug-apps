# Local SQL workspace UI

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

The DataTug fiddle entry and QueryDock share this local editor/controller and result presentation. The host supplies its validated browser workspace, branding, privacy notice and projected actions. QueryDock retains online publication, authentication and receipts in its application wrapper. The library does not initialize a workspace or execute SQL on construction.

Invalid parameter and table-mapping text stays in the controller buffers until corrected or downloaded for recovery. Host navigation must preserve those buffers or offer recovery before discarding them.

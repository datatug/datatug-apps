# QueryDock homepage design QA

Visual target: founder-approved desktop preview of 27 October 2026, with the requested **See examples** wording and complete-workspace **Clone** action. Existing Angular/Ionic editors and the QueryDock dock/tug assets are retained.

Compared the approved desktop image with the actual local production-Worker captures at 1440×1024, 1280×720 and 390×844, including English and Russian home/examples pages, focused workspace and real SQLite results. This is local design acceptance; hosted deployment and authenticated provider acceptance require separate receipts.

## Findings resolved

- Replaced the initial serif heading with the approved sans-serif hierarchy and enlarged the gold New query CTA to 230×54.
- Compacted secondary controls behind accessible disclosures, retaining query management, typed parameters and exports. Both real result rows fit above the footer at 1440×1024.
- Corrected light-theme muted/status/footer colors to readable dark teal; shared dark-theme fallbacks remain intact.
- Corrected mobile menu state and its aria-expanded/aria-controls; Focus closes navigation and preserves the current workspace.
- Kept complete schema/seed/query/parameter content and existing drafts intact through New query, examples, Clone and navigation.

No unresolved P0/P1/P2 design findings. P3: existing Ionic editor/grid chrome differs from the illustrative preview; it deliberately reuses the shared production components.

final result: passed

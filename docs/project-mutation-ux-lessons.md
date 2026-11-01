# Project mutation UX: running lessons and recommendations

Updated 1 November 2026. This is a running evidence record for the new-user
lifecycle effort, including the subsequent landing-page correction and Apps
PR #682 CI repairs. It is not a completion report or a set of new binding rules.
The final report must replace open statuses with exact integration, CI,
deployment and acceptance receipts, or keep the remaining limitations explicit.

## Issue classes and evidence

| Issue class | Cause and correction | Evidence and current status |
| --- | --- | --- |
| Landing composition and annotation anchors | The hero's final CSS bottom-aligned the mock against taller copy/CTA/video content. The builder note was positioned against the canvas rather than its table-pair target. Top alignment, an in-flow frame callout and a table-pair anchor removed the gap and label collisions; tug/lighthouse placement keeps the art clear of the video. | Website PR #178 is merged and deployed separately from Apps (`df7`, Cloudflare deployment `5e6d6e00-1a9f-4649-8e03-5e094946f94c`). Live geometry passed two tests across 18 language/width combinations; a clean viewport check also passed. At 1680px the expected frame beside the intro and callout above it were observed; at 390px the full headline below the header, buttons and CLI link were visible. A misleading element screenshot required the clean viewport check before attributing a defect. Do not infer Apps deployment from this Website receipt. |
| Zoneless navigation bookkeeping | Async navigation-marker writes violated the existing zoneless guard; signal conversion preserves the logic. `localOwnNavigation` is private bookkeeping, not template-bound state, so this finding does not establish a visible notification defect. The selected-agent form separately needed URL state before initial authenticated reads. | The existing global zoneless check caught the marker writes; lint and an Angular bundle alone were not all UI guards. The integration owner reports 151 owning main checks, 17 composed agent tests, UI guards, main typecheck and main/app lint passed. These focused receipts do not certify all candidate CI or WebKit. Earlier real local creation/restart/archive/restore also passed. |
| Saved URL and draft consumption | Save could show success while the URL still identified a browser draft. A cold reopen then entered recovery instead of loading the stored query. After confirmed write, the product correction installs the persistent identity and removes the already-consumed draft token from the URL; the browser test waits for that canonical URL before capturing a permalink. Successful draft entry still consumes the token immediately to prevent replay. | Query correction `a89ed449d2882b10e9480e4b0939cda470785592`; focused 432 tests and real demo-to-Cloud query/board archive execution passed locally. The current CI cold-query failure instead clicked explicit Edit on a read-only demo, which correctly opens Fork. Its primary-row exploration repair passed one Chromium case in 25.2s; WebKit remains pending. Do not collapse these two causes. |
| Selected-agent credential scope | Creation starts outside a project route. Until the selected local agent is represented in the current URL, the normal interceptor cannot attach its credential safely. Bind URL selection before info/registry/create; retain agent, actor/security context and operation for uncertain recovery. | Real released CLI `v0.133.0`: create, cold read, Development environment discovery, restart, Archive, preserved source bytes/direct reads, Restore passed. Do not substitute a test Authorization header into the product UI to make a broken binding pass. |
| Archive visibility versus retained references | An early removal model treated Archive like Delete and filtered transports also used as resolvers. Archive now hides active discovery while direct reads, references and execution retain complete owning definitions. Strict Delete remains reference-gated. | Core/Backend/CLI released implementation; actual Cloud query referenced by a board continues to read/execute after Archive, including project Archive. Six cross-provider query/board matrix cases are fixtures, not universal provider evidence. Remaining item authoring/ownership gaps are still open. |
| Faithful provider fixtures | A Cloud-board fixture supplied HTTP lists but omitted Firestore metadata and the exact environment state required by normal admission, and used `env` where the board contract requires `environment`. The correction supplies those owning contracts without bypassing admission. | Final first-Cloud suite: 14 local passes, no retries/skips: eight real Cloud/emulator cases plus six fixture cases. This proves those scopes, not production user acceptance. |
| Public-demo requests versus fixture drift | Browser-provider CI rejects lifecycle-catalog calls to an unowned local API while viewing the canonical read-only GitHub demo. The new visibility caller had no demo exemption. The prepared central fix uses the existing read-only-demo identity before auth/API lookup; other repositories, forks, folders, local scopes and their errors retain owning verification. | **Owning focused checks passed; browser/candidate qualification pending:** exact CI run `41267401891`, four provider cases. New owning regressions assert zero API for canonical/aliased demo and exact auth/scope reads for mutable neighbors, with required/optional paths. No request guard was relaxed and no catch-all archive response was added. Other empty-list failures remain unclassified. |
| Explicit AI allowance contract | The non-demo project-AI test displays allowance unavailable, but its trace contains no allowance request. Its local-agent catch-all answers the new archive catalog with `200 {}`; entity discovery rejects that malformed catalog, so Chat context never reaches the existing allowance request. The registry response is also malformed. | The adapter now supplies scoped archive-catalog and read-only project-registry contracts without changing allowance/quota semantics. The integration owner reports the environment, AI and search three-file browser group passed in 17.7s. Preserve real SQLite execution, metadata privacy, explicit BYOK selection and quota-no-fallback assertions; exact candidate CI remains pending. |
| Stale journey inputs and affordances | Environment-link tests use old pinned manifests with no declared databases while expecting six links that now require exact declared connection ownership. Query exploration tests click Edit, which now correctly opens Fork on the demo. A native folder test still expects an alert after creation moved to an inline form. Incident refusal tests count ordinary discovery catalog reads as though they were lifecycle writes. | The explicit environment pin and primary-row cold query repair have the focused receipts above. Native inline-folder and Incident discovery/mutation distinction repairs remain prepared and unqualified. Keep all positive content, persistence and negative mutation assertions. |
| Private management inventory reused for normal discovery | Native policy-governed readers receive valid environment state and project metadata, but the discovery overlay additionally requires the owner-only lifecycle catalog. That catalog includes private operational inventory and correctly refuses those readers. The resulting failure prevents J1–J4 and shared-link recipients from reaching their substantive assertions; direct database navigation fails before requesting catalog tables. | **Repair prepared, unqualified:** use the existing normal native active-environment projection with the verified resolved branch and selected agent/project; validate its IDs against complete state, annotate discovery only, and retain full order/recovery payloads. Owner-only aggregate catalog permissions are unchanged. Missing-branch non-Git projects keep their existing required catalog authorization; restricted non-Git discovery remains a provider-contract gap. New CLI-created projects initialize Git `main` before publication and are covered by the branch-qualified path. No `403` becomes an empty archive or a new ownership grant. |
| Native response-body observation | The public-OVDB recovery test successfully creates a real connection and opens its recovery controls after restart, but Playwright's later `response.json()` fails to retrieve a native state-response body. The trace shows `200` and no intervening navigation between that response and the attempted body read. | Exact CI `41267401891`: the 390px case failed once, then passed on retry in 7.4s; the 1440px case passed in 5.1s. This is an observed flake with an unresolved body-observation cause, not proof of a product navigation defect. Keep the `canAdd: false`, same-operation recovery and zero-replayed-write assertions; no response has been mocked or replaced. |
| Local tests versus candidate CI and live use | Focused local success missed failures in broader browser lanes. A source refresh, merge candidate, published binary and deployed service are distinct artifacts. | Prior main/app unit qualification and 14-case Cloud success are local receipts. PR #682 exact CI has failures being repaired. Apps main merge is paused. Backend/host release and health checks do not certify the unmerged Apps UI or a complete production lifecycle journey. |
| Finite runtime coordination | Host Nx/Node discovery previously accumulated helpers. Later capped Cloud runs hit a task limit; Firestore streaming failures followed successful Auth and resembled account-setup bugs. All eight real Cloud cases passed under the corrected finite run conditions. | Use one owned bounded Linux runtime and explicit handoff/teardown. The final 14-case pass still recorded 74 blocked task creations at its 256-task cap, with no OOM; it is not evidence of zero resource pressure. Do not turn container resource exhaustion into an auth mock or a relaxed assertion. |

## Recommendations: existing rules and enforcement gaps

These are proposed follow-ups, not edits to workspace rules or the shared UI bible.
Prefer a targeted example or a test that catches the defect over another blanket
instruction.

| Existing guidance | What should have caught the issue | Recommended improvement |
| --- | --- | --- |
| Apps `AGENTS.md` zoneless signals and delayed-emission test recipe; UI bible principles 6 and 7 | The existing global guard caught async writes to a private navigation marker. That guard finding does not itself prove a template repaint failure; the actual form and credential handoff have separate owning tests. | Run the existing UI guards alongside lint/build. Use delayed-emission DOM tests when changed state is template-bound, and logic/recovery tests for private markers. Add a narrow guard regression if the detector is extended; do not add more prose saying signals are required. |
| UI bible `flows.md`: cold entry, returned identity, concrete exit and reload | A Saved label did not prove the successor route could cold-load the created record. | Add the persistent-save example below and an acceptance step that copies the URL, opens it cold and executes or reads the saved item. |
| Workspace writes-through-owning-endpoint and current actor/scope requirements | Creating outside a project still needs the normal credential selector to match the intended provider. | Add a test using the actual Router, interceptor and typed service, including a changed-agent/actor refusal. This belongs in engineering/auth guidance, not a rule to manually attach tokens in UI code. |
| `docs/testing-workflow.md`: focused browser journeys, final combined checks; authoritative-query and lane-report rules | Local unit results and provider fixtures were being mistaken for full candidate/provider evidence. | Keep a small acceptance matrix with columns for source/unit, fixture contract, real native/emulator, exact candidate CI, deployment identity and production user journey. Require the named receipt for each claim; avoid adding an aggregate score that hides missing cells. |
| Existing privacy/request guards and reference-preservation contracts | An added discovery request should be reviewed against the actual source/provider identity, not silently permitted everywhere. | Give fixture adapters exact route/method/qualifier branches and unknown-traffic assertions. Add an archived example as well as an empty catalog so an always-empty stub cannot certify visibility. |
| Existing least-privilege and owning-endpoint guidance | Reusing a broader private management inventory for an ordinary list accidentally made read access depend on ownership. | Test a policy-governed reader whose normal definition read succeeds while management inventory refuses access. Project only already-readable active IDs; do not de-gate private history or infer ownership from capabilities. |
| Existing process ownership, isolated worktree and finite runtime agreements | A heavy shared runtime should have a single owner, explicit resource budget and cleanup boundary. | Keep ownership/limits and task/memory-event receipts with the run. Prefer native bounded supervisors and one shared setup; no machine-specific resource recipe belongs in the UI bible. |

## Recommendations: concrete UI-bible examples

The current bible already covers signals, transient states, screen entry/exit,
forms and semantic actions. The gaps are mainly examples at the boundary between
those rules, rather than missing high-level rules.

1. **Persistent save and cold navigation (`flows.md`).** Example:
   `draft query -> Save -> query?id=<returned ID> -> refresh -> same definition`.
   Remove the consumed draft token from the URL only after the owning write
   and canonical navigation are reconciled. Consumption on successful entry
   continues to prevent replay. Show uncertain-save recovery separately; never
   automatically create a second item after an unknown outcome.
2. **Archive and Restore (`states.md`/list actions).** Show an active row, fresh
   usage/permission review, Archive, the archived list and Restore. Explain the
   product's actual visibility policy, distinguish it from Delete and operational
   Stop/Close, and show the unavailable state when ownership cannot be verified.
   For DataTug specifically, existing references and execution remain valid.
   Keep that domain policy in DataTug's specification rather than imposing it on
   every Sneat product.
3. **Decorative callouts (`page-layout.md`, optional marketing subsection).**
   Place the annotation in a bounded local layout next to its intended visual
   target. Reserve text/arrow space outside toolbar labels and controls; avoid
   absolute offsets tied to the height of unrelated copy/video. Include a long
   translation and 390/768/1440/1680/1920px captures. These decorative examples
   do not change the bible's existing nested-card requirements.
4. **Read versus Edit on a public demo (`flows.md`/list actions).** A primary row
   opens the saved definition for exploration; explicit Edit opens its owning
   Fork/copy handoff when read-only. Test these two arrows separately. Do not
   change an Edit guard merely because an exploration test clicked the wrong
   affordance.
5. **Read versus Manage (`flows.md`/permission states).** A reader can browse
   active environments while Archive/Restore and private management history
   remain unavailable. Show separate owning contracts for discovery and
   management, plus a refused or malformed discovery read that offers retry
   rather than an unverified empty list. Keep the full owning state available
   for permitted direct references and durable operation recovery.

## Open work before the final report

- Diagnose and qualify the exact PR #682 failures, including navigation-marker
  guard compliance, public-demo/list discovery, managed allowance and real-agent
  journeys; the fixes above do not assert those repairs are complete.
- Finish the original all-items/provider acceptance gaps documented by the audit,
  or state the remaining unsupported categories and ownership boundaries.
- Keep Apps main merge/deployment paused until the human lifts the pause; then
  obtain exact candidate/main CI, deployment and production browser evidence.
- Reconcile recommendations with the owning rules/UI-bible maintainers. This
  report does not itself create binding policy or claim those documents changed.

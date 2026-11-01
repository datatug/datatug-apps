# Project mutation UX audit

> **Current release direction — 1 November 2026:** The user has approved coordinated
> deployment after required gates, targeting **2 November 18:00 Europe/Dublin
> (UTC)**, with 23:59 the hard deadline. Historical “main paused” and pending-CI
> statements below describe their recorded runs, not a current deployment veto.
> Audit continues alongside implementation. Universal owned-item CRUD is still
> incomplete: unready provider authoring remains explicitly deferred, not fixed.
> The [share-readiness plan](../spec/plans/datatug-share-readiness-2026-11-02/README.md)
> defines scope/candidate freezes, conditional lanes, five evidence columns and
> the finite 25-family audit. Deployment/live acceptance remains to be proved.


Source and qualification review updated: 1 November 2026. This report describes the implemented
project journeys, control placement and provider limits. Qualification evidence
is listed separately below. The Backend is merged and released, and the Cloud
host is merged and deployed with health/identity checks passed. The real named
Cloud-copy journey and full Cloud suite passed locally; application
main merge and deployment remain pending. Local emulators and fixture tests do not
establish production user-flow acceptance.

## Mutation policy

- Archive hides a project or item from its owning active discovery lists. It
  preserves definitions, existing references, access and execution. Active
  references do not block Archive. Restore returns it to active discovery.
- Archive/Restore require a current readable target, owning-provider permission,
  supported visibility capability and revision-bound mutation. A complete
  reference graph is not required when the provider reports `archiveSupported`.
- Delete remains separate: any retained content/use reference, including archived
  definitions, completed execution history, immutable snapshots and favorites,
  blocks permanent deletion. Unknown or incomplete reference coverage disables
  Delete. Identity-only lifecycle receipts do not themselves become content/use
  references; actual retained content in receipts remains protected.
- One operation changes one object. There is no cascading deletion, implicit
  child removal or deletion of apparently unused related objects.
- Visibility Archive is separate from operational Stop, Pause, Close and legacy
  native archive commands. Restoring a legacy stopped Session does not restart it.
- The public demo remains read-only. DataTug offers both its existing GitHub
  Fork flow and a demo-to-Cloud copy flow; neither transfers external registry
  ownership or provisions the source's external services.

## Project journeys

- **Demo to Cloud:** Make my own cloud copy verifies an immutable repository
  commit and project-folder tree, carries that source through the creation form,
  and opens the returned dedicated Cloud project. The server imports supported
  native definitions and retains verified declarative inputs, including richer
  fields that current typed codecs cannot represent. Meaning-use links are
  explicitly normalized to the source commit. Persisted `cloneSource` records
  repository identity, folder, branch, actual commit/tree and the source
  manifest's declared repository version, or `versionStatus: unavailable` with
  no invented version. Project details show commit and version after reload.
- **Local creation:** The form checks the selected CLI's registry capability,
  submits a stable project ID and operation ID, and opens the returned project.
  Creation uses an operator-configured trusted root, for example
  `datatug serve --projects-root ./datatug-projects --allow-writes`. The browser
  does not choose a filesystem path. Missing capability produces guidance;
  creation and retry do not imply that every later item type has an editor.
  Credential selection is bound to the explicit local agent in the current form
  URL before capability reads or creation. Uncertain creation retains its exact
  agent, actor/security context and operation for explicit recovery; it does not
  silently retarget or replay a write.
- **Project archive/restore:** Cloud owners manage their project's visibility;
  Space-backed project archive hides it from every member's active list while
  retaining access. GitHub archive changes the actor's registered DataTug list
  entry, never the GitHub repository. Local archive uses the authenticated CLI's
  registered project registry and advertised write capability. Store pages expose
  archived projects and Restore through the same provider-specific contract.
- **Item archive/restore:** Project items (`/items`) and Archived items
  (`/archived`) share a catalog with Active/Archived selection, kind/search
  filters and fresh per-item Manage review. Acknowledged mutations refresh the
  catalog; normal active lists hide archived entries. Direct saved-definition
  reads and resolver catalogs retain those definitions and references.

## Provider and ownership boundaries

**Shared Manage** below means the common provider-authorized lifecycle dialog.
A prior review never authorizes a later write. Visibility catalogs may be
complete for Archive/Restore while reporting `complete: false` for the retained
reference inventory; the UI keeps Delete disabled in that case. Unsupported
ownership, malformed identities and unavailable providers produce explicit
unavailable/error states.

Cloud, GitHub and local adapters use the common catalog/review/change shape,
with their owning permissions and identity/revision checks. The certified
Query/Board/Card deletion graph and writer fences do not imply complete deletion
coverage for every other catalog kind. Retained history, unknown execution
outcomes and source-specific pins remain protected by their owning contracts.

Normal lists filter visibility without removing definitions from mixed resolver
transports: connections, Detective state and summary metadata remain complete
where direct execution/reference lookup needs them. Meanings details use the
full semantic catalog even when active-list visibility cannot be verified.
Copied Entity declarations with richer unsupported fields retain their raw HTTP
definition and are marked read-only; server save guards reject lossy typed
replacement. This does not establish a universal existing-entity editor.

Project identity includes store, branch/API and Space where applicable.
Environment is permission context, not a partition of a project-wide card graph.
Session lifecycle identity uses the verified owning repository namespace plus
Session ID; raw IDs cannot select a lifecycle target. Personal items, account
favorites, external registries and adapter-owned resources retain their separate
ownership rules.

## Screen coverage

“Provider-gated” means the control can be present while an unsupported or unknown
provider keeps the action disabled. It does not imply universal authoring or
lifecycle support. Paths retain the exact project context on navigation.

| Screen family | Add / Edit path | Manage / Archive / Delete / Restore | Placement and limits |
| --- | --- | --- | --- |
| Project overview | Add actions in the relevant list/search headers; demo Fork and Cloud copy use their owning flows. | Query previews use Shared Manage. Other items use their owning list/detail paths. | Empty Source actions heading is removed; Add stays aligned to its list. |
| Queries list | New query opens the existing editor. | Shared-query rows in All and both folder/filter views open Shared Manage. | New in the page header; row action separate from the title link. Personal queries keep their own ownership path. Explicit demo Edit leads to Fork; row titles remain exploration links. |
| Query editor | Existing editor and Save flow. | Saved non-demo query details open Shared Manage. | Header action; save or discard a draft before managing its saved definition. Demo secondary actions use the compact menu. |
| Query folders | Native New folder creates a declared directory, opens it and reloads the authoritative tree. No folder rename UI is claimed. | Loaded shared folders, including nonempty folders, open Shared Manage. | Folder header actions; keyboard breadcrumbs and Parent folder row. Personal/bookmarked folders have an explicit unavailable reason. |
| Boards list | New board opens the supported native create or hosted authoring path. | Exact saved native and hosted rows open Shared Manage. | New in the page header; Manage beside each row, separate from navigation. Native create locks an uncertain outcome until the user checks Boards; it does not replay an unbound POST. |
| Board detail | Hosted editor where supported; demo tutorial edits are session-only. | Saved non-demo native and hosted board details open Shared Manage; hosted drafts/pending writes disable it. | Header action; demo edit/delete handoffs use the action menu. Favorite is beside the title. General native board editing is not certified by this audit. |
| Cards list and detail | New card and existing editor/Save flow. | Exact saved rows and details open Shared Manage. | Header/row actions; drafts disable detail management. Card identity remains project-wide. |
| Servers list and detail | Add DB server uses the existing form. Configuration editing remains source/provider-dependent. | Declared server rows/details open Shared Manage where the provider establishes the canonical `driver/id`; unknown identities remain explicitly unavailable. | Add DB server at page-header right. Visible lists filter archived declarations; detail management requires the exact saved declaration. File paths and display labels never substitute for owning identity. |
| Configured databases and browser connections | New query in detail headers; connection assignment starts from Environment detail. No universal database-definition editor is claimed. | Loaded configured database and browser-connection details open Shared Manage. | Header actions bind the exact declaration/runtime. Scanned catalogs are exploration views, not independently owned project definitions. |
| Environments list | Provider-dependent New environment and Manage order/Save order. | Exact rows open Shared Manage. | Header actions; active-order editing preserves archived environments in their full saved slots and durable receipt payload. Hidden rows stay hidden after commit/recovery; demo New environment leads to Fork. |
| Environment detail | Add connection selects a configured public OVDB database for a supported native agent; any supported GitHub project opens native Fork. | Loaded environment opens Shared Manage. | Add connection and Manage at header right; fresh reads, explicit Retry and standard content insets. Archive/Delete returns to Environments. |
| Meanings, entities and fields | New entity and Add field use owning forms where writable; editing depends on the owning source. | Project-owned `entity` and `meaning` targets are manageable through the shared catalog where supported. Owning deletion requires complete lifecycle proof; a narrow meaning-reference scan cannot authorize Delete. | Page header and Fields divider actions. Archived parents/fields hide from active discovery, while cold detail links retain their metadata. Entity deletion never implicitly removes its fields. External definitions stay catalog-owned. |
| Legacy new-entity route | Existing creation form. | No additional lifecycle path is claimed for this legacy form. | Uses project-aware back navigation; it is not proof of a general saved-entity editor. |
| Checks | New Check and existing saved-definition editor. | Saved Check detail opens Shared Manage. | Header action; draft, busy, stale-scope and pending-run guards. Public demo detail leads to Fork. |
| Validators | New Validator opens and focuses the existing published editor. | Exact loaded published rows open Shared Manage. | Published Validators header and row actions. Definition replacement/removal still requires owning writer admission. |
| Cases | Existing New Case and edit/status flows. | Saved standalone detail opens Shared Manage; Work-backed Cases link to their canonical Work item. Legacy archive cannot bypass usage review. | Header actions. Close/Reopen are operational status changes. |
| Scenarios | New Scenario and existing forms. | Saved rows/details open Shared Manage. | List/detail header actions, exact loaded-route guard and Retry. Public demo controls lead to Fork. |
| Work items | Existing create, edit and operational status commands. | Detail opens Shared Manage; legacy Archive/Restore cannot bypass admission. | Header action. Archive is not a status-selector shortcut. |
| Project items / Archived items | Project-menu entries and direct routes; existing item creators remain on their owning screens. | Active/Archived catalog rows open fresh Shared Manage; acknowledged Archive/Restore refreshes discovery. | Grouped searchable list with kind/visibility filters, refresh and loading/empty/error/incomplete states. Refreshes on Ionic re-entry. Demo offers Fork. |
| Watch | Existing create/edit, Pause and Resume. | Detail opens Shared Manage; direct Delete and deleted-status shortcuts reject unverified usage. | Header action. External coordinator visibility stays unavailable without verified owning identity and capability; permanent deletion still requires complete usage. |
| Sessions | Existing operational creation and context/execution flows. | Header opens Shared Manage using verified namespace/session identity. | Drafts, busy/uncertain writes, missing namespace and unresolved accepted runs disable management. Stop/Resume are operational commands. |
| Incidents | Existing report/create and append/investigation flows; Work-backed records keep their canonical Work link. | Hosted projections use canonical Work identity when present; standalone hosted records can use the owning Incident lifecycle review. Native project list/detail now require exact fresh provider-catalog membership under a stable actual principal/session, followed by a fresh action review. One real CLI owner journey passed Archive/Restore and retained direct reads, facts/events and associated query results. | Full returned store/id, selected agent, project, environment, actor/session and loaded record stay bound. Unknown/global/foreign and unattested Work-linked native records stay read-only with no review/change. Catalog/read success alone never grants mutation authority. Curated samples remain read-only. |
| Data models and versions | Pinned registry browser; demo Add data model leads to Fork with catalog-ownership guidance. No universal model creator/editor is claimed. | Actual project-owned `data-model` declarations can appear in the shared lifecycle catalog where the provider supplies their identity. External registry entries are not mutable project items. | Active model lists/pickers filter archived declarations while direct/reference metadata stays available. Version detail is read-only; registry publication is external. |
| Source workspace and Shipping | Adapter-owned installation, authoring and operational commands; demo source handoffs lead to Fork. | No generic adapter lifecycle proof is claimed. | Follow the source descriptor and provider authorization; unsupported operations stay explicit. |
| Quick search, tags, schema search, diff, catalogs, tables and results | Navigation/exploration utilities; any data write belongs to its explicitly writable provider. | No independent definition lifecycle for the view itself. | Manage the underlying project definition through its owning screen. |

## Unified interaction and layout

- Page-level creation actions sit at header right; collection-specific actions
  sit in their list/search header. Detail Manage actions use accessible icon
  buttons; row actions are separate from navigation links.
- Controls have 44px targets. Shared page insets, light divider/card headers,
  wrapped text and bounded dialogs avoid nested cards and border-adjacent content.
- Loading, empty, error, Retry and unavailable states distinguish missing data
  from missing authority. Cached presentation data cannot authorize management.
- The exact loaded row, route, project, account/status, environment and agent
  session are checked before review and again through asynchronous completion.
  Scope changes invalidate open work, including Fork verification during dismissal.
- Native connection creation reserves one durable operation ID. Uncertain
  results retain that request. A changed session permits explicit readonly status
  recovery only after the same scope, authority and actor binding are proved;
  it never automatically replays a write or treats “already exists” as success.
- A newly assigned public connection links to exactly one configured database
  matching its connection ID. Unsupported or ambiguous assignments do not get
  guessed links. The compact dialog scrolls longer recovery text with actions visible.

## Verification and remaining limits

- The earlier combined frontend baseline qualification passed **12,145 tests**: 228 isolated
  and 9,655 shared main tests, 627 project-address tests and 1,635 app tests.
  Four existing main-suite skips remain. The environment-order follow-up passed
  its 88 focused tests, owning typecheck/lint and production build. These are
  local qualification receipts, not final immutable-candidate CI or live proof.
- Final owning main qualification passed **9,912 tests**: 228 isolated and
  9,684 shared main tests, with four existing skips (235 seconds). Together with
  the prior unchanged app-source run of 1,669 passing tests and no skips
  (70 seconds), this gives **11,581 qualified tests**. The focused 432-test
  query-fix run is not added again. The earlier unchanged 627 project-address
  tests were not repeated, so these receipts remain separate from the
  12,145-test baseline. Owning main/app lint passed in 14.5/3.5 seconds and final
  first-Cloud E2E typecheck in 638 milliseconds. Final production and Cloud-test
  bundles were rebuilt with the current dependency lock, local authentication,
  phone header and query runtime; all 11 locked RecordsetCompare assets were
  verified.
- Four archive browser checks passed on the production bundle in Chromium at
  390px and 1440px, covering menu navigation, unavailable state, card bounds,
  Fork/cancel and fixture-backed Restore. The Restore route fixture proves UI
  contract behavior, not live Cloud/GitHub/local lifecycle acceptance.
- The local creation browser journey passed against released DataTug CLI
  `v0.133.0` (`d5e45da322b1e38af5372ce4666a8cc7697d7352`): real authenticated
  creation, cold reload, visible Development discovery through the real
  Environments list and its `/env/dev` link, CLI restart, Archive, active-list
  hiding, archived-list access, direct reads and Restore. This strengthened
  journey passed in 7.6 seconds with no guarded-request escapes. A later real
  native journey with the final local-authentication and phone-header changes
  passed in 7.1 seconds (7.8 seconds total), also without provider-response
  fixtures or guarded-request escapes. The final phone screenshot verifies that
  the New project header fits. The test checks that both project-manifest and
  initial Development-environment bytes remain unchanged. It uses an
  operator-owned scratch creation root. The local credential-binding/recovery
  repair also passed 17 composed tests using the actual Router, HTTP interceptor
  and typed API; its combined production build passed in 37.3 seconds before
  the final bundle rebuild above. These remain local qualification, separate
  from final Apps CI/deployment.
- The future-demo-commit release blocker is closed in the released Backend. Its
  Cloud-only source reader verifies the canonical public repository and selected
  commit's default-branch ancestry, then verifies the immutable project-tree
  bytes under explicit import limits. Actual API regressions cover a future
  commit and changed manifest version, durable reload/replay and rejected source
  proofs without project writes. A live read-only public-source import verified
  the pinned 810-file project and version `0.1.0`. The five changed Backend
  packages passed full statement coverage; the owning native Firestore SDK
  roundtrip passed against a real local emulator, including strict metadata,
  rollback and restart. These do not substitute for production user-flow
  acceptance.
- Backend [PR #138](https://github.com/datatug/backend/pull/138) is merged at
  `16b3ce97bb9fd58269ed35351cf3b7dc777a092a`, with exact-head CI passed and Backend
  release `v0.61.1` published. Corrective Backend
  [PR #139](https://github.com/datatug/backend/pull/139) is merged and released
  as Backend `v0.61.2` at `0c391dbdc32fdc7d03dda875ded0f8d5a5cafb8d`.
  It fixes native Firestore scan-ID kind handling and SDK numeric rehydration
  for `json.Number`/`int64`, preserving the existing typed-error regressions.
  Its [PR CI](https://github.com/datatug/backend/actions/runs/41257402674)
  passed all 11 checks and its
  [main CI](https://github.com/datatug/backend/actions/runs/41258892251)
  passed. DataTug CLI `v0.133.0` is published, checksum-, signature- and
  notarization-verified, and its native HTTP creation/restart/archive/direct-read/
  restore journey passed. Both Apps agent pins select that CLI release with
  checksum verification.
- Cloud-host PR #70 is merged at main commit
  `178bbc396b6a01e026316d429994632e1657fb9d`, and the Apps Cloud-host CI pin now
  selects that commit. Host
  [main CI](https://github.com/datatug/datatug-cloud/actions/runs/41262402295)
  and [deployment](https://github.com/datatug/datatug-cloud/actions/runs/41263082097)
  passed. At the recorded deployment, production revision `00052-j2w` and preview revision `00049-swr`
  received 100% of their services' traffic for that commit; health/identity checks
  passed. This verifies deployment identity, not a production user journey.
- The named real demo-to-Cloud browser journey passed locally in 31.4 seconds
  against the actual Cloud host artifact whose source tree matches the pinned
  main commit, with real Auth/Firestore emulators. It verified cold-reloaded
  commit `28cd85774c2b6823ba4ebaec101666903739bf38`, project tree
  `d6817c06088cd7bf358585aabd5619f780084a99` and repository version `0.1.0`;
  copied Chinook browsing/related rows; saving a query and its referencing board;
  archiving the query while direct reads and its 59-row execution/board output
  remain available; restoring the query; and project Archive/Restore while the
  retained board still executes. Cloud/provider responses were not replaced by
  fixtures; browser GitHub reads and the public sample database used the pinned
  source/SQLite fixtures. No request escaped their guards.
- That journey exposed a saved-query URL retaining draft state after Save. The
  owning correction at `a89ed449d2882b10e9480e4b0939cda470785592` passed 432
  focused tests, typecheck and lint, then the real journey above. It waits for
  the saved query's persistent identity and removes the already-consumed draft token from the URL; a Saved label
  alone does not establish a durable permalink. Production and Cloud-test
  bundles were rebuilt and all 11 locked RecordsetCompare assets verified.
- The complete Cloud suite passed **14 cases** in 2.3 minutes with no retries
  or skips: eight real Cloud/Auth/Firestore-emulator journeys and six explicitly
  fixture-backed provider-contract cases. The latter cover Cloud, GitHub and
  local query/board visibility, cold reload, retained direct-definition reads
  and Restore; they do not count as real provider acceptance. Its Cloud-board
  fixture supplies the private project metadata and exact read-only environment
  contract required by normal board admission, without weakening that admission.
  No guarded request escaped. The run used an 8 GiB/two-CPU container and hit its
  256-task cap 74 times while completing successfully, with no OOM event; this
  is a functional pass under pressure, not a zero-pressure qualification.
- The native standalone Incident ownership correction passed 98 focused tests,
  main typecheck, owning main/app lint, global UI guards, the library declaration
  build and optimized application bundle with all 11 locked assets. The full
  owning main suite, with the separately owned environment-fixture correction,
  passed 10,019 tests (228 isolated and 9,791 shared), with four
  existing skips; focused tests are a subset and are not added to that count.
  One real released CLI `v0.133.0` owner browser journey passed in 5.6 seconds
  without retries/skips or guarded request escapes: create, retain its fact and
  query result, Archive, cold active-list absence, direct Incident/events/facts
  and query access, cold archived detail, Archived list and Restore. It uses an
  authentic isolated empty-policy operator configuration and finite native
  `follow=false` NDJSON event snapshots, with no Incident/provider response
  fixtures. The full configured native project then passed all 24 cases in
  1.5 minutes without retries/skips, guarded escapes or live GitHub/DemoDB
  traffic, including the positive/negative Incident cases and older persisted
  journeys. Task-limit and all memory-event counters stayed zero. That profile
  excludes the explicit live-network case and separately configured session
  continuity; exact candidate CI and production user-flow acceptance remain
  separate.
- Apps main merges are explicitly paused; Apps PR #682 remains a draft for
  candidate validation until that pause is lifted. No Apps main landing or
  production deployment is claimed. Full production lifecycle user-flow
  acceptance remains pending.
- No universal create/edit support is claimed for every catalog kind or provider.
  Unverified Incident stores, external registry publication, scanned/runtime-only
  resources, unsupported adapters and provider-reported unavailable operations
  remain explicit. Legacy native restoration retains its operational semantics;
  visibility restoration does not restart execution.
- Runtime capabilities and current owning authority determine which actions are
  available. This report does not assert a global rollout toggle, enable a host,
  certify final deployed behavior or replace exact-head provider/browser receipts.

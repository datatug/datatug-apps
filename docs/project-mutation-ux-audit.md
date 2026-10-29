# Project mutation UX audit

Source state: 29 October 2026. This report covers project-screen mutation paths,
control placement and provider limits. Release receipts are tracked separately;
this is not a statement that lifecycle mutations are enabled in production.

## Mutation policy

- Any content/use reference from an active item blocks both Archive and Delete.
- All retained content/use references, including saved definitions, completed
  execution history and immutable snapshots, block Delete. Inactive references
  permit Archive.
- Favorites block Delete only; they do not block Archive.
- Identity-only Archive/Restore audit receipts do not block Delete. Actual
  content/use retained in a receipt remains protected; provenance and replay
  evidence are preserved.
- Unknown, incomplete or unsupported usage disables lifecycle actions.
- One operation changes one object. There is no cascading deletion, implicit
  child removal or deletion of apparently unused related objects.
- Restore checks the item's dependencies before making it active again.
- Public and private GitHub projects use GitHub's native **Fork project** flow,
  subject to GitHub permissions. DataTug does not copy project objects.
- Demo projects remain read-only. Visible mutation controls lead to Fork;
  forking does not provision cloud services or change external catalog ownership.

## Provider and ownership boundaries

**Shared Manage** below means the common fresh-usage review dialog. Archive,
Delete and Restore are enabled through that path only when the owning provider
can verify and authorize them. A prior review never authorizes a later write.

The hosted source factory can certify genuinely new projects created through
its configured service for the supported Query/Board/Card graph. It does not
backfill or certify existing projects merely because they can be opened.
Within the configured lifecycle host, all owning project reference writers share
transaction/generation fences; source inventory, lifecycle metadata and immutable
operation receipts are coordinated.
Those writer fences do not turn an unsupported graph into complete coverage.
Legacy, unresolved or unsupported sources keep lifecycle actions unavailable.

Inventory includes all owners and retained history, with bounded reads and no
partial-success result. Session context, native/ordinary execution pins,
provenance, hosted Watch history and other source families retain their owning
contracts. An ordinary client run with an unknown outcome remains
**lifecycle-active**, even after its operational pending counter is settled.

Project identity includes its store, branch/API and Space where applicable.
Environment is permission context, not a partition of a project-wide card graph.
Session lifecycle identity uses the verified namespace plus session ID; raw IDs
cannot select a lifecycle target. Personal items, account favorites, external
registries and adapter-owned resources retain their separate ownership rules.

## Screen coverage

“Provider-gated” means the control can be present while an unsupported or unknown
provider keeps the action disabled. It does not imply universal authoring or
lifecycle support. Paths retain the exact project context on navigation.

| Screen family | Add / Edit path | Manage / Archive / Delete / Restore | Placement and limits |
| --- | --- | --- | --- |
| Project overview | Add actions in the relevant list/search headers; Fork project in the page header. | Query previews use Shared Manage. Other items use their owning list/detail paths. | Empty Source actions heading is removed; Add stays aligned to its list. |
| Queries list | New query opens the existing editor. | Shared-query rows in All and both folder/filter views open Shared Manage. | New in the page header; row action separate from the title link. Personal queries keep their own ownership path. Explicit demo Edit leads to Fork; row titles remain exploration links. |
| Query editor | Existing editor and Save flow. | Saved non-demo query details open Shared Manage. | Header action; save or discard a draft before managing its saved definition. Demo secondary actions use the compact menu. |
| Query folders | Native New folder creates a declared directory, opens it and reloads the authoritative tree. No folder rename UI is claimed. | Loaded shared folders, including nonempty folders, open Shared Manage. | Folder header actions; keyboard breadcrumbs and Parent folder row. Personal/bookmarked folders have an explicit unavailable reason. |
| Boards list | New board opens the supported native create or hosted authoring path. | Exact saved native and hosted rows open Shared Manage. | New in the page header; Manage beside each row, separate from navigation. Native create locks an uncertain outcome until the user checks Boards; it does not replay an unbound POST. |
| Board detail | Hosted editor where supported; demo tutorial edits are session-only. | Saved non-demo native and hosted board details open Shared Manage; hosted drafts/pending writes disable it. | Header action; demo edit/delete handoffs use the action menu. Favorite is beside the title. General native board editing is not certified by this audit. |
| Cards list and detail | New card and existing editor/Save flow. | Exact saved rows and details open Shared Manage. | Header/row actions; drafts disable detail management. Card identity remains project-wide. |
| Servers list and detail | Add DB server uses the existing form. Configuration editing remains source/provider-dependent. | Declared server rows and details open Shared Manage with an explicit unavailable reason; no lifecycle HTTP is sent until the provider owns a canonical server identity and usage inventory. | Add DB server at page-header right. Detail management requires the saved declaration; file-server paths remain part of selection and UI lookup keys, never an asserted lifecycle identity. |
| Configured databases and browser connections | New query in detail headers; connection assignment starts from Environment detail. No universal database-definition editor is claimed. | Loaded configured database and browser-connection details open Shared Manage. | Header actions bind the exact declaration/runtime. Scanned catalogs are exploration views, not independently owned project definitions. |
| Environments list | Provider-dependent New environment and Manage order/Save order. | Exact rows open Shared Manage. | Header actions; order editing is separate from lifecycle management. Demo New environment leads to Fork. |
| Environment detail | Add connection selects a configured public OVDB database for a supported native agent; any supported GitHub project opens native Fork. | Loaded environment opens Shared Manage. | Add connection and Manage at header right; fresh reads, explicit Retry and standard content insets. Archive/Delete returns to Environments. |
| Meanings, entities and fields | New entity and Add field use owning forms where writable; editing depends on the owning source. | Owning deletion requires complete lifecycle proof; a narrow meaning-reference scan cannot authorize Delete. No generic Archive/Restore UI is claimed. | Page header and Fields divider actions. Entity deletion never implicitly removes its fields. External definitions stay catalog-owned. |
| Legacy new-entity route | Existing creation form. | No additional lifecycle path is claimed for this legacy form. | Uses project-aware back navigation; it is not proof of a general saved-entity editor. |
| Checks | New Check and existing saved-definition editor. | Saved Check detail opens Shared Manage. | Header action; draft, busy, stale-scope and pending-run guards. Public demo detail leads to Fork. |
| Validators | New Validator opens and focuses the existing published editor. | Exact loaded published rows open Shared Manage. | Published Validators header and row actions. Definition replacement/removal still requires owning writer admission. |
| Cases | Existing New Case and edit/status flows. | Saved standalone detail opens Shared Manage; Work-backed Cases link to their canonical Work item. Legacy archive cannot bypass usage review. | Header actions. Close/Reopen are operational status changes. |
| Scenarios | New Scenario and existing forms. | Saved rows/details open Shared Manage. | List/detail header actions, exact loaded-route guard and Retry. Public demo controls lead to Fork. |
| Work items | Existing create, edit and operational status commands. | Detail opens Shared Manage; legacy Archive/Restore cannot bypass admission. | Header action. Archive is not a status-selector shortcut. |
| Archived items | Project-menu entry and direct route; no separate create/edit flow. | Catalog rows open fresh Shared Manage; acknowledged Restore refreshes the list. | Grouped searchable list, refresh action and loading/empty/error/incomplete states. Refreshes on Ionic re-entry. Demo offers Fork. |
| Watch | Existing create/edit, Pause and Resume. | Detail opens Shared Manage; direct Delete and deleted-status shortcuts reject unverified usage. | Header action. External coordinator lifecycle stays unavailable without verified identity and complete usage. |
| Sessions | Existing operational creation and context/execution flows. | Header opens Shared Manage using verified namespace/session identity. | Drafts, busy/uncertain writes, missing namespace and unresolved accepted runs disable management. Stop/Resume are operational commands. |
| Incidents | Existing report/create and append/investigation flows; Work-backed records keep their canonical Work link. | Exact saved hosted and project-qualified agent rows/details open Shared Manage with an explicit ownership/retained-usage unavailable reason. Archive/Delete/Restore remain disabled, with no lifecycle review or change request. | Header/row actions use the full returned Incident store/id. Standalone/global routes inherit no project authority; dedicated/application/unknown store ownership stays unavailable. Curated demo samples remain read-only and visible mutation controls lead to native Fork. |
| Data models and versions | Pinned registry browser; demo Add data model leads to Fork with catalog-ownership guidance. | No universal project-owned model Manage or lifecycle path. | Version detail is read-only. Registry publication is an external owning workflow. |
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

- The latest complete unit run passed 211 isolated tests and 7,894 main tests,
  with four existing skips. It predates the final copy, compact-dialog and
  compiler-warning follow-ups; affected checks are recorded separately. This
  local run does not certify the final combined source or immutable-candidate CI.
- Four paired-native folder/connection browser journeys pass at 390px and
  1440px, including nested creation, cold reload, exact environment assignment,
  restart recovery and no write replay. Mobile/desktop spacing was inspected.
- Native mutation, state, status and lifecycle calls in those journeys are real.
  The public database descriptor read is a readonly fixture: it proves navigation
  and capability presentation, **not query execution**.
- Those checks do not certify every routed screen, arbitrary provider authoring,
  legacy-project backfill or every external adapter. The gaps above remain explicit.
- Published dependency pins, immutable-candidate CI, merge/deployment receipts,
  live acceptance and draining old/in-flight writers are separate release gates.
  Hosted lifecycle rollout remains independently gated and default OFF; source
  implementation or local test success does not activate it.

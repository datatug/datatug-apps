---
format: https://specscore.org/feature-specification
status: Draft
---

# Feature: Copy a demo DataTug project

> [SpecsCore.**Studio**](https://specscore.studio): | [Explore](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/demo-project-copy?op=explore) | [Edit](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/demo-project-copy?op=edit) | [Ask question](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/demo-project-copy?op=ask) | [Request change](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/demo-project-copy?op=request-change) |
**Status:** Draft
**Source Ideas:** —

## Summary

Offer DataTug Cloud, GitHub and local Git project copies from the public demo and browser SQLite explorer, retaining exact source provenance.

## Problem

A browser database explorer needs an optional path to owning its DataTug project without interrupting SQLite editing.

## Behavior

Journey: public demo Overview or ready browser SQLite explorer → Make my own cloud copy → New Project with DataTug Cloud selected and immutable source displayed → create → copied project's Overview. Cancel returns to the originating page; a failed create keeps its title, source and operation ID for a safe retry. The copied project's Overview shows source repository, folder, full commit hash and declared source version. If no source version is declared, it explicitly says so. The server derives provenance from the exact copied revision and persists it for reloads.

The browser explorer also offers GitHub fork and local Git clone alternatives. The OPFS database and edits remain in the browser; no copy silently exports or uploads those edited database bytes. Local Git displays copyable clone and CLI commands. The separate GitHub setup wizard continues preserving source intent across sign-in/OAuth and pending setup replay.

Local project journey: selected CLI store → Add → New Project with Local DataTug CLI and the selected agent preserved → validated title and project ID → the agent creates the project inside its configured projects root → created project's Overview. Cold links and reloads recover the agent and draft from their URL/session storage. Agent startup must explicitly enable creation and writes; the browser never sends an arbitrary filesystem directory. Unreachable or read-only agents explain the next step and keep the form available for retry. Local project Archive hides it from active lists; Archived → project → Restore returns it to active lists without removing files, references, access or execution.

The source is datatug/datatug-demo-project/demo-project-1 at a verified immutable commit and folder tree. The wizard accepts generic GitHub source intent; this initial offer selects the public demo source. Destination Space and plan admission remain enforced by the existing backend flow.

## Acceptance Criteria

- Given SQLite is ready, when I do nothing, then tables remain usable and the nonblocking offer is available.
- Given the offer, when I dismiss it, then it stays compact for that dataset in the current tab session across table navigation, Back and reload; another dataset may show its own offer. If session storage is denied, dismissal survives component recreation in memory.
- Given the compact action, when I reopen it, then DataTug Cloud, GitHub and local Git choices appear.
- Given the public demo Overview, when I choose Make my own cloud copy, then New Project opens with Cloud selected and a verified immutable source.
- Given a Cloud copy, when creation succeeds and I reload its Overview, then the exact copied commit and source version or explicit unavailable status remain visible.
- Given a Cloud copy retry after an uncertain response, then the same operation ID, source commit and folder tree are reused without creating a second project.
- Given the selected CLI store, when I choose Add, then the local destination and agent are preserved and no Cloud sign-in is required for local creation.
- Given an agent with a configured projects root and write access, when I create a valid project, then the returned project ID opens its Overview; the request contains no filesystem path.
- Given an offline or creation-disabled agent, when I open local creation, then I see startup/reconnection guidance and cannot submit an unsupported create.
- Given a local project, when I archive and reload the store, then it appears under Archived; restoring it returns it to active lists without removing files or references.
- Given an archived Check, Case or Scenario, then active lists hide it while its direct detail and existing references remain available from the complete state response.
- Given a server-owned Case or hosted Incident linked to Work, when I open Manage, then lifecycle review targets the canonical Work identity; legacy standalone items keep their own identity and separately selected agent Incident stores remain unavailable until ownership is verified.
- Given an archived meaning entity or field, then active meaning rows and field lists hide it, including names merged from matching entity files; cold detail links and semantic references retain the complete source catalog. Restoring and re-entering the page makes the definition visible again.
- Given an archived connection, then discovery hides it while saved queries and explicitly selected browser working copies can still resolve its retained declaration.
- Given an archived project Card or native server definition, then active lists and Overview previews hide it while saved Board CardRefs and direct server detail verification retain the owning definition. Native server management uses the source definition ID; environment-only endpoint references do not acquire ownership.
- Given an archived native DB model, then metadata search, schema discovery and new target choices hide it while explicit saved query targets retain their full model metadata.
- Given an old local archive acknowledgement replayed after another tab restored the project, then the menu reads current registry state before displaying its badge and next action.
- Given storage or database replacement warnings, then they appear before the optional project copy offer.
- Given a pending GitHub source lookup, when I dismiss, change datasets or navigate away, then its late success or error cannot redirect me or display stale feedback.
- Given the local choice, then verified git clone and datatug serve commands appear with the browser storage explanation.
- Given the GitHub fork choice, then the fork dialog preserves the repository and project folder; errors stay visible and retryable.
- Given a copy draft, then refresh/sign-in/OAuth preserves its source and destination, and pending setup replay uses the same immutable source.
- Given a submitted setup, then pending/merged/closed/error behavior follows the existing project setup flow.
- Given copying, then the server separately authorizes source read and destination write; revoked source access or destination authority returns a visible denial with no unverified copy.
- Given a retry or pending setup replay, then the same immutable source commit and folder tree are reused. Destination conflicts remain visible; cancel leaves the source unchanged.
- Given unsafe paths, unsupported objects or oversized source content, then the backend rejects the copy before publishing destination content.
- A deployed GitHub journey receipt must cover real source read, destination PR creation and merge-to-open; mocked UI and backend tests are recorded separately from deployed acceptance.
- Focused component tests cover offer states and source request preservation; a browser journey checks dismissal, reopening, local instructions and continuing SQLite CRUD.

## Open Questions

None at this time.

---

_This document follows the https://specscore.org/feature-specification_

---
*This document follows the https://specscore.org/feature-specification*

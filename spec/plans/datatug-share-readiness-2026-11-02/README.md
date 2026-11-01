---
format: https://specscore.md/plan-specification
status: Draft
---

# Plan: DataTug share readiness by 2 November 2026

**Status:** Draft
**Source:** none
**Date:** 2026-11-01
**Owner:** root-coordinator
**Supersedes:** —

## Summary

Share the best qualified DataTug.app release by **2 November 2026, 18:00 Europe/Dublin (UTC)**, with a hard end-of-day deadline of 23:59. The user authorized deployment after gates and explicit postponement where necessary. This is a share-readiness cut, not a claim that the original universal project/item create, edit, Archive and Restore requirement is complete. Audit continues independently while two implementation workers fix the selected release issues.

### User journey and observable acceptance

| Step | New user's journey | Observable good result |
| --- | --- | --- |
| J1 | Open the landing page and try the demo without signing up. | Honest entry points reach a useful read-only demo; no unexpected signup wall or dead-end action. |
| J2 | Explore a SQLite database, run a query, save when permitted, and reopen its URL cold. | Real results appear without an extra tap; the persistent query identity survives navigation/reload. Shared editor behavior is checked once, not once per database engine. |
| J3 | Make a Cloud copy of the demo, reload it, Archive a referenced item and the project, then Restore. | The copy records the actual immutable source commit/tree and declared content version. Archive changes discovery, while direct reads, references and execution continue; Restore reverses visibility. |
| J4 | Select an authorized local CLI, create a project, reload it and Archive/Restore. | The selected agent receives only its own credential; creation is root-bound and recoverable. Normal environment discovery works without inventing owner permission. |
| J5 | Open a data-model row and return to its list. | Canonical nested routes work on first click and cold entry; Back does not append duplicated path segments. |
| J6 | Encounter an unavailable provider action or transient read failure. | The screen explains its actual limitation or offers retry; it does not fabricate success, empty ownership, or a destructive workaround. |
| J7 | Use the deployed release after all gates. | The deployed artifact matches the reviewed candidate; the public journey and separately authorized persistence checks have live evidence. |

## Approach

Freeze scope today, qualify the smallest coherent candidate, then use one coordinated Apps integration and final combined CI. Preserve explicit ownership, permissions, immutable fixtures, current actor/session/visit fences and confirmed-write recovery. The dedicated audit worker continues the finite 25-family inventory while two implementation workers address release repairs; audit findings do not automatically enter this release. Opus 5.5 reviews the plan and audit batch through the coordinator, using a compact evidence packet rather than the whole source conversation.

### Schedule and release cut

All times below are **Europe/Dublin, UTC**, on the stated dates.

| Cutoff | Owner | Required outcome |
| --- | --- | --- |
| 1 Nov 20:00 — scope freeze | Coordinator | Select only reviewed, qualified lanes. Defer whole unready feature branches; record exact included pins and exclusions. |
| 2 Nov 10:00 — candidate code freeze | Coordinator + two implementers | All release repairs integrated, dependency pins released, focused checks and independent reviews complete. Further changes only for P0 security, data integrity or first-touch blockers. |
| 2 Nov 13:00 — final exact-head CI | Coordinator | One final combined candidate has every required gate green. Named failures receive focused diagnosis/reruns before a changed candidate reruns its required gates. |
| 2 Nov 16:00 — deployment and live acceptance | Coordinator + owning release operators | Governed merge/deploy complete; exact artifact identity and public/live acceptance recorded. |
| 2 Nov 18:00 — share-ready target | Coordinator | Shareable URL, concise known limits and finite audit report available. |
| 2 Nov 23:59 — hard deadline | Coordinator | Delivery or a precise safety/gate blocker is reported; no silent extension, false completion, CI waiver or unsafe deployment. |

If time becomes critical, the smallest qualified batch wins. Remove an unready optional lane rather than mixing incomplete provider ports. A P0 authorization, destructive-write or corruption risk must be repaired or its unsafe action disabled with an honest explanation; a deadline does not waive it. Changes to an exact candidate invalidate only the evidence they actually affect, while required combined CI still binds the final head.

### Release scope and conditional additions

| Class | Scope | Admission / treatment |
| --- | --- | --- |
| P0 | J1–J6, lifecycle reference preservation, permissions/data integrity, model navigation A02 | Must pass or expose a safe, honest unsupported state. Preserve the original universal CRUD requirement in the deferred ledger. |
| Ready lanes to compose | QueryDock `82ec…`, lazy browser adapters PR #688, Access `e291…` plus its E2E forward fix, non-Git discovery Apps `1d123b86…` plus released CLI containing `367abbdc…`, embedded feedback `bfe…` | These are coordinator-reported source candidates, not final release pins. Coordinator verifies full SHAs, current ownership, independent receipts, released dependency graph and final combined checks. |
| Conditional | Cloud existing Check/Validator/Scenario editors R7 | Include only if owning tests, independent review and real Cloud fixture are green before 1 Nov 20:00. Pending ACK settlement, visit re-entry and draft-version recovery remain open until proved; metadata management must not grant runtime/Case permission. |
| Conditional, default deferred | Entity editing across Cloud/GitHub/local | Defer the whole unready branch unless all provider conditional writers, security refinements and evidence are qualified by scope freeze. Do not ship an unsafe partial port. |
| Conditional external addition | Current CHApp contribution | Include only with registry, independent review and owning-adapter proof by scope freeze. Do not repeat the editor UI matrix per engine. |
| D1 — post-share | GitHub Detective definition authoring; Cloud Cases | Known unmet provider requirements, not fixed and not a request for human product judgment. |
| D2 — post-share | New owned model references; Meanings update preserving semantic identity | Keep external scanned/registry objects distinct from project-owned CRUD. |
| D3 — post-share | Unsupported native Board/Card/server conditional authoring | Defer unless a small complete repair is independently verified before freeze. Do not remove read-only fences merely to reveal a form. |
| D4 — post-share | New mapped-auth cutover, PWA, query graphs, new-provider roadmap | Independent future work must not hold the share release. |

### Finite audit coverage

The audit ends when every row below has an evidence record or an explicit unverified gap, not when every feature has been implemented. For each row record **source contract, actual UI, fixture, distinct provider, and deployed/live** evidence separately, with exact revision/URL, observed result and limitation. Historical reported receipts are not fresh verification. A source read cannot become a browser PASS; a deployed older UI cannot certify a newer candidate. Check loading/error/retry, keyboard/focus and mobile layout where observed; otherwise mark those cells unverified.

| # | Screen family | Remaining audit emphasis |
| --- | --- | --- |
| 1 | Project overview | Entry/discovery and truthful ownership/actions |
| 2 | Queries list | Normal discovery versus archived direct access |
| 3 | Query editor | Reuse SQLite shared-UI evidence; cold saved identity |
| 4 | Query folders | Qualified native create/archive; identify rename/provider gaps |
| 5 | Boards list | Discovery/new entry and ownership |
| 6 | Board detail | General native editing versus hosted/session-only controls |
| 7 | Cards list/detail | Qualified native authoring fence and actual writer support |
| 8 | Servers list/detail | Configuration/edit/assignment and body/provider contract |
| 9 | Configured database/browser connections | Assignment, recovery and normal provider reads |
| 10 | Environments list | Restricted-reader non-Git discovery; active/archived rows |
| 11 | Environment detail | Full order/direct references retained during visibility changes |
| 12 | Meanings/entities/fields | Provenance clarity, identity-preserving update gap |
| 13 | Legacy new-entity | Real owning create/edit port versus unsupported state |
| 14 | Checks | Existing metadata editor and provider admission |
| 15 | Validators | Canonical ID, cold detail and pending-save version |
| 16 | Cases | Runtime/metadata ownership and provider limits |
| 17 | Scenarios | Existing editor, canonical cold URL and visit fences |
| 18 | Work items | Collaborative ownership versus project/runtime views |
| 19 | Items/Archived | Restore discovery and exact owning identity |
| 20 | Watch | Operational state distinct from discovery Archive |
| 21 | Sessions | Namespace identity and preserved direct access |
| 22 | Incidents | Work-linked owning identity; standalone versus sample records |
| 23 | Data models/versions | Actual row/Back navigation A02; external registry ownership |
| 24 | Source workspace/Shipping | Read versus publishing authority; honest unavailable states |
| 25 | Quicksearch/tags/schema/diff/catalogs/tables/results | Reuse shared UI evidence; remaining discovery/cold-reference gaps |

Each finding includes entry/reproduction, expected/observed behavior, user impact, evidence class, new versus already-known status, owner and disposition. Preserve the existing 22 issue classes in the lessons ledger; propose rules/UI-bible improvements only where they add a concrete missing control. Difficulty or absent implementation alone is not human judgment. An actual unresolved product decision must state competing outcomes and the decision needed.

### Process improvements applied to this release

- Verify the actual owning forms and endpoints before declaring a provider unsupported; the initial blanket Cloud-definition diagnosis was false.
- Prove wire DTOs, published versions and owning adapters rather than inventing a plausible port. Keep read capability separate from Manage and runtime execution.
- Test pending writes, edits made while saving, cached-page departure/re-entry and confirmed ACK settlement; no stale version, replay or late navigation into another scope.
- Use canonical semantic identity and exact actor/project/provider/branch/namespace fences. External registry content is not automatically project-owned.
- Use immutable, isolated fixtures and current released command contracts. Preserve real persistence, direct references and negative permission assertions.
- Keep focused/source, fixture/provider, exact-head CI, artifact/deployment and live acceptance receipts distinct. Reuse unaffected evidence; rerun named failures and avoid duplicate database-engine UI matrices.
- Maintain one Apps landing owner and explicit finite runtime leases. Two implementation workers continue while audit proceeds; stop optional scope at the release cut.

## Tasks

### Task 1: Review this plan and lock release scope

**Status:** planning
**Verifies:** J1–J7 have observable acceptance, owners and deadlines; conditional/deferred work is explicit.

Coordinator obtains actual Opus 5.5 plan review, resolves findings, publishes exact included pins at scope freeze and assigns the two implementation workers. Sol audit owns the independent coverage ledger. External source owners retain their releases/security boundaries; no competing landing.

### Task 2: Complete the finite remaining audit in parallel

**Status:** planning
**Verifies:** All 25 families have five evidence columns or named unverified gaps, with findings ranked and dispositioned.

Sol audit inspects uncovered public/source journeys without repeating already-qualified shared QueryEditor/database matrices. Coordinator supplies an owned candidate fixture for authorized CRUD when available. Finish the share-cut audit inventory by code freeze; post-share audits can add evidence without pretending the cut had it.

### Task 3: Qualify P0 repairs and eligible lanes

**Status:** planning
**Verifies:** J1–J6; no unsafe permission/destructive behavior; A02 row/Back navigation works.

Two implementation workers finish bounded admitted repairs under independent review. Coordinator verifies original focused receipts, dependency releases, real provider distinctions and conditional lane cutoffs. Defer rejected/unready lanes whole and record the remaining requirements.

### Task 4: Freeze and qualify one final candidate

**Status:** planning
**Verifies:** J1–J6 on the exact combined candidate; immutable source, full-order/reference retention and negative permissions remain intact.

Coordinator composes reviewed source using WB and runs required combined CI once on the frozen head. Use one SQLite end-to-end shared editor journey; separately prove Cloud/GitHub/local persistence/auth contracts. No mock response substitutes for claimed real-provider acceptance, no widened timeout or weakened assertion substitutes for a fix.

### Task 5: Deploy and verify live

**Status:** planning
**Verifies:** J7 and the whole J1→J2 public journey; separately authorized J3/J4 persistence checks.

Coordinator performs governed landing/deployment only after gates, records candidate/artifact/deployed identity, then checks actual public entry/demo/query/cold navigation and authorized provider lifecycle acceptance. Preserve rollback capability and monitor critical errors. A health endpoint alone is not user-flow acceptance.

### Task 6: Publish the share report and deferred backlog

**Status:** planning
**Verifies:** Shareable URL by target; all 25 audit rows and all original unmet requirements have truthful status.

Coordinator publishes concise working/unsupported/unverified/deferred findings with owners and evidence links. Sol audit supplies coverage and recommendations; Opus reviews the audit batch. Confirm the delivery target was remotely pushed/deployed, then clean only this effort's completed branches/worktrees through WB after landing. Do not remove active external work.

## Open Questions

- Exact combined release head, deployment artifact and live receipts are deliberately pending execution; the coordinator fills them at their gates.
- Whether the conditional Cloud-definition, entity and CHApp lanes meet the 1 November 20:00 admission gate is an evidence outcome, not permission to extend scope or the deadline.
- No new human product choice currently blocks this share cut. Known deferred universal CRUD gaps remain requirements for subsequent delivery.

---
*This document follows the https://specscore.md/plan-specification*

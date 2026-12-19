---
format: https://specscore.org/plan-specification
status: Draft
---

# Plan: DataTug share readiness by 2 November 2026

**Status:** Draft
**Source:** none
**Date:** 2026-11-01
**Owner:** root-coordinator
**Supersedes:** —

## Summary

Execution checkpoint: [1 November 20:00 release register](release-register-2026-11-01.md). This records frozen scope and outstanding gates, not release approval.

Share the best qualified DataTug.app release by **2 November 2026, 18:00 Europe/Dublin (UTC)**, with a hard end-of-day deadline of 23:59. The user authorized deployment after gates and explicit postponement where necessary. This is a share-readiness cut, not a claim that the original universal project/item create, edit, Archive and Restore requirement is complete. Audit continues independently while two implementation workers fix the selected release issues.

### Progress snapshot — 1 November 2026, 18:30 UTC

This snapshot updates the execution status of the previously Opus-reviewed plan; it preserves the historical review inputs below. The **18:00 target / 23:59 hard deadline on 2 November**, **20:00 scope freeze today**, and existing code/dependency cuts remain unchanged. Root is the sole Apps integration, merge and deployment owner. Final admitted pins, repair/reviewer register and F0 whitelist will be recorded at 20:00; no new merge, deployment or live acceptance is asserted here.

| Evidence / work | Current disposition |
| --- | --- |
| Combined candidate `36aa76c66f709029a13980d2d4b7b967f6307fe5` | [CI 41331066137](https://github.com/datatug/datatug-apps/actions/runs/41331066137) completed **failure**. Four direct failed jobs: `test-main`, the Session step within `journey e2e (real datatug-cli agent)`, and both QueryDock browser/deploy jobs. Two further failed jobs are downstream: `e2e-fiddle-feedback` could not obtain its required candidate, and `deploy-gate` aggregated failed prerequisites. This does not establish a feedback browser product failure. App deployment was skipped. |
| Successful gates on that same candidate | Access, first Cloud project, checkout, build, both app bundles, browser providers, query mobile/author, app shards/gates and the other successful browser jobs retain their exact-run evidence. They do not turn the overall run green or qualify changed successor source. |
| Session admission repair `2ed031dbda194018e28bd9be46252eb8e45f8674` | Independently reviewed: 58 owning tests and one real released CLI 0.133.0 continuity journey passed locally. Fresh-read admission is retried once; no command replay or durable-journal deletion. Successor combined CI is pending. |
| Cloud create/copy safety `96d86260f54ce9597341aab1b3b1eafc8915d737` | 155 owning tests plus type/lint/format/UI guards passed locally and the initial source review passed. Subsequent Astra R2 review closed ASTRA04 but found ASTRA01 only partially fixed: cached leave → different destination → re-entry can preserve the command while leaving its retry unable to settle. The original Cloud author owns a bounded forward repair and regression; this row is **partial**, with successor review/qualification still pending. This refines the existing finding, not a new finding count. |
| Home feedback diagnostics `7b707185351bb3c4833fd21f4f4812bc7efee694` | Twelve owning tests, typecheck and lint pass. The native busy assertion and timeout are unchanged; failure-only fixed booleans will discriminate the next CI result. **The original CI cause is unresolved, not fixed.** Bounded hydration/order probes did not reproduce it; no speculative isolation or timeout remedy is admitted. |
| Assigned forward fixes | Entity original-intent/account-generation fence is assigned to `cloud_delivery`; normal provider discovery to its Security owner; Cloud retry settlement to `cloud_copy_safety`. Their final reviewed pins and qualification remain register entries to complete, not assumed PASS. Dedicated QueryDock qualification is resource-blocked; it is not a test pass. |
| Audit inventory and finding register | All 25 screen families are dispositioned. Evidence remains 22 source inspections / 14 older-public observations, plus fresh candidate UI on seven required families and the row 14 Check-reference path; source-binding limitations remain explicit. The 22 issue classes and 17 tracked findings are separate counts: seven A-series findings + the prior acknowledgement issue + five Opus findings + four Astra code majors. Repeated visual observations are linked to their existing finding, not counted again. |

**Required final reviews:** the user now explicitly requires actual **Opus 5.5 and Astra exact-final-head code, security and design reviews** before merge/deployment. Earlier Opus plan-only and UI reviews are not code approval. Initial Astra review raised four code majors and repeated some visual observations; disposition must bind the final candidate. Root's Opus code-risk review is in progress using a narrowed read-only packet after the first broad attempt timed out; a timeout is not a completed review. Both final review receipts and all required CI gates must be complete before release. The 17:00 deployed audit/evidence review remains a separate post-deployment obligation.

### User journey and observable acceptance

| Step | New user's journey | Observable good result |
| --- | --- | --- |
| J1 | Open the landing page and try the demo without signing up. | Honest entry points reach a useful read-only demo; no unexpected signup wall or dead-end action. |
| J2 | Explore the public SQLite demo, run a query and reopen its public URL cold. In an authorized owned fixture, save and reopen a persisted query. | Real results appear without an extra tap. Public read/run/cold entry and the separate owned save/cold identity check pass. Shared editor behavior is checked once, not once per database engine. |
| J3 | Make a Cloud copy of the demo, reload it, Archive a referenced item and the project, then Restore. | The copy records the actual immutable source commit/tree and declared content version. Archive changes discovery, while direct reads, references and execution continue; Restore reverses visibility. |
| J4 | Select an authorized local CLI, create a project, reload it and Archive/Restore. | The selected agent receives only its own credential; creation is root-bound and recoverable. Normal environment discovery works without inventing owner permission. |
| J5 | Open a data-model row, return to its list and reopen the detail cold; follow the public Check’s saved-query reference. | A02 model row/Back/cold routes and A06 Check→query entry work on first click, with no duplicated or double-encoded path. |
| J6 | Encounter an unavailable provider action or transient read failure. | The screen explains its actual limitation or offers retry; it does not fabricate success, empty ownership, or a destructive workaround. |
| J7 | Use the deployed release after all gates. | The deployed artifact matches the reviewed candidate; the public floor has live evidence; separately authorized persistence checks have actual live evidence or are explicitly reported as not live-verified. |

## Approach

Freeze scope today, qualify the smallest coherent candidate, then use one coordinated Apps integration and final combined CI. Preserve explicit ownership, permissions, immutable fixtures, current actor/session/visit fences and confirmed-write recovery. The dedicated audit worker continues the finite 25-family inventory while two implementation workers address release repairs; audit findings do not automatically enter this release. Opus 5.5 reviews the plan and audit batch through the coordinator, using a compact evidence packet rather than the whole source conversation. Actual final-head Opus 5.5 and Astra code/security/design approval is a separate required release gate.

### One P0 definition and mandatory share floor

**P0 means an authorization regression, destructive write, data corruption, or failure of J1, J2 or J5 (including A02/A06 first-touch navigation).** Sol audit reports these immediately; the coordinator assigns repair and independent review. J1/J2/J5 must work: disabling the demo, query run, model entry or Check reference is not an acceptable unsupported fallback. A non-floor unsafe action may be disabled with an honest explanation; if risk cannot be contained, the result is NO-GO. Other findings enter the ledger without interrupting the release workers.

J3/J4 retain their already-qualified lifecycle baseline and target actual authorized provider proof. Only genuinely unsupported provider actions may present an honest unavailable state. A known broken implemented creation/copy/archive flow cannot be relabelled unsupported. Missing new live evidence is reported as **not live-verified**, never as either proved support or a fabricated unsupported feature. A regression from the qualified baseline blocks that candidate until repaired or its introducing lane is removed through WB. A pre-existing non-destructive non-floor break may ship only as a truthful **known broken** public limit with a ledger owner; it is not relabelled unsupported.

### Schedule and release cut

All times below are **Europe/Dublin, UTC**, on the stated dates.

| Cutoff | Owner | Required outcome |
| --- | --- | --- |
| 1 Nov 20:00 — scope freeze | Root coordinator | Record the full SHA, journey/dependency, independent review, required local/provider receipts and inclusion decision for every lane. Named assigned forward fixes may be recorded with review pending until the 22:00 reviewer gate; no unnamed new scope enters afterward. |
| 1 Nov 20:30 — next composed CI rehearsal | Root coordinator | Run the composed release-floor candidate tonight; latest start 2 Nov 07:00. Reuse unchanged green results instead of repeating a mandatory full run merely because 10:00 arrived. |
| 1 Nov 22:00 — fixture and reviewer admission | Root coordinator | Owned fixtures/authorization and an independent reviewer exist for each included repair. Defer a repair without a reviewer unless it is P0, in which case resolve or NO-GO. |
| 2 Nov 09:00 — dependency release cut | External source owners + Root | Required immutable dependency releases are published and compatibility checked. Cut the dependent optional lane if missing; required floor dependencies must be resolved or NO-GO. |
| 2 Nov 10:00 — candidate code freeze / pre-candidate inventory | Root + two implementers / Sol audit | Reviewed release repairs and released pins are composed. Close the finite inventory with explicit non-floor gaps; floor rows still require actual candidate UI, not source-only closure. |
| 2 Nov 12:00 — latest changed-candidate restart for 18:00 target | Root coordinator | Conservative budget: three hours CI plus three hours deployment/acceptance. Later optional changes miss this cut. Delta audit and Opus review must overlap the late candidate’s live acceptance to fit; every gate still finishes before the report. This is a budget boundary, not a promise of 18:00 completion or permission to skip audit/live gates. |
| 2 Nov 13:00 — normal final exact-head CI | Root coordinator | Every required gate binds the final head and is green. Reuse only valid unchanged exact-head results; named failure diagnosis precedes required changed-candidate reruns. |
| 2 Nov 16:00 — deployment and live acceptance | Coordinator + owning release operators | Governed merge/deploy complete; exact artifact identity and public/live acceptance recorded. |
| 2 Nov 17:00 — deployed delta audit and Opus batch review | Sol audit + Opus 5.5, Root coordinator | Finish actual live floor and touched-row delta, then review the evidence batch. Internal report separates unverified/deferred gaps. |
| 2 Nov 17:00 — latest changed-candidate restart for 23:00 contingency | Root coordinator | Same six-hour budget leaves one hour before hard EOD. Delta audit and Opus review overlap live acceptance; the candidate cannot ship/report until all gates finish, before the hard 23:59 deadline. |
| 2 Nov 18:00 — share-ready target | Root coordinator | Publish the verified URL and short public known limits; publish the internal audit separately. Monitor from deployment through at least 18:00 (or completion of a later contingency). |
| 2 Nov 23:59 — hard deadline | Coordinator | Delivery or a precise safety/gate blocker is reported; no silent extension, false completion, CI waiver or unsafe deployment. |

A changed candidate after 12:00 loses the ordinary target buffer; after 17:00 it cannot be assumed to fit the hard EOD budget. The coordinator must state the changed forecast and choose a previously qualified floor or NO-GO. A02/A06 currently fail in production, so existing production is **not** an eligible fallback simply because it is deployed. No known-green floor or nonzero open P0 at the cut means an honest NO-GO, not a claim of completion. Changed source invalidates the evidence it affects; all required combined gates still bind the final head.

### Executable fallback F0

F0 is the first independently reviewed, WB-composed and tested green release floor: the pinned existing lifecycle baseline, P0 A02/A06 navigation repairs, necessary source/scope/test forward fixes and their complete released dependency closure. It excludes unready Cloud definitions, full entity editing, CHApp, mapped-auth cutover, PWA and query graphs. Already-qualified QueryDock `82ec…` and PR #688 hardening may remain where part of the tested dependency closure; do not casually strip browser/CI controls. Embedded feedback is the first optional lane to omit if unqualified and not needed by the floor.

The first combined rehearsal already ran at 17:21 on 1 November and produced the 36aa CI result above. Root must compose F0 for the **next 1 November 20:30 rehearsal (latest start 2 November 07:00), with green results by 10:00**, record its full source/dependency/artifact whitelist and receipts, and demonstrate J1/J2/J5; the fallback cannot remain a paper list of prefixes. These full pins are pending this plan’s execution and must be resolved at the 20:00 gate. Do not hand-unmerge composed lanes: use a WB-governed forward fallback candidate and fresh affected/required gates. Only a candidate with actual green floor, zero unresolved P0 and compatible rollback data can replace a failed candidate.

### Release scope and conditional additions

| Class | Scope | Admission / treatment |
| --- | --- | --- |
| Mandatory floor | J1/J2/J5, including A02/A06; authorization/destructive-write/corruption safety | Must actually pass; no unsupported fallback for these journeys. J3/J4 keep qualified baseline behavior; preserve unmet universal CRUD requirements in the deferred ledger. |
| Ready lanes to compose | QueryDock `82ec…`, lazy browser adapters PR #688, Access `e291…` plus its E2E forward fix, non-Git discovery Apps `1d123b86…` plus released CLI containing `367abbdc…`, embedded feedback `bfe…` | Journey mapping: QueryDock→J2; #688→J2 adapter/bundle dependency safety; Access→J3/J4 authority; environment discovery→J4 and floor rows 10/11; feedback→optional first-touch support, cut first if unqualified. At 20:00 Root records exact full SHAs, reviews/receipts and dependency closure; until then these prefixes are planning references, not admitted release pins. #688 already has 28 Node boundary/factory checks and no NPM manifest change; reuse that evidence, no new engine UI matrix. |
| Composed; successor evidence required | Existing Cloud Check/Validator/Scenario editors | The reviewed metadata lane and real Cloud fixture are in the 36aa candidate; prior ACK/version/visit fixes retain their receipts. The new create/copy recovery forward fix above still needs successor composition/CI. Metadata management grants no runtime/Case permission. |
| Deferred now | Full entity editing across Cloud/GitHub/local | The safety owner has preserved the whole 25-file WIP branch (manifest `c6fd…`) and deferred it. Separate legacy Entity/server safety-only work may make reachable actions truthfully read-only/unavailable; it does not admit the full feature or claim CRUD parity. |
| Deferred whole until post-share | Current CHApp contribution | The VM owner recorded whole-lane deferral at 15:18 and Root accepted it. CHApp is excluded from this cut; no conditional admission remains. PWA, query graphs and mapped-auth cutover remain excluded under their existing whole-lane boundaries. |
| D1 — post-share | GitHub Detective definition authoring; Cloud Cases | Known unmet provider requirements, not fixed and not a request for human product judgment. |
| D2 — post-share | New owned model references; Meanings update preserving semantic identity | Keep external scanned/registry objects distinct from project-owned CRUD. |
| D3 — post-share | Unsupported native Board/Card/server conditional authoring | Defer unless a small complete repair is independently verified before the **1 November 20:00 scope freeze**. Do not remove read-only fences merely to reveal a form. |
| D4 — post-share | New mapped-auth cutover, PWA, query graphs, new-provider roadmap | Independent future work must not hold the share release. |

### Assigned repair and review register

| Work | Repair owner | Independent reviewer / coordinator | Acceptance |
| --- | --- | --- | --- |
| A02 model row/Back/cold and A06 Check reference | Sol Apps delivery (`apps_delivery`) | Root native Sol, not author | J5 actual nested UI + cold link and reference identity |
| Existing Cloud metadata editors / create-copy recovery forward fix | Sol Apps delivery / `cloud_copy_safety` | Root native Sol or assigned non-author peer | Composed metadata receipts; successor J3 recovery, visit/ACK and provider acceptance |
| Legacy Entity/server truthful safety; permissions/data integrity | Sol Cloud delivery (`cloud_delivery`) | Root native Sol or assigned non-author peer | Unsafe entry absent/read-only/honestly unavailable; owning mutation boundaries unchanged |
| Environment released pin / normal provider discovery, Access/QueryDock/#688 closure | Root with external owning source authors; Security owner for provider discovery | Exact existing non-author receipts; Root verifies composition | J2/J3/J4, no unmanaged dependency upgrade |
|25-family inventory, candidate floor and deployed delta | Sol local delivery (`local_delivery`) | Opus 5.5 batch review, Root resolves findings | Actual candidate floor rows and explicit non-floor gaps |
| F0 composition, CI, deployment, rollback, report | Root coordinator | Non-author lane reviews + required final-head Opus 5.5 and Astra code/security/design reviews; separate Opus audit review | J1–J7 and final artifact identity |

At 20:00 Root appends each admitted lane’s full SHA/reviewer/receipt, and each named forward fix’s owner plus completed or explicitly pending review, to this register. Forward-fix independent reviewer assignment is due by 22:00; an unreviewed repair does not become eligible to deploy. There is one Apps landing owner; external CLI/Backend owners publish their own released dependencies.

### Finite audit coverage

All 25 families now have an explicit disposition; this is inventory coverage, not 25 runtime passes or universal creator support. The historical baseline retains **22 source inspections and 14 older-deployed read-only UI observations**, with production source `2be1da06ef1250fa507968e1653e4b373db772e8` and inspected Root candidate `fb14d29d4d15648202f4957fe84b05e79ba204b2`. The later fresh candidate audit observed seven required families (rows 1/2/3/10/11/19/23) plus the row 14 A06 reference; record its actual artifact/source binding and limitations rather than treating those observations as final successor or deployed proof. The 18:30 snapshot names the subsequently CI-tested 36aa head. No later candidate silently replaces a historical identity. Record exact built/deployed revisions and URLs for each later pass.

For every row keep **source contract, actual UI, fixture, distinct provider, deployed/live** columns separate. Use “N/A: shared UI; SQLite proof at <exact revision>” for a genuinely shared UI provider cell, rather than inventing missing engine tests. Existing fixture/provider receipts keep their original revision, scope and limitation. **Rows 1, 2, 3, 10, 11, 19, 23 and the row 14 A06 Check→query path require actual UI evidence on the exact candidate head and cannot close as gaps. This is a pre-deploy gate due by 13:00, or within a changed candidate’s CI window; missing evidence means do not deploy / NO-GO.** Remaining non-floor unverified cells become explicit deferred evidence, not PASS.

After deployment, audit the mandatory J1/J2/J5 live floor and all rows touched by included lanes by 17:00; Opus reviews that evidence batch at 17:00 and the report targets 18:00. J3/J4 use authorized isolated fixtures, and J6 failure/retry acceptance is fixture-only unless separately observed live. Keyboard/focus/mobile cells remain unverified where not actually tested; do not convert a desktop screenshot or source read into responsive/accessibility acceptance.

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

Each finding includes entry/reproduction, expected/observed behavior, impact, evidence class, new/known status, owner and disposition. Check every deferred feature’s reachable entry: it must be absent, read-only or honestly unsupported; an unsafe route is P0, not an acceptable deferral. Preserve the 22 issue classes and the separate 17-finding register described in the snapshot; deduplicate repeated visual findings. Record recommendations now, but defer new rules/UI-bible writing until after share; no new binding rules in this cut. Difficulty or absent implementation alone is not human judgment. A real unresolved product choice must state competing outcomes.

### Fixture authorization and rollback

By 1 November 22:00 Root establishes explicit authorization and isolated throwaway fixtures: Root operates the Mac browser against the owned capped-Linux released CLI and Cloud emulator/provider fixtures. Never use the founder’s private projects. A missing owned J2 save/cold fixture leaves the mandatory J2 floor unmet: resolve it or declare NO-GO. Candidate fixture/emulator evidence is not production Cloud acceptance. Missing live J3/J4 authorization means “not live-verified” with the prior baseline receipts scoped honestly; it does not excuse a broken implemented flow.

Before app deployment Root records the previous deployed artifact/deployment as the containment rollback target, verifies prior app compatibility with already-published CLI/Backend dependencies, and proves it can read existing plus newly written data. Publish required dependencies before the app; no irreversible data migrations in this cut. A new deployed artifact that fails J1/J2/J5 or any P0 check is rolled back first to a compatible verified target, then repaired through a fresh reviewed candidate/gate pipeline. Rollback restores prior service; it is not a share-ready fallback unless that artifact actually passes the floor. Current production’s A02/A06 failures still make it ineligible for sharing. If no safe rollback/floor exists, contain unsafe actions and report NO-GO. Monitor from deployment through 18:00, or until later contingency acceptance completes.

### Process improvements applied to this release

- Verify the actual owning forms and endpoints before declaring a provider unsupported; the initial blanket Cloud-definition diagnosis was false.
- Prove wire DTOs, published versions and owning adapters rather than inventing a plausible port. Keep read capability separate from Manage and runtime execution.
- Test pending writes, edits made while saving, cached-page departure/re-entry and confirmed ACK settlement; no stale version, replay or late navigation into another scope.
- Use canonical semantic identity and exact actor/project/provider/branch/namespace fences. External registry content is not automatically project-owned.
- Use immutable, isolated fixtures and current released command contracts. Preserve real persistence, direct references and negative permission assertions.
- Keep focused/source, fixture/provider, exact-head CI, artifact/deployment and live acceptance receipts distinct. Reuse unaffected evidence; rerun named failures and avoid duplicate database-engine UI matrices.
- Capture the original intent generation before the first asynchronous lookup and retain actor/status epochs through dispatch and acknowledgement, including account A→B→A. Current equality alone cannot prove an unchanged intent.
- Persist uncertain commands before dispatch and preserve their exact saved destination on cold entry; only the owning visit may clear/rotate a confirmed command. Storage failures fail closed without a second mutation.
- Use normal provider discovery for ordinary readers; successful reads do not grant owner-management inventory authority. Keep complete definitions/order for references and filter only discovery.
- Require a discriminating RED before selecting test isolation, hydration or timeout fixes. Passing local probes do not explain a CI-only failure; retain semantic assertions and emit only safe fixed diagnostics where the cause remains unknown.
- Count direct CI failures separately from downstream missing-candidate/aggregation failures; successful independent gates retain their exact-head scope but never imply an overall pass.
- Maintain one Apps landing owner and explicit finite runtime leases. Two implementation workers continue while audit proceeds; stop optional scope at the release cut.

## Tasks

### Task 1: Review this plan and lock release scope

**Status:** planning
**Verifies:** J1–J7 have observable acceptance, owners and deadlines; conditional/deferred work is explicit.

Root coordinator preserves the completed Opus 5.5 plan-review history below, obtains the required final-head Opus 5.5 and Astra code/security/design reviews, publishes full admitted/F0 pins and evidence at 20:00 and assigns the repair/reviewer register. Sol audit owns the independent coverage ledger. External source owners retain their releases/security boundaries; no competing landing.

### Task 2: Complete the finite remaining audit in parallel

**Status:** planning
**Verifies:** 25-family pre-candidate disposition by 10:00; candidate floor rows1/2/3/10/11/19/23 plus row14 A06 have exact-head actual UI evidence before deploy; touched/deployed delta closes by 17:00.

Sol audit keeps source/public observations moving without duplicate editor/engine UI tests. Root supplies owned fixtures/authorization by 22:00 today. Retain 22 source / 14 older-public counts and the fresh seven-family + row 14 observations with their source-binding limits; obtain any missing final-candidate floor proof and distinguish later deployed evidence. No non-floor gap masks missing floor acceptance; Opus reviews the audit batch 17:00 tomorrow.

### Task 3: Qualify P0 repairs and eligible lanes

**Status:** planning
**Verifies:** J1–J6 within their stated evidence limits; no unsafe permission/destructive behavior; A02 row/Back/cold and A06 Check→query navigation work.

Named workers/reviewers finish admitted repairs. Root verifies full 20:00 pins, external releases by 09:00 and reachable deferred-entry safety. F0 follows the rehearsal window and is green by 10:00; conditional work that misses admission is excluded whole through WB. QueryDock/#688 proof is reused for their required dependency closure, not a repeated engine matrix.

### Task 4: Freeze and qualify one final candidate

**Status:** planning
**Verifies:** J1–J6 on the exact combined candidate; immutable source, full-order/reference retention and negative permissions remain intact.

The first combined CI rehearsal ran at 17:21 today; Root runs the next composed rehearsal tonight 20:30 (latest 07:00 tomorrow), and reruns required gates for composition changes. Reuse valid exact-head green results; final head must satisfy every required gate and both final-head code/security/design reviews. Shared SQLite UI is tested once, distinct Cloud/GitHub/local storage/auth separately. Respect 12:00/17:00 changed-candidate budget boundaries; no mock, arbitrary timeout, weakened assertion or waiver replaces proof.

### Task 5: Deploy and verify live

**Status:** planning
**Verifies:** J7, J1→J2 public read/run/cold journey, J5 model row/Back/cold and A06 Check→query live; owned J2 save/cold and J3/J4 authorization remain separately evidenced. J6 is fixture-only unless actually observed live.

Root lands/deploys only after gates and records exact source/artifact/deployed identity. Execute J5 row/Back/cold and A06 reference, not just a generic navigation smoke test. Keep owned J2 save separate from the read-only public demo. Use the compatibility/rollback contract above, monitor through 18:00 and rollback a failed new floor first. A health endpoint is not user-flow acceptance.

### Task 6: Publish the share report and deferred backlog

**Status:** planning
**Verifies:** Shareable URL by target; all 25 audit rows and all original unmet requirements have truthful status.

Root publishes a short recipient-facing URL/known-limits note separately from the internal audit, owners and private evidence links. Sol supplies coverage; Opus reviews at 17:00. No private machine ledger is sent externally. Confirm pushed/deployed identity; WB cleanup of completed branches can follow the share and must preserve active external work.

## Plan review evidence and disposition

Opus 5.5 completed a **plan-only** Read review of the original plan (input SHA256 `0f9d3d6963d2733c8dab4265b7f11ea0318261872f44a4de31a7572e52daeb52`), reporting 3 blockers / 9 majors / 6 minors. Root verified the actual first-party reviewer capability and completion; the reviewer had no execution tools and did not independently compute that input hash. It did not receive the private audit ledger/workspace packet. R2 plan-only closure reviewed supplied input SHA256 `341aa0376bc7b8e63fe4ff95068b6f5acd43c61e18ed084e41af1e50d84bf0ae`: **blockers=0, majors=2, minors=6, land=yes**, with no third round required after the bounded corrections below. The reviewer did not verify provider/source counts, #688 receipts, production failures or compute the supplied input hash. Neither review is CI, browser or deployment proof.

| Review | Disposition |
| --- | --- |
| B1 / M1 | Accepted: one P0 definition and mandatory working J1/J2/J5+A06 floor; no unsupported escape for broken implemented flows. |
| B2 | Accepted:10:00 pre-candidate inventory, required actual candidate floor rows,17:00 deployed delta/Opus audit review; historical/source versus candidate/live evidence separated. |
| B3 | Accepted with Root timing correction: actual today-tested F0/full whitelist, no known-broken production fallback; 12:00/17:00 restart boundaries replace suggested 18:00, which would overrun hard EOD under six-hour budgets. |
| M2–M5 | Accepted: tonight’s rehearsal, full 20:00 pins/09:00 releases, named repair/reviewer register, explicit live J5/A06 and fixture-only J6. |
| M6–M8 | Accepted: 22:00 fixture authorization, Root operator/owned environments, compatible rollback/no irreversible migrations, safe reachable deferred entries. Full entity branch now deferred. |
| M9 | Addressed by existing owning proof rather than a new gate: the inference was from PR #688’s name; 28 boundary/factory checks and unchanged NPM manifests already exist. Root verifies exact receipts/closure; shared UI remains SQLite-once. |
| m1–m6 | Accepted: post-share rule/UI-bible work; shared-UI N/A evidence; separate public/internal reports; bounded monitoring; explicit D3 scope freeze; owned save versus public read-only J2. |

Review artifact identity (private originals retained by Root; no machine ledger transmitted): `review-r1.md` SHA256 `c76d54ebd32adbbabb66ae65e21a73077d745ab0aaec1168c9b87095846b10a8`; `review-r2.md` SHA256 `e69929f0255ac8581b52efee2eb2a4f4ec296d664d028f09a2aec9ef55dacdcf`. Both were actual Opus 5.5 plan-only Read reviews, with model capability/completion verified by Root.

| R2 closure correction | Applied disposition |
| --- | --- |
| M1 | Exact-head floor UI, including rows 10/11/19, is a pre-deploy gate due 13:00 or within changed-candidate CI; missing means NO-GO. |
| M2 | Qualified-baseline regression blocks until repair/removal; pre-existing non-destructive non-floor break requires a public known-broken limit and owner. |
| m1–m3 | Missing owned J2 fixture means unmet floor; emergency audit/review overlaps acceptance but finishes before report; J7 allows explicit not-live-verified persistence status. |
| m4–m6 | F0 matches rehearsal and is green by 10:00; 20:00 named forward fixes can mark review pending until 22:00; row 14 A06 is mandatory. |
| Rollback clarification | Prior deployment is a containment target, never automatically a share-ready fallback. |

## Open Questions

- Exact combined release head, deployment artifact and live receipts are deliberately pending execution; the coordinator fills them at their gates.
- Whether assigned forward fixes meet 20:00 admission is an evidence outcome, not a deadline extension. CHApp is deferred whole until post-share. Cloud metadata editors retain their qualified composed receipts; their new recovery forward fix still needs successor evidence. Full entity editing and optional visual polish remain deferred; only separate safety/intent repair is admitted.
- No new human product choice currently blocks this share cut. Known deferred universal CRUD gaps remain requirements for subsequent delivery.

---
*This document follows the https://specscore.org/plan-specification*

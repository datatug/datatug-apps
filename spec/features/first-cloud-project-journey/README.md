---
format: https://specscore.org/feature-specification
status: Draft
---

# Feature: First DataTug Cloud project journey

> [SpecsCore.**Studio**](https://specscore.studio): | [Explore](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=explore) | [Edit](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=edit) | [Ask question](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=ask) | [Request change](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=request-change) |
**Status:** Draft

**Source Ideas:** —

**Depends on:** [`first-cloud-project-endpoints`](https://github.com/datatug/backend/tree/main/spec/features/first-cloud-project-endpoints) in `datatug/backend` (the endpoints this journey calls).

## Summary

A signed-in user creates a DataTug Cloud project in its own Space, adds a DemoDB.dev database, browses it, saves a first query, puts it on a dashboard, asks chat, learns about the CLI and invites a friend; the project Overview shows a collapsible "What you can do and where to start" video panel.

## Problem

The founder asked for a film on the project Overview page, "What you can do and where to start", and for the flow it shows to work for a signed-in user on a DataTug Cloud project. The founder's steps (2026-10-29, verbatim):

> "1. add database connection. 2. Browse DB 3. create 1st query (either from scratch or from schema browser) 4. create dashboard from query 5. Try chat", then "share project with a friend".

The film demos "adding OVDB connection to sample db from DemoDB.dev". The page "should also mention datatug CLI for working with databases like local Postgres, MS SQL Server, Oracle, etc." and links to a separate film on the web UI with the CLI server. The panel "should be hideable or collapsible".

### Decisions recorded

All dated 2026-10-29:

- **Project Space.** "I think we should create a dedicated project space by default. So it can be shared if user decides so later."
- **Space type.** The existing Sneat `group` type: "Existing "group" (Recommended)".
- **Sharing.** "Free can share. But joining requires paid plan." and "Either owner or friend should have Pro plan. If owner has Pro plan it has limit on shared projects and number of collaborators without plan. If user has Pro plan it can join any project and this does not consume quota."
- **Pro quota numbers.** This is a lead decision, taken under the standing "recommended options are pre-approved" practice (2026-10-29). Keep the existing limits: `protectedProjects` 5 and `protectedProjectUsers` 5, including the owner, with Pro joiners never counted.
- **Invites.** The founder did not answer this question. The lead took the recommended option under the standing pre-approval: a copyable link plus optional email, through Sneat invites. The inviter picks the role, and the default is Viewer.

### What `origin/main` does today

This is from reading datatug-apps `4ee8f386`, not from running it.

- **Create.** "DataTug Cloud" on `/new-project` calls `ProjectService.createNewProject('firestore', …)` (`project/new-project/new-project-form.component.ts:656`), which posts `datatug/projects/create_project?store=firestore` (`services/project/project.service.ts:303`). The backend decodes only `title`, so it writes a personal project with no Space. The redirect `dismissAndGo({ projectId, storeId: 'firestore' })` also drops the Space. The Space picker exists only in the GitHub branch of the form (`new-project-form.component.html:76-131`).
- **Shared refs.** The shared-project route (`routes/datatug-routing.module.ts:201-300`) allows only listed child paths. `browser-db` and `chat` are not on the list. They exist only under the ordinary project routes (`routes/datatug-routing-proj.ts:116-205`).
- **Overview tabs.** The Overview already defines a Databases tab (`project-page.component.ts:254-262`, body at `project-page.component.html:320`). The tab strip sits inside `@if (!project()?.ref?.spaceID …)` (html:112), so a Space project shows only one "Shared project" card (html:220-245).
- **Browse.** `ProjectBrowserDbComponent` (`pages/project-browser-db/project-browser-db.component.ts:92-120`) is a demo-continuation page. It needs a `demoContinuation` token and a live in-memory `LocalDemoDbService` session; otherwise it shows "Return to the demo". It has no foreign-key Related navigation. Browsing a project's own catalog connection is new work.
- **Add a database.** The "+ Add" modal treats every shared ref as read-only (`db/modals/add-db-serve/add-db-server.component.ts:48`).
- **Running a connection.** The browser runtimes run only pinned catalog entries. `queries/browser-sqlite-query.service.ts:43-52` requires `browserFixture{url,bytes}` and a 64-hex `fixtureSha256`. The pinned `connections/demo-db.json` entries carry these fields; a bare address does not.
- **Dashboards.** No "Add to dashboard" action exists.
- **New query.** It is an action, not a route. `QueriesUiService.openNewQuery()` (`queries/queries-ui.service.ts:24`) navigates to `query/:id`, which is already allowed for Space refs.
- **Sharing.** DataTug has no member, invite or role UI. `datatug-apps` depends only on `@sneat/extension-contactus-contract` (`package.json:75`).
- **After a Sneat join.** The Sneat join page `JoinSpacePageComponent` (`sneat-co/contactus` `…/join-space-page/join-space-page.component.ts:252-262`) calls `accept_personal_invite` itself, then navigates to `space/{type}/{id}`. DataTug redirects that address to the root (`apps/datatug-app/src/app/datatug-app-routes.ts:495`).
- **Sneat invite copy.** `sneat-invite-modal` hard-codes "please join our family @ Sneat.app - https://sneat.app/pwa/join/family…" (`invite-modal.component.ts:130`).
- **Overview film.** The page has no film slot. The home page's click-to-load player is `pages/home/video-thumb/video-thumb.component.ts`, and its film ids are hard-coded in `pages/home/intro-video.ts`.

## Journey

The end-to-end story, in the user's words. Each stage names its **observable good result**: what must now be true, not what the user did. A null action ("nothing else done") is part of the story wherever the next state must appear by itself.

1. **"I create a project in DataTug Cloud."**
   - **Action:** Home → New project. "DataTug Cloud" is the default, so the user types only a title (`My first project`) and presses Create. A signed-out user signs in at Create, and the draft survives.
   - **Good result:** the browser is on `/space/{spaceID}/store/firestore/project/{projectID}/overview`. The toast `Project "My first project" was successfully created.` (added by #626) shows. A new `group` Space called `My first project` exists, with the user as owner. With nothing else done, the Overview shows the video panel above the tabs and an empty Databases tab offering "Add database". There is no 400, no error card and no reload.
2. **"I add the Chinook sample from DemoDB.dev."**
   - **Action:** Databases → Add database, then pick Chinook from the two DemoDB.dev samples offered in v1 (Chinook, Northwind).
   - **Good result:** a `Chinook` entry appears in the Databases tab without a reload. With nothing else done, opening it lists Chinook's eleven tables (`Album`, `Artist`, `Customer`, …).
3. **"I browse tables and rows, then follow Related."**
   - **Action:** Chinook → `Customer`, then Related on a customer row → `Invoice`.
   - **Good result:** `Customer` rows fill a grid. Related lists the tables linked to `Customer` by a foreign key, including `Invoice`. Choosing `Invoice` shows that customer's invoices.
4. **"I create my first query and save it."**
   - **Action:** On `Customer`, press "Query this table" (or New query to start from scratch). The query page opens with `Customer` selected. Press Run, then Save, and name it `Customers`.
   - **Good result:** the saved query is on its own page. With nothing else done, the Queries tab lists `Customers`, and a fresh load still shows it.
5. **"I put the query on a dashboard."**
   - **Action:** On the saved query, choose Add to dashboard → New dashboard (`Sales`) or an existing one → Table or Chart → confirm.
   - **Good result:** the dashboard opens. With nothing else done, its widget shows the `Customers` rows. The Boards tab lists `Sales`, and a fresh load renders the same widget.
6. **"I ask chat about the data."**
   - **Action:** Overview → Chat, then ask "Show the first three customers".
   - **Good result:** the answer is a grid of three Chinook customers from the project's Chinook connection, using Managed AI with no key entered. Attaching or bookmarking the result keeps it in the project.
7. **"I see how to use my own local or private database."**
   - **Good result:** the video panel shows a CLI pointer, and the Add database form links to it. It reads "Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the DataTug CLI" and gives:
     - `brew install --cask datatug/tap/datatug`
     - `datatug scan … --dsn-env …`
     - `datatug serve --project ./p`

     It also links to the follow-up film once that exists. Showing it makes no network call.
8. **"I invite a friend, who sees what I made."**
   - **Action:** Overview → Share → Copy invite link (or email it), with role Viewer. The friend opens the link, signs in, and presses Join.
   - **Good result:**
     - Inviting works whatever the owner's plan.
     - If the friend has Pro, or the owner has Pro with quota left, the friend lands on this project's Overview with no further navigation. The friend sees `Chinook` in Databases, `Customers` in Queries and `Sales` in Boards, and `Sales` renders rows.
     - If neither holds, the friend sees an upgrade prompt at Join, nothing is written, and the invite stays pending. The owner's Share view shows the friend as pending and why.

## Behavior

### REQ: cloud-project-in-own-space

On `/new-project`, "DataTug Cloud" is the default store and the title is the only required field.

On submit, the form calls the backend `create_cloud_project` endpoint (see `first-cloud-project-endpoints`). That endpoint runs one idempotent command that creates:

- a new `group` Space named after the project, with the creator as owner and `datatug` in its `Modules`;
- the project, at `/spaces/{spaceID}/ext/datatug/projects/{projectID}`, as `private`;
- the project's `dev` environment.

The client mints the command id when the form opens, and every retry resends it, so retries never create a second Space.

On success, the client navigates to `/space/{spaceID}/store/firestore/project/{projectID}/overview` with the returned `spaceID` and shows #626's created-project toast.

The new call lives in a new method that does not touch the delete and archive calls being added to `project.service.ts` (see [REQ:coordination](#req-coordination)). The form no longer reaches the legacy `createNewProject('firestore')` call. Existing personal projects stay readable as they are.

Sign-in follows `signup-at-submit-principle`: the form fills without auth, Create asks for sign-in, and the draft is preserved.

### REQ: space-project-routes-and-overview

A Space project ref opens every page this journey uses. The shared-project route allow-list gains:

- `browser-db/:connectionId`
- `browser-db/:connectionId/table/:table`
- `chat`
- `share`

`query/:id` is already allowed, and New query navigates there.

The shared Overview replaces the single "Shared project" card with the existing tab strip, including its Databases tab. Each tab reads through the Space-scoped backend reads (`connection_catalog`, `all_queries`, `all_boards` for the project's `dev` environment). The Space name and the project's access move into the Overview header.

UI bible rules apply: no card inside a card, and every card header is an `ion-item-divider color="light"`, checked by `check:card-headers`.

### REQ: add-demodb-database

On a Space project, both the Databases tab and "+ Add" open an Add database sheet. The sheet offers two one-click picks for the DemoDB.dev samples, `chinook` and `northwind`: the two whose pinned entries carry a `browserFixture`, so they run in the browser. It does not show the SQL Server Host/Port form.

A pick calls the backend `save_connection` endpoint with `{demoDb: "<dataset>"}`. The server copies the matching pinned `<dataset>-sqlite` entry of `demo-db.json` into the project, including:

- `descriptor`
- `fixtureSha256`
- `browserFixture`
- `source`
- `query: "ovdb-read"`
- `environments: ["dev"]`

Every surface then runs it in the browser SQLite runtime ([REQ:browser-execution-target](#req-browser-execution-target)), with no agent and no server execution. The client never writes Firestore (`writes-go-through-sneat-go-endpoints`).

The other four samples (Pubs, Sakila, AdventureWorks, Employees) have no `browserFixture`. On a fresh project they have no runnable path: `ovdb-connection` needs a `runtimeBinding` that only `LocalDemoDbService` registers (`queries/query-dispatch.ts:187-194`), and `browser-sqlite` refuses entries without a fixture (:221-224). They are Later.

Below the picks sits the CLI pointer of [REQ:cli-pointer](#req-cli-pointer).

### REQ: browse-catalog-connection

This is new work. `ProjectBrowserDbComponent` gains a catalog-backed mode for Space refs. It shows the table list and the rows of a table from the project's own catalog entry, opened through the same OVDB reader the demo uses, keyed by the entry's pinned `fixtureSha256`. It needs no `demoContinuation` token and no in-memory demo session. "Query this table" keeps working in this mode. The demo-continuation mode stays as it is.

Related is also new. On a row, it lists the tables linked by a foreign key in the entry's `descriptor`, using the same join candidates as the chat's "Related tables" (`pages/signed-in/chat/chat-page.component.ts:717`). Choosing one opens that table filtered to the row's key value.

### REQ: browser-execution-target

**Path taken: TugQL compiled in the client.** TugQL is DataTug's differentiator, and the web app already has every piece needed to compile it, so the first query stays TugQL:

- `@dalgo/core` `parseTugQLYaml` turns a one-table TugQL draft into a DALgo `StructuredQuery`, using a schema of the entry's tables and fields, as `queries/query-dispatch.service.ts:410-421` does for a working copy. The catalog entry's `descriptor` is a URL (`https://demodb.dev/ovdb/db/<dataset>/ovdb-database.json`), not an inline `schemas.collections` object. So the schema, including each table's primary key, comes from the pinned, hash-verified fixture itself: one read of its `sqlite_schema` and `pragma_table_info` in the browser worker, cached per `fixtureSha256`. TugQL text is first converted with `tugqlToYaml`.
- `@dalgo/sqlite-sql` `compileSqlQuery`, already a dependency (`package.json:44`) and the compiler that `@dalgo/sqlite-wasm` uses, turns that `StructuredQuery` into parameterized SQLite SQL with bound filter values. It handles filters, orders, a limit and a projection, and refuses nested queries. The limit is `min(limit, 1000)`, written as a literal in the SQL, not a bound value. A plain one-table query selects every column except those declared `BLOB`, which browser results cannot carry.

The existing `compilePublicSqliteTugQL` (`queries/public-sqlite-tugql.ts:524`) is a bounded profile for the Chinook Invoice demo only, so it is not the path. The fallback, a SQL draft, is not needed.

**Rule.** For a Space project's catalog entry that carries `browserFixture`, every surface in this journey compiles TugQL in the client and runs the resulting SQL in the `browser-sqlite` runtime. SQL queries run there as they are. None of these surfaces sends `queries/run_query`. That route runs structured TugQL against operator-pinned origins under a paid admission (`datatug/backend` `facade4datatug/detective.go:306-317`), and it stays refused on `private` projects. Joined TugQL is refused on this path with a clear message. Related navigation is browse UI ([REQ:browse-catalog-connection](#req-browse-catalog-connection)), not a joined query.

**Changes, per place.**

- **Browser runtime.** `queries/browser-sqlite-query.service.ts` today refuses anything that is not SQL (:299-300). It gains a TugQL input that compiles as above and executes the SQL and its bound values against the pinned fixture.
- **Query page Run.** The hosted branch at `queries/query/page/query-page.component.ts:10763-10773` (`isHostedProject && selectedWorkingCopy() === 'project'` → `runHostedSavedQuery`, target `hosted-cloud`) is skipped when the query's connection carries `browserFixture`. That applies to saved queries and to drafts alike. Such a query runs in `browser-sqlite` instead.
- **Query page Preview SQL.** The existing tab (`query-page.component.html:180`) shows the compiled SQLite SQL for such a TugQL query.
- **Board widgets.** `board/ui/pages/board/board-page.component.ts:585-603` sets `executionTarget: {kind: 'hosted-cloud'}` for every firestore ref with a `spaceID`, and `board/ui/components/board-widget/board-widget.component.ts:1333-1344` dispatches with it. Change: a widget whose saved query targets a connection with `browserFixture` dispatches with the `browser-sqlite` target. The same per-widget override also drives the widget's hosted and native intent (`board-widget.component.ts:1143-1144, 1284-1287`), so such a widget never asks for hosted applied context. Other widgets keep `hosted-cloud`. Saving and loading boards stays on `HostedBoardWorkspaceComponent` and `save_board`.
- **Chat.** `chat/project-ai.service.ts:87-89` marks Space refs as server-owned (`serverOwned`), so the default runtime is `saved-query`. Change: for a Space ref whose selected connection is `storage: "sqlite"` with `browserFixture`, the default runtime is `browser-sqlite`, as an explicit `browser-sqlite` selection already is (:84, :88). Chat's TugQL is compiled and run the same way.

### REQ: first-query-save

In catalog-backed mode, "Query this table" builds the TugQL draft `from: {name: "Customer"}, limit: 100`. The draft is bound to the catalog entry's connection id, with no `runtimeSelectionId`. Today `queries/demo-table-draft.service.ts:30-41` resolves drafts only through a registered working copy, so this mode is new. New query opens the existing query page, and the user picks TugQL or SQL.

Run uses [REQ:browser-execution-target](#req-browser-execution-target). Save goes through the existing Space-project `queries/save_query` path with `storage=firestore` and `spaceID`, and keeps `queryType: TugQL`. The saved query appears in the Queries tab without a reload. Reopening it after a reload and pressing Run executes it in `browser-sqlite` again.

Saving needs a role with `CanSaveShared`: owner or contributor, not viewer. Without that right, Save is disabled and shows the reason.

### REQ: add-to-dashboard

A saved query's page gains an "Add to dashboard" action. It opens a sheet:

1. Choose a new dashboard (enter a title) or an existing one from `all_boards`.
2. Choose Table or Chart.
3. Confirm.

Confirming builds a canonical saved-query widget, using the same Board model and SQL and chart widgets as [`hosted-board-authoring`](../hosted-board-authoring/README.md). The client saves it through `POST boards/save_board` in the `dev` environment:

- A new board sends `ifNoneMatch: true`.
- An existing board sends `ifMatch` with the revision read when the sheet opened.
- A `409` re-reads the board and asks again; it never overwrites.

The app then opens the board, which renders the widget with no further action. The widget stores only the saved query id and its bindings, never inline SQL or rows.

### REQ: chat-on-cloud-project

`chat` opens for a Space ref, and its connection picker lists the project's own connections. Queries run in `browser-sqlite` ([REQ:browser-execution-target](#req-browser-execution-target)). A signed-in user gets Managed AI by default, with no key to enter.

Eligibility comes from `projects/ai_eligibility`, extended in the backend feature:

- The owner of a `private` project is metered on their own plan.
- A member who has their own Pro is metered on it.
- Any other member is metered on the owner's plan.

A refusal shows its reason. Attach, Dock and Bookmark keep working, with bookmarks scoped to the Space project ([`browser-chat-phase-4-bookmarks`](../browser-chat-phase-4-bookmarks/README.md)). The known-good prompt is "Show the first three customers".

### REQ: cli-pointer

One shared component renders the CLI pointer in the video panel and in the Add database sheet. It says that the CLI works with local and private databases: PostgreSQL, MySQL, SQL Server, Oracle and SQLite, scan plus read-only query (per the `datatug/datatug-cli` README).

It shows three commands, each with a copy button:

- `brew install --cask datatug/tap/datatug`
- `datatug scan … --dsn-env <VAR>`
- `datatug serve --project ./p`

`--project` is the path flag that `apps/datatugapp/commands/cmd_serve.go:27,394` registers. The CLI's own serve spec, which mentions `--dir`, has drifted from that code.

The pointer also links to the CLI docs. When the follow-up film is configured ([REQ:video-panel-config](#req-video-panel-config)), it adds "Next: use the web UI with the CLI server" with that film. The component makes no network request.

### REQ: share-with-a-friend

The Overview gets a Share action at the `share` route. Share and join follow the sequence below, written identically in `first-cloud-project-endpoints` REQ share-and-join.

**Canonical share sequence.** This block is identical in `first-cloud-project-journey` and `first-cloud-project-endpoints`.

1. The owner (Free or Pro) calls `create_invite` with a role (default `viewer`). The server writes a Space contact with no user linked, a Sneat invite, and a pending `invites[<inviteID>]` record on the project. This consumes no quota and writes no role edge. The project stays `private`.
2. The friend opens `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>` on the DataTug app, which shows `join_info`, and signs in at Join.
3. The page calls `join_eligibility`, which changes no project or invite state but counts a PIN attempt.
4. The friend presses Join, which calls `join_project`. The server checks the plan before any write and again when it finalizes the join: it allows the join if the joiner has their own Pro (no owner quota consumed), or if the owner has Pro with quota left (owner quota consumed). Otherwise it returns `402 plan_required`. A refusal before the claim writes nothing and the invite stays pending; a refusal after the claim spends the invite (backend #130), the server undoes the Space membership and releases the reservation, and the owner re-invites.
5. If allowed, the server claims the invite (the user becomes a Space member), writes the role edge, removes the pending record, sets `protected` on the first join, and returns the project ref.
6. The app navigates to `/space/{spaceID}/store/firestore/project/{projectID}/overview`.

**Invite.** Any owner may invite, Free or Pro.

1. The owner picks a role: Viewer (the default) or Contributor.
2. The client calls `POST /v0/datatug/projects/create_invite`.
3. The backend reuses the Sneat flows in-process: contactus `create_member` writes a Space contact with no user linked, and invitus creates a link invite (or an email invite). It then records the pending invite and its role on the project.
4. Nothing grants access, consumes quota or changes the project's `private` access.
5. The response is the DataTug join link `https://<app host>/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`. The client shows it with Copy.

**Join.** The friend opens the link.

1. DataTug's own join page (`apps/datatug-app`) shows the Space and the inviter from `POST /v0/space/join_info`. That route is `sneat-core-modules` `spaceus/api4spaceus/routes.go:20`, with facade `invitus/facade4invitus/join_info.go`. The page reads it anonymously through `InviteService.getSpaceJoinInfo` from `@sneat/extension-contactus`. `join_info` carries no project, and a non-member cannot read the project summary.
2. The friend signs in at Join. The sign-in round trip returns to the join URL with `id` and `project`; the pin is not written back to the address. The page keeps the project and pin in `localStorage`, keyed by invite id, across the redirect and for the new tab an email sign-in link opens. A record is cleared on join, is not read more than a day after its first save, and is removed at the next app start after that.
3. The page calls `POST /v0/datatug/projects/join_eligibility` with `{storage, spaceID, project, inviteID, pin}` in the body; the pin never goes into a URL, a query string or a log. This is `join_eligibility`, which changes no project or invite state but counts a PIN attempt. Given a valid pin, it also returns the project `title`, which the page shows ("Join the DataTug project "<title>""). It returns the upgrade prompt early when needed.
4. Join calls `POST /v0/datatug/projects/join_project`.
5. The server checks the plan before any write:
   - **Joiner has their own Pro:** allowed, and consumes no quota.
   - **Owner has Pro with quota left:** allowed, and consumes owner quota.
   - **Otherwise:** `402 plan_required` with the plan's `upgradeUrl`. Before the claim, nothing is written and the invite stays pending. After the claim (backend #130), the invite is spent, the Space membership is undone and the reservation released: nothing is left but the spent invite, and the owner re-invites. If the undo itself fails, the call returns a server error (not `plan_required`); the invite stays pending and the joiner may still be a Space member, with no project access, until a retry repeats the undo. A retry never completes the join.
6. When allowed, the server claims the invite through the invitus facade, writes the project role edge from the pending record, and turns the project `protected` on the first join.

7. It returns the project ref. The page navigates to `/space/{spaceID}/store/firestore/project/{projectID}/overview`.

The DataTug join page does not use `JoinSpacePageComponent`. That component calls `accept_personal_invite` directly and then navigates away.

**Invites are product-gated** (founder, 2026-10-29: "Gate the invites"). DataTug's join page is the only way in. `create_cloud_project` gates the project's dedicated Space (`inviteGate: "datatug.project_join"`), so every invite into it, whichever Sneat route mints it, is refused by Sneat's generic accept and decline (`403 invite_gated`, nothing written). Only `join_project` claims it, after its plan check. The DataTug app never calls `accept_personal_invite` for a DataTug invite. If the link is opened in another Sneat app's join page, that page shows the refusal until it maps `invite_gated` to a hint to open the link in DataTug (a Sneat app follow-up). Backend REQ share-and-join and sneat-core-modules feature `invite-product-gate` hold the server rules.

**Owner view.** The Share view lists members and pending invites from `GET /v0/datatug/projects/project_access`. A pending invite shows why it is waiting. The copy comes from one mapping of the backend `wouldJoin` value: `needs_pro` reads "Needs Pro: yours or your friend's", `owner_quota_full` reads "Your Pro quota is full", and `allowed` reads "Not accepted yet". The reason is computed when read; nothing records it.

**Files changed.**

- `apps/datatug-app/src/app/datatug-app-routes.ts`: register `join/:spaceType` before `notFoundRoute` (`**`, :506). Its order relative to the `space/:spaceType/:spaceId` redirect does not matter, because they share no first segment.
- A new DataTug join page component under `apps/datatug-app/src/app/`.
- The Share page and sheet in `libs/datatug/main`.

`@sneat/extension-contactus` is imported only in `apps/datatug-app`, the composition root, and `libs/datatug/main` imports only contracts (`sneat-extension-contract-only-imports`).

**Invite copy.** Invite text and links say DataTug, never Sneat-family copy. The default text is "<owner> invited you to the DataTug project "<title>"", followed by the link.

- The **link** channel needs no Sneat change, because DataTug builds the text and the link.
- The **email** channel needs a `sneat-co/sneat-core-modules` `invitus` change. Today `send_invite.go:136-138` builds `sneat.app/pwa` links with Sneat copy, so invitus must accept a product host and template. Email ships when that lands; the link path does not wait for it.

### REQ: space-project-listing

This feature's builders build this. All client project lists ("My projects", the store page, the project selector) come from the user's `users/{uid}/ext/datatug` project briefs (`services/base/datatug-user-service.ts`). Only the backend writes them. `create_shared_project` writes no brief, so without this a new Space project, or a project a friend just joined, appears in no list.

- `create_cloud_project` writes the owner's brief, and `join_project` writes the joiner's. Each brief carries `spaceID`, `projectID`, the title, the role and an `archived` flag, and is keyed so that two Spaces' project ids cannot collide (backend REQ space-project-listing).
- The lists show Space projects next to personal ones, and open them at `/space/{spaceID}/store/firestore/project/{projectID}/overview`. Archived Space projects sit under an "Archived" group, matching #628's personal one.

### REQ: video-panel

The Overview of a Space project shows a "What you can do and where to start" panel. It sits above the tab strip, below the overview notices. It has three states:

- **Expanded:** the film poster and the stage list.
- **Collapsed:** a one-line bar with the title and an expand control.
- **Hidden:** the panel is absent. The project menu's "Show getting started" brings it back Expanded.

The film reuses `VideoThumbComponent`:

- Nothing is requested from YouTube before the click.
- The poster is local, with explicit `width` and `height`.
- A click opens a `youtube-nocookie.com` player, and closing it removes the player.
- The film matches the viewer's language (EN or RU), via `introVideoForLanguage(currentUiLanguage())`.

Next to the film is a list of stages 2–8, each linking to where it starts: Add database, the first database's tables, New query, Boards, Chat, the CLI pointer and Share. The panel is one card with an `ion-item-divider color="light"` header and no card inside it.

GitHub and agent-served projects do not show the panel, because its stage links do not apply to them.

### REQ: video-panel-state

The panel state is stored on the device in `localStorage`, under one key for every project. Every read and write is wrapped in try/catch. When storage is unavailable, the panel renders Expanded. A state change applies at once.

### REQ: video-panel-config

The Overview film and the follow-up CLI film are app configuration: an injection token provided from the app's environment, with one `IntroVideo` (id, poster, size, duration, labels) per language. They are not constants in a component.

- When the Overview film is not configured, the panel is off: no bar, no menu item, no request.
- When the follow-up film is not configured, its link is absent.
- The home intro film keeps its current values.

### REQ: coordination

**#626.** Implementation builds on `datatug/datatug-apps#626` (wb task `firestore-project-overview-400`, head `08ff41c`) and starts after #626 has landed on `main`.

What #626 does:

- adds `isPersonalCloudProjectRef` (firestore, no `spaceID`, no `projectApi`);
- skips the boards, entities, environments and environments/state reads that return 400 for personal cloud projects;
- adds `dismissAndGo(ref, createdTitle?)` and the created-project toast.

What #626 does not do: touch `project-page.component.*`, `project.service.ts` or routing, or change the store kind. This feature's projects carry a `spaceID`, so #626's personal-cloud short-circuit never applies to them. This feature passes the `spaceID` through `dismissAndGo`.

**Delete and archive.** Implementation also rebases on the parallel delete/archive work (task `cloud-project-delete-archive`). That work is `datatug/backend#127`, which adds `delete_project` and `archive_project`, plus a datatug-apps follow-up with a project ⋯ menu in the toolbar and an "Archived" group in project lists. The follow-up touches:

- `project-page.component.*` (toolbar only)
- `my-datatug-projects.component.*`
- `datatug-store-page.component.*`
- `menu-project-selector.component.ts`
- `models/interfaces.ts` (`IProjectBrief.archived`)
- `project.service.ts` (two API calls)

This feature stays away from the Overview toolbar and those two calls. Delete and archive of Space-backed projects are specified in [REQ:space-project-delete-archive](#req-space-project-delete-archive). That session builds them; this feature's builders do not.

### REQ: space-project-delete-archive

**Delete is postponed; archive ships** (founder, 2026-10-29: "Let's postpone delete. Archive only"). The Space-project ⋯ menu offers Archive/Unarchive only (commit `cb9c2d1e`; reverting it restores Delete), and datatug-cloud binds an archive-only lifecycle service (branch `fcp-cloud-wiring`, landing with this feature), so a Space `delete_project` answers `503`. Personal cloud projects keep Delete-when-empty (#628). AC space-project-delete is deferred.

**Owner.** The "DataTug project creation error handling" session (task `cloud-project-delete-archive`) builds this as its follow-up after `datatug/datatug-apps#628` (founder, 2026-10-29: "Yes, hand it over"). This feature's builders implement only three parts of it:

- `create_cloud_project` writes `dedicatedSpace: true` on the project record (backend REQ dedicated-space-mark);
- the `archived` flag on briefs ([REQ:space-project-listing](#req-space-project-listing));
- `join_project`'s refusal of invites to deleted or archived projects.

#628 and `datatug/backend#127` cover only personal `ext/datatug/projects/{id}`. Space-backed cloud projects get the same project ⋯ menu. The full server rules are in backend REQ space-project-delete-archive. The parts a user sees:

- **Client.** Reuse `CloudProjectActionsComponent` from #628. It gates on `isPersonalCloud(ref)` and calls two `ProjectService` methods. Add a branch on `ref.spaceID` that calls the Space-project endpoints. The actions show for the project role `owner` only, and they work even when the owner's paid plan has ended.
- **Archive.** Archive hides the project from every member's lists, reversibly, by setting the `archived` flag on their briefs. The Space, its members, the role edges and pending invites stay. Restore brings it back. Archive releases no quota.
- **Delete (postponed, not shipping).** Delete needs a confirmation that names the project. It removes the project and all its DataTug data, removes every member's access and brief, and releases the project's quota. Retained history does not block it.
- **Invites.** Pending invites of a deleted or archived project are refused by `join_project`. Revoking them in invitus needs a new public revoke facade in `sneat-co/sneat-core-modules`.
- **The Space on delete (postponed).** The Space is deleted only when two things are both true:
  - the project record carries `dedicatedSpace: true`, which Delete reads before it removes the record. Spaces themselves carry no dedicated marker, since `GroupKind` is only general, friends, event or housemates;
  - the Space holds nothing but this project's own data and its own contactus and invitus records (its members and invites).

  A missing mark means never delete the Space. Deleting a Space needs a new `delete_space` facade in `sneat-co/sneat-core-modules`, because `remove_space_member` refuses to remove the last user. Until that facade exists, the emptied Space stays in place, hidden from DataTug lists.
- **Billing.** Plan records live in account Spaces (`spaces/{accountId}/ext/datatug/plan/current`). A dedicated `group` Space is never an account, so deleting one cancels nothing.
- Restoring after delete is out of scope.

## Acceptance Criteria

### AC: create-lands-on-space-overview

Given a signed-in user with no projects, when the user picks DataTug Cloud, types `My first project` and presses Create, then:

- one `create_cloud_project` request carries the title and a command id;
- the browser lands on `/space/{spaceID}/store/firestore/project/{projectID}/overview` with the returned ids;
- the toast reads `Project "My first project" was successfully created.`;
- the user's `spaces` map contains a new `group` Space, `My first project`;
- with no further action, the Overview shows the video panel (when a film is configured) and an empty Databases tab, and no error card.

Replaying the same command after a lost response lands on the same Space and project.

### AC: create-signs-in-at-submit

Given a signed-out visitor on `/new-project`, when they type a title and press Create, then sign-in is requested and the title survives. After sign-in, creation completes as in [AC:create-lands-on-space-overview](#ac-create-lands-on-space-overview) without retyping.

### AC: add-demodb-sample

Given the new Space project, when the user picks Chinook, then `save_connection` is called with `{demoDb: "chinook"}`, and `Chinook` appears in Databases without a reload. With no further action, opening it lists 11 tables. The entry returned by `connection_catalog` carries `fixtureSha256` and `browserFixture`. The sheet offers exactly Chinook and Northwind.

### AC: browse-and-related

Given the Chinook connection on a Space project, with no `demoContinuation` token, when the user opens `Customer`, then rows render. When the user chooses Related → `Invoice` on a customer row, then only that customer's `Invoice` rows render.

### AC: query-save-lists

Given `Customer` rows on a Space project, when the user presses Query this table, then the query page holds a TugQL draft `from: {name: "Customer"}, limit: 100`. When the user opens Preview SQL, then it shows the compiled SQLite `SELECT` from `"Customer"` with the literal limit `LIMIT 100` (`min(limit, 1000)`). When the user presses Run and Save as `Customers`, then:

- Run returns rows from the Chinook entry in `browser-sqlite`;
- `queries/save_query` is called with `storage=firestore`, the `spaceID` and `queryType: TugQL`;
- Queries lists `Customers` with no reload.

After a cold reload, reopening `Customers` and pressing Run returns rows again in `browser-sqlite`. No `queries/run_query` request is sent at any point. New query, with TugQL or SQL, leads to the same result through `query/:id`.

### AC: add-to-dashboard

Given the saved `Customers` query, when the user picks Add to dashboard → New dashboard `Sales` → Table, then `save_board` is called in `dev` with `ifNoneMatch: true` and a widget bound to the TugQL query id only. The board opens and shows rows with no further action. The rows come from the client-compiled SQL in `browser-sqlite`, the widget does not ask for hosted applied context, and no `queries/run_query` request is sent.

Adding a Chart to the existing `Sales` sends `ifMatch` with the revision that was read. A `409` re-reads the board and does not overwrite it.

### AC: chat-managed-ai

Given the project with Chinook and a test double for the Managed AI gateway response (as in `apps/datatug-app/e2e/chat-canonical-demo.spec.ts`), when a signed-in owner asks "Show the first three customers", then:

- the request goes to the Managed AI path with the Space project scope;
- the answer's query runs in `browser-sqlite`, and no `queries/run_query` request is sent;
- a chat question run against the saved TugQL `Customers` query also returns rows in `browser-sqlite`;
- the grid shows three rows from the Chinook connection, with no key entered;
- a bookmark of the result survives a reload.

An ineligible plan shows the eligibility reason.

### AC: cli-pointer-visible

Given the Overview panel (Expanded) or the Add database sheet, then the CLI pointer shows the three commands, including `datatug serve --project ./p`, with copy buttons and a docs link. Rendering it makes no network request. The follow-up film link appears only when that film is configured.

### AC: projects-listed

Given the owner just created `My first project`, then with no further action My projects lists it, and it opens at its `/space/…/overview` address. Given a friend just joined it, then the friend's My projects lists it too. Given the owner archives it (follow-up), then both lists show it under "Archived".

### AC: invite-any-plan

Given a Free owner, when they press Share → Copy invite link with role Viewer, then:

- `create_invite` returns a `/join/group?id=…&project=…#pin=…` link whose text says DataTug;
- the project stays `private`;
- no quota is consumed;
- the Share view lists the invite as pending, with the reason "Needs Pro: yours or your friend's".

### AC: join-pro-friend-lands-on-project

Given an owner (Free or Pro) with Chinook, `Customers` and `Sales`, and a Pro friend holding the link, when the friend opens it, signs in and presses Join, then:

- `join_project` succeeds and consumes no owner quota;
- the friend lands on that project's Overview with no further navigation;
- the friend sees `Chinook`, `Customers` and `Sales`, and `Sales` renders rows;
- the friend cannot save a query (Viewer);
- the owner's Share view lists the friend as a Viewer member.

### AC: join-sign-in-keeps-invite

Given a signed-out friend who opens `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`, when they press Join and complete sign-in, then they return to the join page with `id` and `project` in the address and the `pin` restored from this device, never from the address. The page shows the project title from `join_eligibility`, and Join completes without the link being opened again.

### AC: join-attempts-exceeded

Given a friend whom `join_eligibility` or `join_project` answers with `429 invite_attempts_exceeded`, when the join page shows the refusal, then it says "This invite link has failed too many times on your account. Try again tomorrow, or ask the person who invited you for a new link.", offers no Join and no retry, and keeps the invite on the device. A 429 without that code is a generic failure the friend can retry.

### AC: join-under-owner-quota

Given a Pro owner with quota left and a Free friend, when the friend joins, then the join succeeds and owner quota is consumed once. Given the owner's quota is full, the same Join shows the upgrade prompt.

### AC: join-refused-grants-nothing

Given a Free owner and a Free friend, when the friend opens the invite, then `join_eligibility` returns `plan_required`, nothing is written, the invite stays pending, and the page shows "Joining needs a Pro plan… Nothing has changed, and your invite stays valid after you upgrade." with no Join button.

Given a friend whom `join_eligibility` admitted, when `join_project` refuses with `plan_required` (for example, the owner's Pro lapsed before it finalized the join), then no Space member, role edge, quota or access change is left. Before the claim the invite stays pending; after the claim it is spent (backend #130) and the owner re-invites. For either `plan_required` case the page cannot tell which, so it shows "Joining needs a Pro plan… You have not joined. Upgrade, then ask for a new invite link if this one no longer works." If the undo itself fails, the call returns a server error (not `plan_required`); the invite stays pending and the joiner may still be a Space member, with no project access, until a retry repeats the undo. A retry never completes the join. The page then shows its generic join error.

Verified by:
- `apps/datatug-app/src/app/join/datatug-join-page.component.spec.ts` (both copies);
- the Free owner + Free friend variant of `apps/datatug-app/e2e/first-cloud-project-journey.spec.ts` (the `join_eligibility` refusal, nothing written);
- datatug/backend `facade4datatug/cloud_project_join_races_test.go`: `TestCloudProjectRefusedFinalizeLeavesNoSpaceMember` (subtest "owner Pro lapsed"), `TestCloudProjectEarlierClaimIsUndoneOnRefusal`, `TestCloudProjectUndoneJoinIsRetryable` and `TestCloudProjectUndoWindowsAdmitNoMember`.

### AC: join-only-through-datatug

Given a DataTug invite link, when the friend joins on DataTug's join page, then the app checks with `POST join_eligibility` (pin in the body, never in a URL) and joins with `join_project`; it never calls Sneat's `accept_personal_invite`. Given the same invite claimed through Sneat's generic `accept_personal_invite`, then the claim is refused with `403 invite_gated`, the friend does not become a Space member, and the invite stays pending for `join_project`.

Verifies: app `libs/datatug/main/src/lib/sharing/project-sharing.service.spec.ts` (POST with the pin in the body, no pin in any URL) and `apps/datatug-app/src/app/join/datatug-join-page.component.spec.ts` (its `InviteService` stub offers only `getSpaceJoinInfo`, so an accept call would throw); the generic refusal is verified on the server by backend AC invite-gated-generic-accept-refused.

### AC: video-panel-privacy-and-states

Given a configured Overview film, when the Overview loads, then no request goes to any YouTube host until the poster is clicked, and the click opens `youtube-nocookie.com`. The poster `img` has `width` and `height`. With an `ru` UI language, the RU film plays.

### AC: video-panel-collapse-hide

Given the panel, when the user collapses it, then a one-line bar remains. After a reload it is still collapsed (device storage). When the user hides it, the panel is absent, and the project menu's "Show getting started" restores it Expanded. With no film configured, there is no panel, no bar and no menu item. With storage blocked, the panel renders Expanded without errors.

### AC: personal-projects-unchanged

Given an existing personal cloud project (firestore, no `spaceID`), when it opens, then #626's behavior holds: no 400 reads, empty lists and read-only reasons. This feature's Space routes, panel and endpoints are not used for it.

### AC: space-project-archive-restore

This AC is owned by `cloud-project-delete-archive`. Given a Space project with a member, when the owner archives it, then it moves to "Archived" in both users' lists, the member still has access by link, and quota is unchanged. A pending invite to it is refused by `join_project`. When the owner restores it, it returns to both lists.

### AC: space-project-delete

Deferred: delete is postponed (see REQ space-project-delete-archive). This AC is owned by `cloud-project-delete-archive`.

Given a project created by `create_cloud_project`, with one member and one pending invite, when the owner confirms Delete, then:

- the project and its DataTug data are gone;
- the member's access and brief are removed, so their reads are denied;
- `join_project` refuses the pending invite;
- the owner's shared-project slot and collaborator slots are released.

Until the `sneat-core-modules` `delete_space` facade exists, the emptied Space stays and no DataTug list shows it. Once the facade exists, the Space is deleted, because it held only this project's data and its own members and invites. Given a project without `dedicatedSpace: true`, or a Space holding other data, the Space stays. Given an owner whose Pro has ended, Delete still works. A non-owner sees no Delete action.

### AC: whole-journey-e2e

Given the Firebase emulator, an Overview film configured through the environment token, the DemoDB.dev fixtures served by the e2e harness and a test double for the Managed AI gateway, a Playwright test in `apps/datatug-app/e2e/` walks stages 1–8 in one owner page and one friend page. There is no reload and no `page.goto` between steps, except the friend's single opening of the invite URL and its sign-in round trip. It asserts each stage's good result as written in the Journey, including the null-action ones: tables listed with nothing else done, the widget rendering with nothing else done, and the friend landing on the project.

It also asserts the mechanism:

- the `create_cloud_project`, `save_connection`, `save_query` (with `queryType: TugQL`), `save_board`, `create_invite` and `join_project` requests;
- the project appearing in My projects after stage 1 and in the friend's list after stage 8;
- no `queries/run_query` request during stages 4–6, so a silent fallback to server execution fails the test;
- no browser write to Firestore, by asserting that the emulator's write and commit endpoints received no request from the page (Playwright request log).

It runs in three variants:

- **Free owner + Pro friend:** the join succeeds and no owner quota is used.
- **Free owner + Free friend:** stage 8 ends at the upgrade prompt with the invite still pending, and stages 1–7 pass unchanged.
- **Pro owner + Free friend:** the join succeeds on the owner's quota ([AC:join-under-owner-quota](#ac-join-under-owner-quota)).

## Out of Scope

- The follow-up film on the web UI with the CLI server. This feature only links to it.
- Bring-your-own-key chat.
- GitHub-store and agent-served projects.
- Recording and publishing the film.
- Moving existing personal cloud projects into Spaces.
- Space-project delete: postponed (founder, 2026-10-29). Its rules stay specified there for when it returns.

## Later

These are cut to keep the film's path lean. Each is a separate follow-up.

- Syncing the video-panel state to the server per user, through a `ui_preferences` endpoint on `users/{uid}/ext/datatug`.
- Ticking stages in the panel as they are done.
- Creating the project in an existing Space instead of a new one.
- Pasting an arbitrary OVDB address. This would need an unpinned-manifest runtime mode with its own security requirement.
- `servers` and `database/:databaseId` routes for Space projects.
- Removing a connection (`remove_connection`).
- The Pubs, Sakila, AdventureWorks and Employees samples. They need a fixture-backed `browserFixture` or a runtime binding for OVDB execution.
- Email invites, until `invitus` accepts a DataTug host and template.

## Open Questions

- **Lapsed Pro keeps direct read.** A friend who joined on their own Pro keeps Space-level direct read of the project after that Pro ends; DataTug's API refuses them. Accepted for v1 (founder, 2026-10-29, "Gate the invites", option A: Firestore rules unchanged).
- **Sneat app join page.** A DataTug link opened in another Sneat app's join page shows a bare refusal. Recommendation: Sneat's `JoinSpacePage` maps `invite_gated` to "open this invite in DataTug" (a Sneat app follow-up). The invitee also cannot decline a gated invite there.
- **Owner-configured SSO.** If a Pro owner turns on paid SSO for a project's Space, SSO users join without `join_project` and skip the owner-quota charge. Out of scope for v1; see backend Open Questions.

---
*This document follows the https://specscore.org/feature-specification*

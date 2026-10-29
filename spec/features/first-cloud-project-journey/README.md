---
format: https://specscore.md/feature-specification
status: Draft
---

# Feature: First DataTug Cloud project journey

> [SpecScore.**Studio**](https://specscore.studio): | [Explore](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=explore) | [Edit](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=edit) | [Ask question](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=ask) | [Request change](https://specscore.studio/app/github.com/datatug/datatug-apps/spec/features/first-cloud-project-journey?op=request-change) |
**Status:** Draft

**Source Ideas:** —

**Depends on:** [`first-cloud-project-endpoints`](https://github.com/datatug/backend/tree/main/spec/features/first-cloud-project-endpoints) in `datatug/backend` (the endpoints this journey calls).

## Summary

A signed-in user creates a DataTug Cloud project in its own Space, adds a DemoDB.dev database, browses it, saves a first query, puts it on a dashboard, asks chat, learns about the CLI and invites a friend; the project Overview shows a collapsible "What you can do and where to start" video panel.

## Problem

The founder asked for a film for the project Overview page, "What you can do and where to start", and for the flow it demonstrates to work for a signed-in user on a DataTug Cloud project. The founder's steps, verbatim (2026-10-29): "1. add database connection. 2. Browse DB 3. create 1st query (either from scratch or from schema browser) 4. create dashboard from query 5. Try chat", then "share project with a friend". The film demos "adding OVDB connection to sample db from DemoDB.dev"; the page "should also mention datatug CLI for working with databases like local Postgres, MS SQL Server, Oracle, etc." and link to a separate film on the web UI with the CLI server. The video panel "should be hideable or collapsible". On project placement the founder ruled: "I think we should create a dedicated project space by default. So it can be shared if user decides so later."

A reading of `origin/main` (`4ee8f386`, not a run) shows the journey breaks at almost every step for a cloud project:

- **Create.** "DataTug Cloud" on `/new-project` calls `ProjectService.createNewProject('firestore', …)` (`project/new-project/new-project-form.component.ts:656`). It posts `datatug/projects/create_project?store=firestore` (`services/project/project.service.ts:303`). The backend decodes only `title` (`datatug/backend` `api4datatug/http_project_create.go:21-24`) and writes a personal project at `ext/datatug/projects/{id}` with no Space. The form sends `spaceID` and `billingIntent`, but the backend drops both, and the redirect `dismissAndGo({ projectId, storeId: 'firestore' })` drops the Space too. The Space picker exists only in the GitHub branch of the form (`new-project-form.component.html:76-131`). The web app never calls `create_shared_project`.
- **Shared refs.** `isSharedProjectRef` requires a `spaceID` (`core/project-context.ts`). The shared-project route (`routes/datatug-routing.module.ts:201-300`) whitelists its child paths, and `browser-db`, `database`, `chat`, `servers` and `demo-db-sandbox` are not on the list. Those pages exist only under the ordinary project routes (`routes/datatug-routing-proj.ts:111-205`, `servers` in `routes/datatug-routing-proj-env.ts:21`). The Overview already defines a Databases tab (`project-page.component.ts:254-262`, body at `project-page.component.html:320`), but the tab strip sits inside `@if (!project()?.ref?.spaceID …)` (html:112). So a Space project shows only one "Shared project" card with Queries, Space and Access (`project-page.component.html:220-245`).
- **Add a database.** The "+ Add" modal (`db/modals/add-db-serve/*`) treats every shared ref as read-only (`readonlyConnection()`, `add-db-server.component.ts:48`). Its form offers only MS SQL Server Host/Port. For non-GitHub stores it posts `<api>/datatug/dbserver-add` (`services/unsorted/db-server.service.ts:97`), which `datatug/backend` does not register. On the backend, `connection_catalog` for a Space project returns the same pinned demo catalog (`datatug/connections/demo-db.json`) for every project (`api4datatug/http_shared_project_queries.go:221-233`). There is no write for project database entries.
- **Dashboard.** No "Add to dashboard" action exists anywhere in `libs/` or `apps/`. Boards save through `POST boards/save_board` ([`hosted-board-authoring`](../hosted-board-authoring/README.md)).
- **Share.** DataTug has no member, invite or role UI. Project access is per contact: `readSharedProjectQueryAccess` (`datatug/backend` `facade4datatug/shared_project_query.go:350-420`) admits a caller only through a project role (`viewer`, `contributor` or `owner`, `models4datatug/project_roles.go`) on that caller's Space contact in the Linkage graph. No endpoint assigns that role. The Sneat invite flows that this feature reuses live in `sneat-co/sneat-core-modules` `invitus` and in `sneat-co/contactus`. `datatug-apps` depends only on `@sneat/extension-contactus-contract` (`package.json:75`).
- **Plan.** Every Free plan grants zero protected (invite-only) projects. `datatug/backend` `facade4datatug/plan_read.go:388` enforces this, and the [plans contract](https://github.com/datatug/backend/tree/main/spec/features/plans-and-ai-metering) says so. `create_shared_project` checks live Pro quota before it creates anything (`facade4datatug/shared_project_activation.go:99-115`). A Free user therefore cannot create a Space project today.
- **Overview.** The page has no getting-started state and no video slot. The home page already has a click-to-load film player (`pages/home/video-thumb/video-thumb.component.ts`). It builds the film from `pages/home/intro-video.ts`, which hard-codes the film ids.

## Journey

This is the end-to-end story in the user's words. Each stage names its **observable good result**, meaning what must now be true, not what the user did. A null action ("nothing else done") is part of the story wherever the next state must appear by itself.

1. **"I create a project in DataTug Cloud."** Home → New project. "DataTug Cloud" is the default store, and the user types only a title (`My first project`) and presses Create. If not signed in yet, the user signs in at Create and the draft survives. **Good result:** the browser is on `/space/{spaceID}/store/firestore/project/{projectID}/overview`, and the "Project My first project was successfully created." toast, added by #626, shows. A new Space called `My first project` exists with the user as its owner, and the user's Space list includes it. With nothing else done, the Overview shows the video panel above the tabs and a Databases tab with an "Add database" action. No 400, no error card, no reload.
2. **"I add the Chinook sample from DemoDB.dev."** Databases → Add database. The form offers the six DemoDB.dev samples as one-click picks (Chinook, Northwind, Pubs, Sakila, AdventureWorks, Employees) and a field for pasting an OVDB address. The user picks Chinook, or pastes `https://demodb.dev/chinook/ovdb-database.json`, then presses Add. **Good result:** a `Chinook` entry appears in the Databases tab without a reload. With nothing else done, opening it lists Chinook's tables (`Album`, `Artist`, `Customer`, … eleven in all).
3. **"I browse tables and rows, then follow Related."** Chinook → `Customer`. **Good result:** rows of `Customer` fill a grid. Related shows `Invoice` (and other foreign-key neighbours). Choosing it opens `Invoice` rows filtered to the selected customer.
4. **"I create my first query and save it."** On `Customer`, the user picks "Query this table", or uses New query to start from scratch. The query page opens with `Customer` selected. The user presses Run, sees rows, then presses Save and names it `Customers`. **Good result:** the saved query is on its own page, and with nothing else done the Overview's Queries tab lists `Customers`. A fresh load of the project still shows it.
5. **"I put the query on a dashboard."** On the saved query, the user picks Add to dashboard, chooses New dashboard (`Sales`) or an existing one, chooses Table or Chart, and confirms. **Good result:** the dashboard opens, and with nothing else done its widget shows the `Customers` rows. The Boards tab lists `Sales`, and a fresh load renders the same widget.
6. **"I ask chat about the data."** Overview → Chat. The user asks "Show the first three customers". **Good result:** the answer shows a grid of exactly three Chinook customers from the project's Chinook connection, under Managed AI with no key entered. Attaching or bookmarking the result keeps it in the project. Chat and query runs read the browser OVDB runtime directly, with no agent.
7. **"I see how to use my own local or private database."** **Good result:** the video panel shows, and the Add database form links to, a CLI pointer: "Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the DataTug CLI". It gives the install command `brew install --cask datatug/tap/datatug`, `datatug scan … --dsn-env …` and `datatug serve --dir ./p`, plus a link to the follow-up film on the web UI with the CLI server, once that film exists. Showing it makes no network call.
8. **"I invite a friend, who sees what I made."** Overview → Share. The user invites a friend (see Open Questions for channel and role). The friend opens the invite, signs in when they accept, and lands on the same project's Overview. **Good result:** the friend sees `Chinook` in Databases, `Customers` in Queries and `Sales` in Boards, and `Sales` renders rows. The owner's Share view lists the friend as a member, with the friend's role.

## Behavior

### REQ: cloud-project-in-own-space

"DataTug Cloud" is the default store on `/new-project`, and the only required field is the title. On submit, the form calls the backend `create_cloud_project` endpoint (see `first-cloud-project-endpoints`). That endpoint creates, in one idempotent command, a new dedicated Space named after the project, with the creator as owner and DataTug enabled on it, plus the project at `/spaces/{spaceID}/ext/datatug/projects/{projectID}`. The Space type is not a client choice: the backend registers it (see Open Questions). "Put it in an existing Space" is an optional disclosure that lists the user's shareable Spaces from the user record's `spaces` map, and the user's personal Space is never offered. The client mints the command id when the form opens, and every retry resends it, so retries never create a second Space.

On success, the client navigates to `/space/{spaceID}/store/firestore/project/{projectID}/overview` with the returned `spaceID`. It never drops it. It shows the "Project … was successfully created." toast that #626 adds (not yet on `main` when this spec was written). The legacy `createNewProject('firestore')` call to `create_project?store=firestore` is no longer reachable from the form. Existing personal projects stay readable as they are. Sign-in follows `signup-at-submit-principle`: the form fills without auth, Create asks for sign-in, and the draft is preserved.

### REQ: space-project-routes-and-overview

A Space project ref opens every page this journey uses. The shared-project route whitelist gains `browser-db/:connectionId[/table/:table]`, `database/:databaseId[/table/:table]`, `chat`, `servers`, `queries/new` and `share`. Each page reads the project through its Space-aware services. `demo-db-sandbox` stays off the list, because the demo sandbox is not a project page. The shared Overview replaces the single "Shared project" card with the existing tab strip, including its existing Databases tab. Each tab reads through the Space-scoped backend reads (`connection_catalog`, `all_queries`, `all_boards`). The Space name and access level move into the Overview header. Under the Sneat UI bible, no card sits inside a card and every card header is an `ion-item-divider color="light"`, checked by `check:card-headers`.

### REQ: add-ovdb-database

On a Space project, the Databases tab and "+ Add" open an Add database form for OVDB sources, not the SQL Server Host/Port form. The form offers:

- six one-click picks for the DemoDB.dev samples. Each pick fills the connection id, the title and the browser manifest address `https://demodb.dev/<name>/ovdb-database.json`.
- a field for an OVDB address. It accepts a browser manifest URL or an OVDB API URL (`https://demodb.dev/ovdb/v1/databases/<name>`), as listed in `apps/datatug-app/e2e/fixtures/demodb/corpus.json`.

Add calls the backend `save_connection` endpoint. The client never writes Firestore (`writes-go-through-sneat-go-endpoints`). The address must be `https` and carry no credentials, and the client fetches the manifest before saving to show its title and table count. Remove calls `remove_connection` after a confirmation. The browser OVDB runtimes already used by the demo project (`queries/browser-sqlite-query.service.ts`, `ovdb-ordinary-execution.ts`) execute the new connection, so no agent is involved. Below the form sits the CLI pointer of [REQ:cli-pointer](#req-cli-pointer).

### REQ: browse-and-related

From a Databases entry, `browser-db/:connectionId` lists the tables and `browser-db/:connectionId/table/:table` shows rows, with "Query this table" (`pages/project-browser-db/*`). Both routes work for Space refs. Related shows foreign-key neighbours, and choosing one opens the neighbour table filtered by the selected row's key. These are the same join candidates as the query workspace's Related tab and the chat's "Related tables".

### REQ: first-query-save

"Query this table" and New query open the existing query page for the Space ref. Run executes through the browser OVDB runtime. Save goes through the existing Space-project `queries/save_query` path, with `storage=firestore` and `spaceID`. The saved query appears in the Queries tab without a reload. Saving needs a `CanSaveShared` role, which owners and contributors have and viewers lack. When the caller lacks the right, Save is disabled and shows the reason.

### REQ: add-to-dashboard

A saved query's page has an "Add to dashboard" action. It opens a sheet with three choices: new dashboard (title) or an existing dashboard from `all_boards`, then Table or Chart. Confirming builds a canonical saved-query widget, the same Board model and SQL/chart widgets as [`hosted-board-authoring`](../hosted-board-authoring/README.md), and saves it through `POST boards/save_board`. A new board sends `ifNoneMatch: true`. An existing board sends `ifMatch` with the revision read when the sheet opened. A `409` re-reads the board and asks again, and never overwrites. The app then navigates to the board, which renders the widget with no further action. The widget stores only the saved query id and its parameter bindings, never inline SQL or rows.

### REQ: chat-on-cloud-project

`chat` opens for a Space ref, and its connection picker lists the project's own connections. Managed AI is the default for a signed-in user, and the user does not enter a key. Eligibility comes from `projects/ai_eligibility`. Today that endpoint refuses any project that is not `protected` (`datatug/backend` `facade4datatug/shared_project_ai_eligibility.go:108`), so the backend feature extends it: the owner of a `private` Space project is metered on their own personal plan. A refusal shows its reason. Attach, Dock and Bookmark keep working, with bookmarks scoped to the Space project ([`browser-chat-phase-4-bookmarks`](../browser-chat-phase-4-bookmarks/README.md)). The known-good prompt is "Show the first three customers". `apps/datatug-app/e2e/chat-canonical-demo.spec.ts:21` uses it on a GitHub demo project with a mocked model, so it is a prompt shape, not proof of Managed AI.

### REQ: cli-pointer

One shared component renders the CLI pointer in the video panel and in the Add database form. It says the CLI works with local and private databases (PostgreSQL, MySQL, SQL Server, Oracle and SQLite, scan plus read-only query, per the `datatug/datatug-cli` README). It shows the commands `brew install --cask datatug/tap/datatug`, `datatug scan … --dsn-env <VAR>` and `datatug serve --dir ./p` (`--project` takes a registered project id, `datatug-cli` `spec/features/cli/serve/README.md`), each with a copy button, and links to the CLI docs. When the follow-up film id is configured ([REQ:video-panel-config](#req-video-panel-config)), it adds "Next: use the web UI with the CLI server" with that film. It makes no network request.

### REQ: share-with-a-friend

The Overview has a Share action, and `share` is its route. It reuses the Sneat Space member and invite UI and services rather than building new ones (`reuse-existing-sneat-code`). The packages are `@sneat/extension-contactus` (`InviteService`, `MemberService`) and `@sneat/extension-contactus-ui` (`sneat-members-list`, `sneat-invite-modal`, `sneat-join-space-page`), from `sneat-co/contactus` `frontend/libs/extensions/contactus`. `datatug-apps` adds them as dependencies. Inviting runs in three steps:

1. Create the friend as a Space member contact (`POST /v0/contactus/create_member`).
2. Create the invite (`POST /v0/invites/create_invite_for_member`, or `GET /v0/invites/invite_link_for_member` for a link).
3. Assign the friend's project role through the backend `assign_project_role` endpoint.

The DataTug app registers the Sneat join route `join/:spaceType`, which `sneat-co/sneat-apps` `apps/sneat-app/src/app/sneat-app-routing.module.ts:91-95` uses. After the friend accepts (`accept_personal_invite`, sign-in at accept), the app navigates to the project the invite names, so the friend never searches for it. The friend's Home lists Space projects from every Space the friend belongs to. This spec found no Home listing of Space projects on `origin/main` (a grep of `pages/home/` and `services/` found no Space-project reads), so the plan must add one or prove an existing one. When the owner's plan does not allow another invite-only project or member, Share shows the upgrade path at submit and never fails silently (see Open Questions).

### REQ: video-panel

The Overview of every project shows a "What you can do and where to start" panel above the tab strip, below the overview notices. It has three states:

- **Expanded:** shows the film poster and the stage list.
- **Collapsed:** a one-line bar with the title and an expand control.
- **Hidden:** the panel is absent. The project menu has a "Show getting started" item that restores it as Expanded.

The film reuses `VideoThumbComponent`, so nothing is requested from YouTube before the click. It shows a local poster with explicit `width` and `height`, and on click it opens a `youtube-nocookie.com` player and removes the player when closed. The film comes in the viewer's language (EN or RU), chosen by `introVideoForLanguage(currentUiLanguage())`. Beside the film, the panel lists the journey's stages 2–8, each as a link to the place where it starts (Add database, the first database's tables, New query, Boards, Chat, the CLI pointer, Share). A stage is ticked from project state only: stage 2 once the catalog has an entry, stage 3 once that connection has been opened, stage 4 once a query is saved, stage 5 once a board exists, stage 6 once a chat answer or bookmark exists, stage 7 when the CLI pointer has been expanded, and stage 8 once a role other than the owner is assigned. The panel uses one card with an `ion-item-divider color="light"` header, with no card inside it.

### REQ: video-panel-state

The panel state is remembered per user, across projects and devices. For a signed-in user, the client reads and writes it through the backend `ui_preferences` endpoint, stored in that user's `users/{uid}/ext/datatug` record. `ThemeService` notes that this record is written by the backend only. When the user is signed out, or the endpoint fails, the client falls back to device storage (`localStorage`, wrapped in try/catch). A failure never blocks the Overview, and the panel then renders Expanded. A change applies at once, without waiting for the server reply.

### REQ: video-panel-config

The film ids, posters and durations for the Overview film and the follow-up CLI film are app configuration: an injection token provided from the app's environment, with one `IntroVideo` per language. They are not constants in a component. When the Overview film is not configured, the panel is off: no bar, no menu item, no request. When the follow-up film is not configured, its link is absent. The home intro film keeps its current values.

### REQ: builds-on-overview-fix

Implementation builds on `datatug/datatug-apps#626` (wb task `firestore-project-overview-400`, head `08ff41c`, still open when this spec was written) and starts only after it has landed on `main`. #626 adds `isPersonalCloudProjectRef` (firestore, no `spaceID`, no `projectApi`). It also:

- skips the asset reads that return 400 for personal cloud projects (boards, entities, environments, environments/state), so those show empty lists and a read-only reason;
- adds `dismissAndGo(ref, createdTitle?)` and the created-project toast to `new-project-form.component.ts`;
- touches `project-assets-read.service.ts`, `project-environment-state.service.ts`, `source-entries.component.ts`, `error-state.component.ts` and `friendly-error.ts`.

It does not touch `project-page.component.*`, `project.service.ts` or routing, and it does not change the store kind. Projects this feature creates carry a `spaceID`, so #626's personal-cloud short-circuit never applies to them. It keeps protecting existing personal projects. This feature passes the `spaceID` through `dismissAndGo`. It does not reintroduce reads that #626 suppresses for personal refs.

## Acceptance Criteria

### AC: create-lands-on-space-overview

Given a signed-in user with no projects, when the user picks DataTug Cloud, types `My first project` and presses Create, then:

- one `create_cloud_project` request carries the title and a command id;
- the browser lands on `/space/{spaceID}/store/firestore/project/{projectID}/overview` with the returned ids;
- the toast names the project;
- the user's Space list contains a new Space `My first project` with the user as owner;
- with no further action, the Overview shows the video panel and a Databases tab, and no error card.

Retrying the same submission after a lost response lands on the same Space and project.

### AC: create-signs-in-at-submit

Given a signed-out visitor on `/new-project`, when the visitor types a title and presses Create, then sign-in is requested and the title survives. After sign-in, Create completes as in [AC:create-lands-on-space-overview](#ac-create-lands-on-space-overview), without retyping.

### AC: existing-space-option

Given a signed-in user with a shareable Space, when the user opens the existing-Space disclosure, picks that Space and creates the project, then the project is created in that Space and no new Space is created. The personal Space is not offered.

### AC: add-demodb-sample

Given the new Space project, when the user picks Chinook in Add database, then `save_connection` is called with the Chinook manifest address, and `Chinook` appears in the Databases tab without a reload. With no further action, opening it lists 11 tables. The same holds when the user pastes `https://demodb.dev/chinook/ovdb-database.json`. A non-https address, or one with credentials, is refused before any request.

### AC: browse-and-related

Given the Chinook connection, when the user opens `Customer`, then rows render. When the user chooses Related → `Invoice` on a customer row, then `Invoice` rows for that customer render. Both work under the `/space/…` route.

### AC: query-save-lists

Given `Customer` rows, when the user presses Query this table, Run and Save as `Customers`, then `queries/save_query` is called with `storage=firestore` and the `spaceID`. The Queries tab lists `Customers` with no reload, and after a cold reload. Starting from New query instead leads to the same result.

### AC: add-to-dashboard

Given the saved `Customers` query, when the user picks Add to dashboard → New dashboard `Sales` → Table, then `save_board` is called with `ifNoneMatch: true` and a widget bound to the query id only. The board opens and shows rows with no further action. Adding a Chart widget to the existing `Sales` sends `ifMatch` with the read revision. A `409` re-reads the board and does not overwrite it.

### AC: chat-managed-ai

Given the project with Chinook, when a signed-in user opens Chat and asks "Show the first three customers", then the answer grid shows three rows from the project's Chinook connection, with no key entered. The e2e test mocks the Managed AI gateway response (as `chat-canonical-demo.spec.ts` does) and asserts that the request went to the Managed AI path with the Space project scope. Bookmarking the result keeps it after a reload. An ineligible plan shows the eligibility reason instead of a silent failure.

### AC: cli-pointer-visible

Given the Overview panel (Expanded) or the Add database form, then the CLI pointer shows the three commands with copy buttons and a docs link, and rendering it makes no network request. The follow-up film link appears only when that film is configured.

### AC: share-and-friend-sees-project

Given the owner's project with Chinook, `Customers` and `Sales`, when the owner shares with a friend, then three things are called in order: `create_member`, the invite, and `assign_project_role` with the chosen role. When the friend opens the invite, signs in and accepts, then the friend lands on that project's Overview and sees `Chinook`, `Customers` and `Sales`, and `Sales` renders rows. The owner's Share view lists the friend. When the plan forbids another member, Share shows the upgrade path and sends no invite.

### AC: video-panel-privacy-and-states

Given a configured Overview film, when the Overview loads, then no request goes to any YouTube host until the poster is clicked, and the click opens `youtube-nocookie.com`. The poster `img` has `width` and `height`. With an `ru` UI language, the RU film is used. Collapse leaves a one-line bar, Hide removes the panel, and "Show getting started" in the project menu restores it. Given a signed-in user who collapsed the panel, a fresh load on another device shows it collapsed, read through `ui_preferences`. Signed out, the state persists in device storage. With no film configured, there is no panel, no bar and no menu item.

### AC: video-panel-stage-ticks

Given the new project, when the user adds Chinook, saves a query, adds a dashboard and invites a friend, then the matching stage in the panel becomes ticked after each step without a reload.

### AC: personal-projects-unchanged

Given an existing personal cloud project (firestore, no `spaceID`), when it opens, then #626's behavior holds: no 400 reads, empty lists and the read-only reasons. This feature's Space routes and endpoints are not used for it.

### AC: whole-journey-e2e

Given the Firebase emulator, a fresh signed-in owner and a second signed-in friend account, both on the Pro plan per the plan fixture, a Playwright test in `apps/datatug-app/e2e/` walks stages 1–8 without a page reload or `page.goto` between steps, with the DemoDB.dev manifest served from the e2e fixture. It asserts each stage's good result as written in the Journey, including the null-action ones: the tables listed with nothing else done, the widget rendering with nothing else done, and the friend landing on the project. It asserts the mechanism too: the `create_cloud_project`, `save_connection`, `save_query`, `save_board` and `assign_project_role` requests, and that no client Firestore write occurs, checked by asserting the emulator received no write from the browser's Firestore SDK (Playwright request log on the emulator's write and commit endpoints).

## Out of Scope

- The follow-up film on the web UI with the CLI server. This feature only links to it.
- Chat with your own key (BYOK).
- GitHub-store and agent-served projects. Their add-database and query-save paths stay unchanged.
- Recording and publishing the film itself.
- Moving existing personal cloud projects into Spaces.

## Open Questions

1. **Which Space type does a project's own Space get?** Recommended: **(a) an existing type, `group`**. `group` is member-managed with no staff/customer split, which fits a project space that starts with one owner and may later be shared with teammates. sneat-specs decision 0006 says products must not mint Space types, `group` already accepts invites (only `personal` Spaces refuse them, `sneat-core-modules` `invitus/facade4invitus/create_invite_to_contact.go:151`), and `datatug-apps` already creates `group` Spaces (`new-project-form.component.ts:247`). DataTug declares it once as a Space registration profile (`sneat-go-core` `extension/space_registration.go`), so the client never names the type. One cost: Business checkout buys into a `company` Space (`datatug/backend` `checkout4datatug/business_accounts.go:70`), so moving a `group` project to Business later is a separate step. **(b) a new `project` type.** It touches `sneat-go-core` `coretypes/space_type.go` (enum plus `IsValidSpaceType`), the TypeScript `SpaceType` in `@sneat/core-public`, the Space pickers and icons in `sneat-apps`, `sneat-libs` and `datatug-apps`, Firestore rules where they switch on type, the `paymentus` Space-kind checks, the `invitus` join route `/join/:spaceType`, and an amendment to decision 0006. All of those are `sneat-co` repositories owned by the founder. Rough cost: two to three agent days across about six repositories, plus review of the decision change. How each looks to a user: (a) "My first project", a group Space with one member: you. (b) "My first project", a project Space with one member: you.
2. **Free users and sharing.** Every Free plan grants zero invite-only projects (`plans-and-ai-metering`: "Free is `0`"). Recommended: a Free user's first project is created **private** (owner-only, free), and the Share step is where Pro is required, with the upgrade shown at submit. Example: a Free user does stages 1–7 at no cost, presses Share, sees "Sharing needs DataTug Pro (5 shared projects, 5 people each)", and upgrades or stops there. The alternative is to grant every Free user one invite-only project for two people, which changes the plans contract and the checkout copy.
3. **Invite channel and the friend's role.** Recommended: a copyable invite link first, with an optional email, both through the existing Sneat invite service. The inviter picks the role, and it defaults to **Viewer** (browse and run, no saving). Example: the owner presses Share → Copy link → sends it in a chat app, and the friend opens it, signs in and sees the project read-only. The alternative default is Contributor, so the friend can also save queries and dashboards.

---
*This document follows the https://specscore.md/feature-specification*

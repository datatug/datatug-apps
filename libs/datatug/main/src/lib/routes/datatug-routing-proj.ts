import { projectMeaningsRoutes } from '../meanings/meanings-routes';
import { projectPipelinesRoutes } from '../pipelines/pipelines-routes';
import { ChallengePageCoordinator } from '../challenges/challenge-page-coordinator';
import { walkthroughRoutes } from '../walkthroughs/walkthrough-routes';
import { RouterModule, Routes } from '@angular/router';
import { savedQueryIsMissing } from './project-query-exists.guard';
import { NgModule } from '@angular/core';
import { ENABLE_EMPTY_SHELL_PAGES } from '../core/feature-flags';
import { SessionWorkspaceService } from '../session-context/session-workspace.service';
import { admitSessionWorkspace } from '../session-context/session-route.guard';
import {
  routingParamBoard,
  routingParamDbCatalogId,
  routingParamDbModelId,
  routingParamDbServerId,
  routingParamDriver,
  routingParamEntityId,
  routingParamEnvironmentId,
  routingParamIncidentId,
  routingParamServerType,
  routingParamStoreId,
} from '../core/datatug-routing-params';

// The empty-shell pages (Widgets, Tags, Resources, DB models) — see
// `ENABLE_EMPTY_SHELL_PAGES`. Left out of `datatugProjectRoutes` entirely
// while the flag is off, so there is no route for a user (or a stale link)
// to land on. "Variables" used to be here too; it now has a real screen
// (`InvestigationContextPageComponent`, plan task 9 — REQ:context-basket)
// and moved to the always-present list below.
const emptyShellProjectRoutes: Routes = [
  {
    path: 'widgets',
    loadComponent: () =>
      import('../pages/signed-in/widgets/widgets-page.component').then(
        (m) => m.WidgetsPageComponent,
      ),
  },
  {
    path: 'dbmodel/:' + routingParamDbModelId,
    loadComponent: () =>
      import('../pages/signed-in/db-schema/db-model-page.component').then(
        (m) => m.DbModelPageComponent,
      ),
  },
  {
    path: 'dbmodel',
    pathMatch: 'full',
    redirectTo: 'dbmodels',
  },
  {
    path: 'dbmodels',
    loadComponent: () =>
      import('../pages/signed-in/db-schemas/db-models-page.component').then(
        (m) => m.DbModelsPageComponent,
      ),
  },
  {
    path: 'resources',
    loadComponent: () =>
      import('../pages/signed-in/resources/resources-page.component').then(
        (m) => m.ResourcesPageComponent,
      ),
  },
];

export const datatugProjectRoutes: Routes = [
  {
    path: 'items',
    loadComponent: () =>
      import('../project/lifecycle/archived-items-page.component').then(
        (m) => m.ArchivedItemsPageComponent,
      ),
  },
  {
    path: 'archived',
    loadComponent: () =>
      import('../project/lifecycle/archived-items-page.component').then(
        (m) => m.ArchivedItemsPageComponent,
      ),
  },
  {
    // Compatibility for the former project Teams page address.
    path: 'teams/access',
    loadComponent: () =>
      import('../teams/project-space-access-page.component').then(
        (m) => m.ProjectSpaceAccessPageComponent,
      ),
  },
  {
    path: 'teams',
    pathMatch: 'full',
    redirectTo: 'settings',
  },
  {
    path: 'settings/teams/access',
    loadComponent: () =>
      import('../teams/project-space-access-page.component').then(
        (m) => m.ProjectSpaceAccessPageComponent,
      ),
  },
  {
    path: 'menu/teams/access',
    loadComponent: () =>
      import('../teams/project-space-access-page.component').then(
        (m) => m.ProjectSpaceAccessPageComponent,
      ),
  },
  {
    path: 'menu',
    pathMatch: 'full',
    redirectTo: 'settings',
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('../project/project-settings-page.component').then(
        (m) => m.ProjectSettingsPageComponent,
      ),
  },
  {
    path: 'graph-source/:connectionId/table/:table',
    loadComponent: () =>
      import('../codegrapher/graph-source.component').then(
        (m) => m.GraphSourceComponent,
      ),
  },
  {
    path: 'graph-source/:connectionId',
    loadComponent: () =>
      import('../codegrapher/graph-source.component').then(
        (m) => m.GraphSourceComponent,
      ),
  },
  ...projectMeaningsRoutes,
  ...projectPipelinesRoutes,
  {
    path: 'data-models',
    loadComponent: () =>
      import('../pages/signed-in/logical-models/data-models-page.component').then(
        (m) => m.DataModelsPageComponent,
      ),
  },
  {
    path: 'data-models/:modelId/versions/:commit',
    loadComponent: () =>
      import('../pages/signed-in/logical-models/data-models-page.component').then(
        (m) => m.DataModelsPageComponent,
      ),
  },
  {
    path: 'quick-search',
    loadComponent: () =>
      import('../quick-search/quick-search-page.component').then(
        (m) => m.QuickSearchPageComponent,
      ),
  },
  {
    path: 'tags',
    data: { discovery: true },
    loadComponent: () =>
      import('../quick-search/quick-search-page.component').then(
        (m) => m.QuickSearchPageComponent,
      ),
  },
  {
    path: 'search-schema/:dbModelId',
    data: { schemaDetail: true },
    loadComponent: () =>
      import('../quick-search/quick-search-page.component').then(
        (m) => m.QuickSearchPageComponent,
      ),
  },
  ...['database/:databaseId/table/:table', 'database/:databaseId'].map(
    (path) => ({
      path,
      loadComponent: () =>
        import('../pages/project-database/project-database.component').then(
          (m) => m.ProjectDatabaseComponent,
        ),
    }),
  ),
  {
    path: 'browser-db/:connectionId/table/:table',
    loadComponent: () =>
      import('../pages/project-browser-db/project-browser-db.component').then(
        (m) => m.ProjectBrowserDbComponent,
      ),
  },
  {
    path: 'browser-db/:connectionId',
    loadComponent: () =>
      import('../pages/project-browser-db/project-browser-db.component').then(
        (m) => m.ProjectBrowserDbComponent,
      ),
  },
  {
    path: 'watch/new',
    loadComponent: () =>
      import('../watch/watch-page.component').then((m) => m.WatchPageComponent),
  },
  {
    path: 'watch/:watchId',
    loadComponent: () =>
      import('../watch/watch-page.component').then((m) => m.WatchPageComponent),
  },
  {
    path: 'watch',
    loadComponent: () =>
      import('../watch/watch-page.component').then((m) => m.WatchPageComponent),
  },
  {
    // REQ:drill-down (datatug/backstage spec/features/reconcile): N-way, policy-aware
    // comparison of one saved query across the instances of one database model.
    path: 'reconcile',
    loadComponent: () =>
      import('../reconcile/reconcile-page.component').then(
        (m) => m.ReconcilePageComponent,
      ),
  },
  {
    // The former empty "Diff" shell page; Reconcile is the real screen.
    path: 'diff',
    pathMatch: 'full',
    redirectTo: 'reconcile',
  },
  {
    path: 'checks/:checkId',
    loadComponent: () =>
      import('../detective/checks-page.component').then(
        (m) => m.ChecksPageComponent,
      ),
  },
  {
    path: 'checks',
    loadComponent: () =>
      import('../detective/checks-page.component').then(
        (m) => m.ChecksPageComponent,
      ),
  },
  {
    path: 'detective/scenarios/:scenarioId',
    loadComponent: () =>
      import('../detective/public-scenarios-page.component').then(
        (m) => m.PublicScenariosPageComponent,
      ),
  },
  {
    path: 'detective/scenario/:scenarioId',
    loadComponent: () =>
      import('../detective/scenario-detail-page.component').then(
        (m) => m.ScenarioDetailPageComponent,
      ),
  },
  {
    path: 'detective/:caseId',
    loadComponent: () =>
      import('../detective/cases-page.component').then(
        (m) => m.CasesPageComponent,
      ),
  },
  {
    path: 'detective',
    loadComponent: () =>
      import('../detective/cases-page.component').then(
        (m) => m.CasesPageComponent,
      ),
  },
  {
    path: 'public-data',
    loadComponent: () =>
      import('../queries/public-data/public-data-page.component').then(
        (m) => m.PublicDataPageComponent,
      ),
  },
  {
    path: 'demo-db-sandbox',
    loadComponent: () =>
      import('../pages/signed-in/demo-db-sandbox/demo-db-sandbox-page.component').then(
        (m) => m.DemoDbSandboxPageComponent,
      ),
  },
  {
    path: 'chat',
    loadComponent: () =>
      import('../pages/signed-in/chat/chat-page.component').then(
        (m) => m.ChatPageComponent,
      ),
  },
  {
    path: '',
    loadComponent: () =>
      import('../pages/signed-in/project/project-page.component').then(
        (m) => m.ProjectPageComponent,
      ),
  },
  {
    // The side menu's "Overview" item (project-menu-top.component.ts,
    // ProjectTopLevelPage 'overview') navigates here via
    // `DatatugNavService.goProjPage('overview', project)`, which always
    // appends a page segment — there is no "navigate to project root, no
    // segment" special case, and none of goProjPage's other 8 callers need
    // one either, so this route (not a nav-service special case) is the
    // uniform fix: every ProjectTopLevelPage.path now has a matching route
    // segment of the same name, same as boards/entities/environments/etc.
    // Without it, clicking Overview 404'd with NG04002 (founder report,
    // 2026-09-11) — there was no route at all for the 'overview' segment.
    // Points at the same ProjectPageComponent as '' (and 'project' below)
    // so Overview's content is identical to the project root either way.
    path: 'overview',
    loadComponent: () =>
      import('../pages/signed-in/project/project-page.component').then(
        (m) => m.ProjectPageComponent,
      ),
  },
  {
    path: 'sources/:sourceId',
    loadComponent: () =>
      import('../source-workspace/source-workspace-page.component').then(
        (m) => m.SourceWorkspacePageComponent,
      ),
  },
  {
    path: 'shipping',
    pathMatch: 'full',
    redirectTo: 'sources/shipping-working-copy',
  },
  {
    path: 'boards/new',
    data: { createBoard: true },
    loadComponent: () =>
      import('../board/ui/pages/board/board-page.component').then(
        (m) => m.BoardPageComponent,
      ),
  },
  {
    path: 'board/:' + routingParamBoard,
    loadComponent: () =>
      import('../board/ui/pages/board/board-page.component').then(
        (m) => m.BoardPageComponent,
      ),
  },
  {
    path: 'board',
    pathMatch: 'full',
    redirectTo: 'boards',
  },
  {
    path: 'boards',
    loadComponent: () =>
      import('../board/ui/pages/boards/boards-page.component').then(
        (m) => m.BoardsPageComponent,
      ),
  },
  {
    path: 'cards/new',
    data: { newCard: true },
    loadComponent: () =>
      import('../cards/card-page.component').then((m) => m.CardPageComponent),
  },
  {
    path: 'card/:cardId',
    loadComponent: () =>
      import('../cards/card-page.component').then((m) => m.CardPageComponent),
  },
  {
    path: 'card',
    pathMatch: 'full',
    redirectTo: 'cards',
  },
  {
    path: 'cards',
    loadComponent: () =>
      import('../cards/cards-page.component').then((m) => m.CardsPageComponent),
  },
  {
    // Meanings is the one entity screen (a project's entity files and its meaning definitions in one list).
    path: 'entities',
    pathMatch: 'full',
    redirectTo: 'meanings',
  },
  {
    path: 'new-entity',
    loadComponent: () =>
      import('../pages/signed-in/entity-edit/entity-edit-page.component').then(
        (m) => m.EntityEditPageComponent,
      ),
  },
  {
    path: 'environments',
    loadComponent: () =>
      import('../pages/signed-in/environments/environments-page.component').then(
        (m) => m.EnvironmentsPageComponent,
      ),
  },
  {
    path: 'env',
    // Exact match only: `env/:environmentId/...` (the agent-link table, records and record pages) is a route of its
    // own below. A prefix redirect would turn it into `environments/<id>/...`, which the project-wide `**` 404 now
    // answers, so the real route would never be tried.
    pathMatch: 'full',
    redirectTo: 'environments',
  },
  {
    path: 'project',
    loadComponent: () =>
      import('../pages/signed-in/project/project-page.component').then(
        (m) => m.ProjectPageComponent,
      ),
  },
  {
    path: 'entity/:' + routingParamEntityId,
    loadComponent: () =>
      import('../pages/signed-in/entity/entity-page.component').then(
        (m) => m.EntityPageComponent,
      ),
  },
  {
    path: 'entity',
    pathMatch: 'full',
    redirectTo: 'meanings',
  },
  {
    path: 'env/:' + routingParamEnvironmentId,
    loadChildren: () =>
      import('./datatug-routing-proj-env').then(
        (m) => m.DatatugProjEnvRoutingModule,
      ),
  },
  {
    // A saved query the project does not have (a cold load of a mistyped or deleted query address): a friendly
    // "query not found" instead of an empty editor. The guard is false whenever there is any doubt.
    path: 'query',
    canMatch: [savedQueryIsMissing],
    data: { what: 'query' },
    children: [
      {
        path: '**',
        data: { what: 'query' },
        loadComponent: () =>
          import('./project-not-found-page.component').then(
            (m) => m.ProjectNotFoundPageComponent,
          ),
      },
    ],
  },
  {
    // Guided challenge mode: the existing query page, with an explicit
    // training context and a page-scoped coordinator. The URL carries the
    // immutable challenge revision; `?commit=<40-hex>` pins the project bytes.
    // There is deliberately no business challenge id in shared components.
    path: 'challenge/:challengeId/v/:revision',
    data: { challenge: true },
    providers: [ChallengePageCoordinator],
    loadComponent: () =>
      import('../queries/query/page/query-page.component').then(
        (m) => m.QueryPageComponent,
      ),
  },
  {
    // S158 (NG04002 on the founder's own reported URL, production build
    // ed66c71) — a query id can be folder-qualified (`artists/artists_with_
    // albums`, datatug-cli#219) and `DatatugNavService.goQuery()` already
    // `encodeURIComponent()`s it into ONE path segment (`%2F`) before an
    // in-app `router.navigate([...])` call, which is safe: Angular's Router
    // takes that array of segments directly and never re-parses a URL
    // string, so `%2F` survives regardless of what the browser does. A cold
    // top-level navigation straight to that same URL string — pasting or
    // opening the founder's link, not an in-app click — is not safe the
    // same way: this app's own Cloudflare Workers Assets config
    // (`wrangler.jsonc`, `not_found_handling: "single-page-application"`,
    // unchanged since 2026-06-08 — confirmed via `wrangler dev` +
    // `curl -v`, long before this bug was ever reported) 307-redirects
    // such a request to a CANONICALIZED path that has already decoded
    // `%2F` back into a literal `/`, splitting the id into TWO real path
    // segments before Angular's router ever sees the URL — reproduced
    // locally with no Cloudflare/browser involvement at all by requesting
    // `query/artists/artists_with_albums` directly. A single `:queryId`
    // param (exactly one segment) can never match that shape, hence
    // NG04002 ("cannot match any routes"). This has always been true here —
    // confirmed unchanged all the way back past `a7eaf10` — so this is not
    // something any single commit introduced; it just took a
    // folder-qualified query id in a directly-loaded (not clicked-through)
    // URL to expose it.
    //
    // `QueryPageComponent` never reads this path segment's value anyway —
    // `trackQueryParams()` resolves the real id exclusively from the `?id=`
    // query-string param, where a literal `/` is unambiguous RFC 3986
    // query-component syntax and survives every hop (browser, CDN
    // redirect, HttpClient) intact. So the route only needs to MATCH,
    // regardless of how many real segments the id ends up split across — a
    // wildcard child of the literal 'query' segment does that (1..N
    // trailing segments), where `query/:queryId` only ever matched exactly
    // 1.
    path: 'query',
    children: [
      {
        path: '**',
        loadComponent: () =>
          import('../queries/query/page/query-page.component').then(
            (m) => m.QueryPageComponent,
          ),
      },
    ],
  },
  {
    path: 'queries',
    loadComponent: () =>
      import('../queries/queries/queries-page.component').then(
        (m) => m.QueriesPageComponent,
      ),
  },
  {
    // S160 (NG04002, 100% reproducible on every store/project — founder
    // report, 2026-09-10): this used to be a bare `loadComponent` leaf, so
    // there was no route at all for `ServersPageComponent.goDbServer()`'s
    // own child navigation (`servers/db/:dbDriver/:dbServerId` — see that
    // method and `ServersPageRoutingModule` below). That module already
    // declares both this page's own `''` route and the `db/...` detail
    // route, so it's reused here via `loadChildren` rather than duplicating
    // its routes inline. `ServersPageRoutingModule` was dead code before
    // this — nothing imported it anywhere except an e2e comment.
    path: 'servers',
    loadChildren: () =>
      import('../pages/signed-in/servers/servers-routing.module').then(
        (m) => m.ServersPageRoutingModule,
      ),
  },
  {
    // e.g. "db/sqlserver/localhost/AdventureWorks" for MS SQL Server
    path: `server/${routingParamServerType}/:${routingParamDriver}/:${routingParamDbServerId}/:${routingParamDbCatalogId}`,
    loadChildren: () =>
      import('./datatug-routing-proj-db-catalog').then(
        (m) => m.DatatugRoutingProjDbCatalog,
      ),
  },
  {
    // REQ:context-basket (plan task 9) — the former "Variables" empty-shell
    // page; now a real screen (InvestigationContextPageComponent), so it is
    // NOT gated behind ENABLE_EMPTY_SHELL_PAGES like its former siblings.
    path: 'variables',
    loadComponent: () =>
      import('../pages/signed-in/investigation-context/investigation-context-page.component').then(
        (m) => m.InvestigationContextPageComponent,
      ),
  },
  ...(ENABLE_EMPTY_SHELL_PAGES ? emptyShellProjectRoutes : []),
  // Ordinary /1 walkthrough: the declaration is read from this project by its
  // exact path; neither page opens a target or runs SQL/Check.
  ...walkthroughRoutes,
  {
    // Any other address inside a project: a friendly 404 with a way back to its Boards and Queries, instead of
    // NG04002 and the crash-report dialog. Last on purpose; every page above is tried first.
    path: '**',
    loadComponent: () =>
      import('./project-not-found-page.component').then(
        (m) => m.ProjectNotFoundPageComponent,
      ),
  },
];

// The session ID is a real Ionic stack ID. Legacy project/query addresses remain
// valid; adding this parent preserves folder-qualified ?id= and every query page.
export const sessionWorkspacePages: Routes = datatugProjectRoutes.filter(
  (route) =>
    [
      'chat',
      'overview',
      'quick-search',
      'tags',
      'search-schema/:dbModelId',
      'board/:board',
      'boards',
      'entity/:entityId',
      'meanings',
      'meanings/new-entity',
      'meanings/entity',
      'meanings/new-field',
      'meanings/field',
      'env/:environmentId',
      'query',
      'queries',
      'servers',
      'checks',
      'checks/:checkId',
      'detective',
      'detective/:caseId',
    ].includes(route.path ?? ''),
);
// Meanings is the one entity screen here too: the old `entities` address resolves inside a session.
sessionWorkspacePages.push({
  path: 'entities',
  pathMatch: 'full',
  redirectTo: 'meanings',
});
sessionWorkspacePages.push({
  path: 'invoice-overview',
  loadComponent: () =>
    import('../session-context/invoice-dashboard.component').then(
      (m) => m.InvoiceDashboardComponent,
    ),
});
sessionWorkspacePages.push({
  path: 'invoice-explorer',
  loadComponent: () =>
    import('../session-context/invoice-explorer.component').then(
      (m) => m.InvoiceExplorerComponent,
    ),
});
sessionWorkspacePages.push({
  path: 'composer',
  loadComponent: () =>
    import('../session-context/session-composer.component').then(
      (m) => m.SessionComposerComponent,
    ),
});
sessionWorkspacePages.push({
  path: 'variables',
  loadComponent: () =>
    import('../session-context/session-bag-page.component').then(
      (m) => m.SessionBagPageComponent,
    ),
});
datatugProjectRoutes.unshift(
  {
    path: 'work/new',
    data: { newWork: true },
    loadComponent: () =>
      import('../work/work-page.component').then((m) => m.WorkPageComponent),
  },
  {
    path: 'work/:workItemId',
    loadComponent: () =>
      import('../work/work-page.component').then((m) => m.WorkPageComponent),
  },
  {
    path: 'work',
    loadComponent: () =>
      import('../work/work-page.component').then((m) => m.WorkPageComponent),
  },
);
datatugProjectRoutes.unshift({
  path: 'sessions',
  providers: [SessionWorkspaceService],
  loadComponent: () =>
    import('../session-context/session-workspace-shell.component').then(
      (m) => m.SessionWorkspaceShellComponent,
    ),
  children: [
    {
      path: ':sessionId',
      canActivateChild: [admitSessionWorkspace],
      children: [
        { path: '', pathMatch: 'full', redirectTo: 'overview' },
        ...sessionWorkspacePages,
      ],
    },
  ],
});

// Public example routes must outrank the generic session ID and its admission guard.
datatugProjectRoutes.unshift(
  {
    path: 'sessions/examples/:exampleId',
    data: { section: 'sessions' },
    loadComponent: () =>
      import('../detective/public-demo-investigation-preview.component').then(
        (m) => m.PublicDemoInvestigationPreviewComponent,
      ),
  },
  {
    path: 'incidents/examples/:exampleId',
    data: { section: 'incidents' },
    loadComponent: () =>
      import('../detective/public-demo-investigation-preview.component').then(
        (m) => m.PublicDemoInvestigationPreviewComponent,
      ),
  },
  {
    path: 'incidents',
    data: { section: 'incidents' },
    children: [
      {
        path: 'new',
        loadComponent: () =>
          import('../pages/incidents/create/incident-create-page.component').then(
            (m) => m.IncidentCreatePageComponent,
          ),
      },
      {
        path:
          ':' + routingParamStoreId + '/:' + routingParamIncidentId + '/record',
        loadComponent: () =>
          import('../pages/incidents/record/incident-resolution-record-page.component').then(
            (m) => m.IncidentResolutionRecordPageComponent,
          ),
      },
      {
        path: ':' + routingParamStoreId + '/:' + routingParamIncidentId,
        loadComponent: () =>
          import('../pages/incidents/detail/incident-detail-page.component').then(
            (m) => m.IncidentDetailPageComponent,
          ),
      },
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('../pages/incidents/project-incidents-page.component').then(
            (m) => m.ProjectIncidentsPageComponent,
          ),
      },
    ],
  },
);

@NgModule({
  imports: [RouterModule.forChild(datatugProjectRoutes)],
  exports: [RouterModule],
})
export class DatatugProjectRoutingModule {}

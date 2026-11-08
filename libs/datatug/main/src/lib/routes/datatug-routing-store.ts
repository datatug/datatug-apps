import { RouterModule, Routes } from '@angular/router';
import { NgModule } from '@angular/core';
import { ENABLE_EMPTY_SHELL_PAGES } from '../core/feature-flags';
import {
  routingParamProjectId,
  routingParamResultId,
} from '../core/datatug-routing-params';

// Diff was one of the empty-shell pages — see `ENABLE_EMPTY_SHELL_PAGES`. Comparing databases is
// Reconcile, a project page (`project/:projectId/reconcile`); a store has no project to compare in, so
// the store-level address opens the store's project list.
const emptyShellStoreRoutes: Routes = [
  {
    path: 'diff',
    pathMatch: 'full',
    redirectTo: '',
  },
];

export const datatugStoreRoutes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('../pages/signed-in/store/datatug-store-page.component').then(
        (m) => m.DatatugStorePageComponent,
      ),
  },
  ...(ENABLE_EMPTY_SHELL_PAGES ? emptyShellStoreRoutes : []),
  {
    path: 'project/:' + routingParamProjectId,
    loadChildren: () =>
      import('./datatug-routing-proj').then(
        (m) => m.DatatugProjectRoutingModule,
      ),
  },
  {
    path: 'project',
    redirectTo: '',
  },
  // A query result stored by `datatug query run --result-id`, opened from the Claude Code card's link.
  {
    path: 'result/:' + routingParamResultId,
    loadComponent: () =>
      import('../agent-links/query-result/query-result.page').then(
        (m) => m.QueryResultPageComponent,
      ),
  },
  {
    path: 'environment',
    loadComponent: () =>
      import('../pages/signed-in/environment/environment-page.component').then(
        (m) => m.EnvironmentPageComponent,
      ),
  },
];

@NgModule({
  imports: [RouterModule.forChild(datatugStoreRoutes)],
  exports: [RouterModule],
})
export class DatatugStoreRoutingModule {}

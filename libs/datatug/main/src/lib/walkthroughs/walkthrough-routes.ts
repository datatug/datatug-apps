import type { Routes } from '@angular/router';

/**
 * The ordinary `/1` walkthrough addresses of one project: the walkthrough
 * index, then one chapter. Used by both the project route table and the
 * Space-owned project route table, so the two spellings never drift.
 */
export const walkthroughRoutes: Routes = [
  {
    path: 'walkthrough/:walkthroughId',
    loadComponent: () =>
      import('./walkthrough-page.component').then(
        (m) => m.WalkthroughPageComponent,
      ),
  },
  {
    path: 'walkthrough/:walkthroughId/:chapterId',
    loadComponent: () =>
      import('./walkthrough-page.component').then(
        (m) => m.WalkthroughPageComponent,
      ),
  },
];

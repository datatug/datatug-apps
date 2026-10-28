import type { Routes } from '@angular/router';

/**
 * The public story direct-entry address. It is a top-level route of the main
 * app module because the alias itself belongs to no open project: only the
 * canonical chapter address it resolves to opens the ordinary project page.
 */
export const walkthroughStoryEntryRoutes: Routes = [
  {
    path: 'stories/:storyId/v/:revision/cases/:chapter',
    loadComponent: () =>
      import('./walkthrough-story-entry.component').then(
        (m) => m.WalkthroughStoryEntryComponent,
      ),
  },
];

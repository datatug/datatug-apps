import type { CanDeactivateFn, Routes } from '@angular/router';

/** The designer is left only once its edits are kept, or the user chose to drop the ones the agent refused. */
export const leaveDesigner: CanDeactivateFn<{ canLeave(): Promise<boolean> }> = (
  page,
) => (page ? page.canLeave() : true);

/**
 * Routes of OpenFlange pipelines inside a project. Each page is its own lazy chunk: the list and the datasets
 * page do not pay for the canvas, and the designer does not pay for the results grid until a preview is opened.
 */
export const projectPipelinesRoutes: Routes = [
  {
    path: 'pipelines',
    loadComponent: () =>
      import('./pages/pipelines-page.component').then(
        (m) => m.PipelinesPageComponent,
      ),
  },
  {
    path: 'pipeline/:pipelineId',
    canDeactivate: [leaveDesigner],
    loadComponent: () =>
      import('./pages/pipeline-designer-page.component').then(
        (m) => m.PipelineDesignerPageComponent,
      ),
  },
  {
    path: 'pipeline',
    pathMatch: 'full',
    redirectTo: 'pipelines',
  },
  {
    path: 'pipeline-datasets',
    loadComponent: () =>
      import('./pages/pipeline-datasets-page.component').then(
        (m) => m.PipelineDatasetsPageComponent,
      ),
  },
];

import { Routes } from '@angular/router';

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

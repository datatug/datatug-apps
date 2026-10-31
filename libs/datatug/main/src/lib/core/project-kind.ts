import { isSharedProjectRef } from './project-context';
import type { IProjectContext } from '../nav/nav-models';

/**
 * What a project's summary says it is. A DataTug Cloud project (`create_cloud_project` made it in its own Space;
 * `dedicatedSpace` in its summary) is `cloud`; a summary that explicitly lacks `dedicatedSpace` is `detective`.
 * `pending` is a summary that has not arrived yet, `failed` one that will not come. Never guessed from the store id.
 */
export type ProjectKind = 'pending' | 'failed' | 'cloud' | 'detective';

export function projectKindOf(
  project: Pick<IProjectContext, 'summary' | 'summaryFailed'> | undefined,
): ProjectKind {
  if (project?.summary)
    return project.summary.dedicatedSpace === true ? 'cloud' : 'detective';
  return project?.summaryFailed ? 'failed' : 'pending';
}

/**
 * Whether the Detective, Shipping, Work, Watch and query-activity routes may be called for this project. datatug-cloud
 * refuses them for a DataTug Cloud project, so a Space project calls them only once its summary has arrived and
 * explicitly lacks `dedicatedSpace` (a Detective/Shipping project). A project outside a Space (a local agent, GitHub)
 * is not decided by a summary and is unchanged: these routes stay open.
 */
export function detectiveRoutesOpen(
  project:
    | Pick<IProjectContext, 'ref' | 'summary' | 'summaryFailed'>
    | undefined,
): boolean {
  const ref = project?.ref;
  if (!ref) return false;
  if (!isSharedProjectRef(ref)) return true;
  return projectKindOf(project) === 'detective';
}

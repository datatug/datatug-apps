import {
  IProjectSummary,
  readProjectCloneSource,
} from '../../models/definition/project';

/** A summary is presentation metadata only; ownership, credentials and grant projections never propagate. */
export function projectSummaryProjection(
  projectId: string,
  project: IProjectSummary | undefined,
): IProjectSummary | undefined {
  if (!project) return undefined;
  if (typeof project.title !== 'string')
    throw new Error('Invalid shared project metadata');
  const coordination = project.coordination;
  if (
    coordination &&
    (typeof coordination.endpoint !== 'string' ||
      typeof coordination.namespace !== 'string' ||
      !coordination.namespace.trim())
  )
    throw new Error('Invalid project coordinator metadata');
  const cloneSource = readProjectCloneSource(project.cloneSource);
  return {
    id: projectId,
    title: project.title,
    access: project.access,
    ...(cloneSource ? { cloneSource } : {}),
    ...(project.dedicatedSpace === true ? { dedicatedSpace: true } : {}),
    ...(coordination
      ? {
          coordination: {
            endpoint: coordination.endpoint,
            namespace: coordination.namespace,
          },
        }
      : {}),
  };
}

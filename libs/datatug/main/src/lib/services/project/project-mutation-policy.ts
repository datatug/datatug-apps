import { DEMO_PROJECT_REF, readGithubProjectId } from '@datatug/project-address';
import { IProjectRef } from '../../core/project-context';

/** The shared demo source stays read-only through aliases and transport qualifiers too. */
export function isReadOnlyDemoProject(ref: IProjectRef | undefined): boolean {
  if (!ref || !['github', 'github.com'].includes(ref.storeId)) return false;
  const project = readGithubProjectId(ref.projectId);
  const demo = readGithubProjectId(DEMO_PROJECT_REF.projectId);
  return project.ok && demo.ok && project.id.org.toLowerCase() === demo.id.org.toLowerCase() &&
    project.id.repo.toLowerCase() === demo.id.repo.toLowerCase() && project.id.folder === demo.id.folder;
}

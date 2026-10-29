import { formatGithubProjectApiKey, readGithubProjectId } from '@datatug/project-address';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { ProjectObjectRef } from '../project/lifecycle/project-lifecycle-contract';
import { ContextCapabilities, ContextSession, contextOpaqueId } from './session-context-contract';
import { validDetectiveOperationScope } from './session-detective-contract';

/** Matches Core sessioncontext.SessionLifecycleID: a physical namespace + record ID. */
export function sessionLifecycleObject(ref: IProjectRef, capabilities: ContextCapabilities | undefined, session: ContextSession): ProjectObjectRef | undefined {
  const scope = capabilities?.operationScope;
  if (!capabilities || !validDetectiveOperationScope(scope) || !/^[a-f0-9]{64}$/.test(scope.namespaceId) || !contextOpaqueId(session.id) ||
      session.databaseId !== capabilities.databaseId || session.projectId !== capabilities.projectId ||
      scope.databaseId !== session.databaseId || scope.projectId !== session.projectId || session.owner !== capabilities.actorId) return undefined;
  if (ref.spaceID !== undefined) {
    if (!isSharedProjectRef(ref) || scope.storage !== 'firestore' || scope.project !== ref.projectId || scope.spaceID !== ref.spaceID) return undefined;
  } else if (['github', 'github.com'].includes(ref.storeId)) {
    const address = readGithubProjectId(ref.projectId);
    if (!address.ok || scope.storage !== 'github.com' || scope.project !== formatGithubProjectApiKey(address.id) || scope.spaceID) return undefined;
  } else if (scope.storage !== 'local' || scope.project !== ref.projectId || scope.spaceID) return undefined;
  return {kind: 'session', id: `${scope.namespaceId}/${session.id}`};
}

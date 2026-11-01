import { firstValueFrom } from 'rxjs';
import { decodeAgentInfo } from '@sneat/datatug-semantic/worker-contract';
import { IProjectRef, isLocalProjectRef } from '../core/project-context';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { sameProjectObject, validLifecycleCatalog } from '../project/lifecycle/project-lifecycle-contract';
import { IncidentRef, IncidentRequestContext } from './models';

export class NativeIncidentContextChangedError extends Error {
  constructor() { super('The DataTug agent session changed. Reload this Incident before retrying.'); }
}

/** Discovery membership is not write permission: the shared dialog still reviews every action. */
export async function nativeIncidentLifecycleVerified(
  api: Pick<ProjectQueryApiService, 'agentInfo' | 'lifecycleCatalog'>,
  project: IProjectRef,
  context: IncidentRequestContext,
  item: { readonly ref: IncidentRef; readonly workItemId?: string },
  environment: string,
  current: () => boolean,
): Promise<boolean> {
  const selected = structuredClone(project), request = structuredClone(context);
  const parts = [item.ref.storeId, item.ref.incidentId];
  if (parts.some(part => typeof part !== 'string' || !part || part.trim() !== part ||
      /[/\\]/.test(part) || Array.from(part).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) ||
      parts.join('/').length > 512) return false;
  const object = {kind: 'incident', id: `${item.ref.storeId}/${item.ref.incidentId}`};
  // A Work association, a global page or a different Incident store needs its
  // own attestation. Neither source links nor capabilities establish ownership.
  if (!isLocalProjectRef(selected) || item.workItemId ||
      selected.storeId !== request.agentStoreId || selected.projectId !== request.scope.project ||
      environment !== request.scope.environment || item.ref.storeId !== request.scope.storeId ||
      !request.scope.securityContextId || !current()) return false;
  try {
    // Use fresh HTTP reads, not a cached/coalesced agent-info refresh. The
    // lifecycle catalog does not echo its serving principal/session identity.
    const before = decodeAgentInfo(await firstValueFrom(api.agentInfo(selected)));
    if (!current()) return false;
    if (before.securityContextId !== request.scope.securityContextId ||
        !before.principal.id || !before.projects.some(value => value.id === selected.projectId))
      throw new NativeIncidentContextChangedError();
    const permissionContext = {environment};
    const [active, archived] = await Promise.all([
      firstValueFrom(api.lifecycleCatalog(selected, false, permissionContext)),
      firstValueFrom(api.lifecycleCatalog(selected, true, permissionContext)),
    ]);
    if (!current()) return false;
    if (!validLifecycleCatalog(active, false) || !validLifecycleCatalog(archived, true) ||
        active.revision !== archived.revision || active.items.length + archived.items.length > 10000)
      throw new Error('Incident permissions could not be verified. Try again.');
    const seen = new Set<string>();
    let found = false;
    for (const candidate of [...active.items, ...archived.items]) {
      const key = JSON.stringify([candidate.ref?.kind, candidate.ref?.id]);
      if (seen.has(key)) throw new Error('Incident permissions could not be verified. Try again.');
      seen.add(key);
      if (sameProjectObject(candidate.ref, object)) found = true;
    }
    const after = decodeAgentInfo(await firstValueFrom(api.agentInfo(selected)));
    if (!current()) return false;
    if (after.securityContextId !== before.securityContextId ||
        JSON.stringify(after.principal) !== JSON.stringify(before.principal) ||
        !after.projects.some(value => value.id === selected.projectId))
      throw new NativeIncidentContextChangedError();
    return found;
  } catch (error) {
    if (!current()) return false;
    const status = (error as {status?: number} | null)?.status;
    if (status === 401 || status === 403) return false;
    throw error;
  }
}

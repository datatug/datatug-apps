import { Injector, computed, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { of } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { agentBaseUrl } from '../../services/repo/agent-url';

/** Capture at a successful read, then compare synchronously before any action. */
export function projectItemScope(ref: () => IProjectRef | undefined, selection: () => unknown) {
  const account = toSignal(inject(SneatAuthStateService, {optional: true})?.authState ?? of(undefined));
  const injector = inject(Injector);
  return computed(() => {
    const project = ref();
    const local = project && !['github', 'github.com', 'firestore'].includes(project.storeId);
    // Avoid starting the default local agent merely by visiting a GitHub page.
    const agent = local ? untracked(() => injector.get(AgentContextService, null)) : null;
    const security = local ? agent?.contextFor(agentBaseUrl(project.storeId)).securityContextId() : undefined;
    return JSON.stringify([project, selection(), account()?.status, account()?.user?.uid, security]);
  });
}

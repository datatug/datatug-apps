import { DestroyRef, inject, Injector, signal } from '@angular/core';
import { Router } from '@angular/router';
import { equalProjectRef, IProjectRef } from '../core/project-context';
import { projectItemScope } from '../project/lifecycle/project-item-scope';
import { ProjectLifecycleResult, ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { IncidentRef, IncidentRequestContext } from './models';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { NativeIncidentContextChangedError, nativeIncidentLifecycleVerified } from './native-incident-lifecycle';
import {
  incidentProjectRefFromUrl,
  incidentProjectRouteScope,
} from './incident-navigation';

export interface SavedIncident {
  readonly ref: IncidentRef;
  readonly title: string;
  readonly workItemId?: string;
}

/** The native IncidentRef is display identity only; no provider mapping is asserted. */
export function incidentManagementRef(item: SavedIncident): string | undefined {
  const parts = [item.ref?.storeId, item.ref?.incidentId];
  if (
    parts.some(
      (part) =>
        typeof part !== 'string' ||
        !part ||
        part.trim() !== part ||
        /[/\\\0\r\n]/.test(part),
    )
  )
    return undefined;
  const id = parts.join('/');
  return id.length <= 512 ? id : undefined;
}

/** A project URL alone cannot turn a separately selected Incident store into project authority. */
export function projectIncidentManagementRef(
  url: string,
  context: IncidentRequestContext | undefined,
): IProjectRef | undefined {
  const scope = incidentProjectRouteScope(url);
  return scope &&
    context?.scope.securityContextId &&
    scope.agentStoreId === context.agentStoreId &&
    scope.storeId === context.scope.storeId &&
    scope.project === context.scope.project &&
    scope.environment === context.scope.environment
    ? incidentProjectRefFromUrl(url)
    : undefined;
}

export const hostedIncidentManagementUnavailable =
  'Incident lifecycle actions are unavailable until the owning Incident store can be verified. Conversation, investigation and operational status remain available.';
export const agentIncidentManagementUnavailable =
  'This Incident store may belong to a separate project, repository or application. DataTug cannot verify ownership in the selected project, so Archive, Delete and Restore are unavailable.';

/** Bind controls only to records returned under a captured, still-current read. */
export function useIncidentManagement(
  project: () => IProjectRef | undefined,
  selection: () => unknown,
  available: () => boolean,
  environment: () => string,
  ownershipReason?: string,
  workOwnershipVerified = false,
  nativeContext?: () => IncidentRequestContext | undefined,
) {
  const injector = inject(Injector);
  const destroyRef = inject(DestroyRef);
  const router = inject(Router);
  const scope = projectItemScope(project, selection);
  const identity = () => JSON.stringify([scope(), router.url]);
  const held = signal<
    | {
        key: string;
        items: readonly SavedIncident[];
        ids: readonly (string | undefined)[];
      }
    | undefined
  >(undefined);
  const managing = signal(false);
  const checking = signal(false);
  const permissionError = signal<string | undefined>(undefined);
  const target = (item: SavedIncident) => {
    if (workOwnershipVerified && item.workItemId) {
      const id = item.workItemId;
      return id.length <= 512 && id.trim() === id && !/[/\\\0\r\n]/.test(id)
        ? { kind: 'work', id }
        : undefined;
    }
    const id = incidentManagementRef(item);
    return id ? { kind: 'incident', id } : undefined;
  };
  const savedIdentity = (item: SavedIncident) => JSON.stringify([incidentManagementRef(item), target(item)]);
  const current = (item: SavedIncident) =>
    !destroyRef.destroyed &&
    !!project() &&
    available() &&
    held()?.key === identity() &&
    !!held()?.items.some(
      (saved, index) =>
        saved === item && held()?.ids[index] === savedIdentity(item),
    ) &&
    !!incidentManagementRef(item) && !!target(item);
  return {
    identity,
    managing,
    checking,
    permissionError,
    canManage: (item: SavedIncident) => !managing() && current(item),
    acceptLoad(key: string | undefined, items: readonly SavedIncident[]): void {
      if (key && key === identity() && !destroyRef.destroyed)
        held.set({
          key,
          items: [...items],
          ids: items.map(savedIdentity),
        });
    },
    replace(previous: SavedIncident, next: SavedIncident): void {
      const loaded = held();
      if (
        loaded?.key === identity() &&
        loaded.items.some((item, index) => item === previous && loaded.ids[index] === savedIdentity(previous)) &&
        incidentManagementRef(previous) === incidentManagementRef(next) && !!target(next)
      )
        held.set({
          key: loaded.key,
          items: loaded.items.map((item) => (item === previous ? next : item)),
          ids: loaded.items.map((item) => savedIdentity(item === previous ? next : item)),
        });
    },
    async manage(item: SavedIncident): Promise<ProjectLifecycleResult | undefined> {
      const ref = project(),
        object = target(item),
        key = identity();
      if (!ref || !object || managing() || !current(item)) return;
      const projectRef = structuredClone(ref), selectedEnvironment = environment();
      const selectedNativeContext = nativeContext?.();
      const contextIdentity = JSON.stringify(selectedNativeContext);
      managing.set(true);
      permissionError.set(undefined);
      const scopeCurrent = () => key === identity() && current(item) &&
        equalProjectRef(projectRef, project()) && selectedEnvironment === environment() &&
        (!nativeContext || JSON.stringify(nativeContext()) === contextIdentity);
      try {
        let unavailableReason = ownershipReason;
        if (nativeContext) {
          const context = selectedNativeContext;
          checking.set(true);
          try {
            const verified = context && await nativeIncidentLifecycleVerified(
              injector.get(ProjectQueryApiService), projectRef, context, item,
              selectedEnvironment, scopeCurrent,
            );
            if (!scopeCurrent()) return;
            unavailableReason = verified ? undefined : agentIncidentManagementUnavailable;
          } catch (error) {
            if (scopeCurrent()) permissionError.set(error instanceof NativeIncidentContextChangedError
              ? error.message : 'Permissions could not be checked. Try Manage again.');
            return;
          } finally { if (!destroyRef.destroyed) checking.set(false); }
        }
        const result = await injector
          .get(ProjectLifecycleService)
          .manage(projectRef, object, item.title, {
            environment: selectedEnvironment,
            scopeCurrent,
            unavailableReason,
          });
        if (!scopeCurrent()) return;
        return result;
      } catch (error) {
        if (scopeCurrent()) throw error;
        return undefined;
      } finally {
        if (!destroyRef.destroyed) managing.set(false);
      }
    },
  };
}

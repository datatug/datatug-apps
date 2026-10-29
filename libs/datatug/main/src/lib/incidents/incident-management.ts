import { DestroyRef, inject, Injector, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IProjectRef } from '../core/project-context';
import { projectItemScope } from '../project/lifecycle/project-item-scope';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { IncidentRef, IncidentRequestContext } from './models';
import {
  incidentProjectRefFromUrl,
  incidentProjectRouteScope,
} from './incident-navigation';

interface SavedIncident {
  readonly ref: IncidentRef;
  readonly title: string;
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
  'Incident lifecycle actions are unavailable until the owning Incident store and all retained project usage can be verified. Conversation, investigation and operational status remain available.';
export const agentIncidentManagementUnavailable =
  'This Incident store may belong to a separate project, dedicated repository or application. Its ownership and all retained project usage cannot yet be verified. Archive, Delete and Restore are unavailable.';

/** Bind controls only to records returned under a captured, still-current read. */
export function useIncidentManagement(
  project: () => IProjectRef | undefined,
  selection: () => unknown,
  available: () => boolean,
  environment: () => string,
  ownershipReason: string,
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
  const current = (item: SavedIncident) =>
    !destroyRef.destroyed &&
    !!project() &&
    available() &&
    held()?.key === identity() &&
    !!held()?.items.some(
      (saved, index) =>
        saved === item && held()?.ids[index] === incidentManagementRef(item),
    ) &&
    !!incidentManagementRef(item);
  return {
    identity,
    managing,
    canManage: (item: SavedIncident) => !managing() && current(item),
    acceptLoad(key: string | undefined, items: readonly SavedIncident[]): void {
      if (key && key === identity() && !destroyRef.destroyed)
        held.set({
          key,
          items: [...items],
          ids: items.map(incidentManagementRef),
        });
    },
    replace(previous: SavedIncident, next: SavedIncident): void {
      const loaded = held();
      if (
        loaded?.key === identity() &&
        loaded.items.includes(previous) &&
        incidentManagementRef(previous) === incidentManagementRef(next)
      )
        held.set({
          key: loaded.key,
          items: loaded.items.map((item) => (item === previous ? next : item)),
          ids: loaded.ids,
        });
    },
    async manage(item: SavedIncident): Promise<void> {
      const ref = project(),
        id = incidentManagementRef(item),
        key = identity();
      if (!ref || !id || managing() || !current(item)) return;
      managing.set(true);
      const scopeCurrent = () => key === identity() && current(item);
      try {
        await injector
          .get(ProjectLifecycleService)
          .manage(ref, { kind: 'incident', id }, item.title, {
            environment: environment(),
            scopeCurrent,
            unavailableReason: ownershipReason,
          });
        // This unavailable handoff has no mutation receipt or navigation result.
        if (!scopeCurrent()) return;
      } catch (error) {
        if (scopeCurrent()) throw error;
      } finally {
        if (!destroyRef.destroyed) managing.set(false);
      }
    },
  };
}

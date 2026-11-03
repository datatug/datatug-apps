import { Injectable, inject } from '@angular/core';
import { Observable, Subject, defer, map, tap } from 'rxjs';
import { IProjectBase } from '../../models/definition/project';
import { StoreApiService } from '../repo/store-api.service';
import { agentBaseUrl } from '../repo/agent-url';

export interface LocalProjectRegistry {
  readonly canCreate: boolean;
  readonly canArchive: boolean;
  readonly projects: readonly IProjectBase[];
}

export function validLocalProjectId(id: string): boolean {
  return id === id.trim() && /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(id);
}

/** Existing native projects may predate the stricter new-project ID convention. */
function validExistingLocalProjectId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 512 &&
    Array.from(id).every((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
  );
}

/** Accept only an agent origin, never an arbitrary filesystem path or Cloud/GitHub destination. */
export function localProjectStoreId(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 300) return undefined;
  let storeId = value;
  try {
    if (/^https?:\/\//.test(storeId)) {
      const url = new URL(storeId);
      if (
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      )
        return undefined;
      storeId = url.origin.replace('://', '-');
    } else if (/^(localhost|127\.0\.0\.1|\[::1\]):[0-9]+$/.test(storeId))
      storeId = `http-${storeId}`;
    if (!/^https?-/.test(storeId)) return undefined;
    const base = new URL(agentBaseUrl(storeId));
    if (
      !['http:', 'https:'].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      base.pathname !== '/datatug'
    )
      return undefined;
    return storeId;
  } catch {
    return undefined;
  }
}

@Injectable({ providedIn: 'root' })
export class LocalProjectApiService {
  private readonly store = inject(StoreApiService);
  private readonly changedSubject = new Subject<string>();
  readonly changed = this.changedSubject.asObservable();

  registry(storeId: string): Observable<LocalProjectRegistry> {
    return defer(() => {
      if (!localProjectStoreId(storeId))
        throw new Error('Choose a valid DataTug CLI agent address.');
      return this.store.get<LocalProjectRegistry>(
        storeId,
        '/projects/registry',
      );
    }).pipe(
      map((result) => {
        if (
          typeof result?.canCreate !== 'boolean' ||
          typeof result.canArchive !== 'boolean' ||
          !Array.isArray(result.projects) ||
          result.projects.some(
            (p) =>
              !validExistingLocalProjectId(p?.id) ||
              typeof p.title !== 'string' ||
              typeof p.archived !== 'boolean',
          )
        )
          throw new Error(
            'The local agent did not return a valid project registry. Update the DataTug CLI and reconnect.',
          );
        return result;
      }),
    );
  }

  create(
    storeId: string,
    request: {
      readonly id: string;
      readonly title: string;
      readonly operationId: string;
    },
  ): Observable<IProjectBase> {
    return defer(() => {
      if (!localProjectStoreId(storeId) || !validLocalProjectId(request.id))
        throw new Error('Enter a valid agent and project ID.');
      return this.store.post<IProjectBase>(
        storeId,
        '/projects/create_project',
        { store: 'local', ...request },
      );
    }).pipe(
      map((project) => {
        if (project?.id !== request.id || typeof project.title !== 'string')
          throw new Error(
            'The agent did not confirm the created project identity. Retry the same request.',
          );
        return project;
      }),
      tap(() => this.changedSubject.next(storeId)),
    );
  }

  archive(
    storeId: string,
    project: string,
    archived: boolean,
    operationId: string,
  ): Observable<IProjectBase> {
    return defer(() => {
      if (
        !localProjectStoreId(storeId) ||
        !validExistingLocalProjectId(project)
      )
        throw new Error('Choose a valid local project.');
      return this.store.post<{
        readonly operationId: string;
        readonly project: IProjectBase;
      }>(storeId, '/projects/archive_project', {
        storage: 'local',
        project,
        archived,
        operationId,
      });
    }).pipe(
      map((result) => {
        if (
          result?.operationId !== operationId ||
          result.project?.id !== project ||
          result.project.archived !== archived
        )
          throw new Error(
            'The archive result could not be confirmed. Retry the same request.',
          );
        return result.project;
      }),
      tap(() => this.changedSubject.next(storeId)),
    );
  }
}

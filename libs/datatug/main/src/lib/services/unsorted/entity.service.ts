import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { catchError, Observable, of, take, throwError } from 'rxjs';
import { map, switchMap, tap } from 'rxjs/operators';
import { IEntity } from '../../models/definition/metapedia/entity';
import { StoreApiService } from '../repo/store-api.service';
import { ProjectItemsByAgent } from './caching';
import { IRecord, mapToRecord } from '@sneat/data';
import { IProjectRef } from '../../core/project-context';
import { ProjectAssetsReadService } from '../project/project-assets-read.service';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../repo/github/github-user-token';

/**
 * The entity lists read so far, one per project. Root-scoped because `EntityService` itself is provided per page
 * module: a page that creates an entity and the Meanings list must see the same cache.
 */
@Injectable({ providedIn: 'root' })
export class EntityListCache extends ProjectItemsByAgent<IRecord<IEntity>> {
  constructor() {
    super();
    // What a signed-in GitHub reader saw goes with the sign-out or the account switch, like every other GitHub read.
    this.clearOn(
      [GITHUB_SIGNED_OUT_EVENT, GITHUB_AUTHORITY_CHANGED_EVENT],
      inject(DestroyRef),
    );
  }
}

@Injectable()
export class EntityService {
  private readonly agentProvider = inject(StoreApiService);
  private readonly http = inject(HttpClient);
  private readonly assets = inject(ProjectAssetsReadService);

  private readonly cache = inject(EntityListCache);

  public getEntity = (
    ref: IProjectRef,
    entityId: string,
  ): Observable<IRecord<IEntity>> =>
    this.assets.entity(ref, entityId).pipe(
      switchMap((entity) => this.withInheritedDefinition(entity)),
      mapToRecord<IEntity>(),
    );

  private withInheritedDefinition(entity: IEntity): Observable<IEntity> {
    const source = entity.extends?.def;
    if (!source) return of(entity);
    let url: URL;
    try {
      url = new URL(source);
    } catch {
      return of(entity);
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'raw.githubusercontent.com' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      url.pathname.length > 2048
    ) {
      return of(entity);
    }
    return this.http.get<Partial<IEntity>>(url.toString()).pipe(
      map((definition) => ({
        ...entity,
        fields: Array.isArray(definition.fields)
          ? definition.fields
          : entity.fields,
        options: definition.options ?? entity.options,
      })),
    );
  }

  public getAllEntities = (
    from: IProjectRef,
    forceReload?: boolean,
  ): Observable<IRecord<IEntity>[]> => {
    if (
      from.projectApi ||
      from.branch ||
      from.spaceID ||
      from.storeId === 'firestore'
    ) {
      return this.assets.entities(from).pipe(
        map((entities) =>
          entities.map((entity) => ({
            id: entity.id,
            dbo: entity as IEntity,
          })),
        ),
      );
    }
    const cached = this.cache.getItems$(from);
    if (cached && !forceReload) return cached;
    const previous = this.cache.getSubject(from)?.getValue() ?? [];
    const loaded = this.assets.entities(from).pipe(
      map((entities) =>
        entities.map((entity) => ({
          id: entity.id,
          dbo: entity as IEntity,
          state: previous.find((item) => item.id === entity.id)?.state,
        })),
      ),
    );
    return this.cache.setItems$(from, loaded);
  };

  public createEntity = (
    projectRef: IProjectRef,
    entity: IEntity,
  ): Observable<IRecord<IEntity>> => {
    const { storeId, projectId } = projectRef;
    const entities$ = this.cache.getSubject(projectRef);
    return this.agentProvider
      .post<IRecord<IEntity>>(storeId, '/entities/create_entity', entity, {
        params: { project: projectId },
      })
      .pipe(
        tap(() => {
          const { id } = entity;
          if (!id) {
            throw new Error('entity has no ID');
          }
          entities$?.next([
            ...(entities$?.getValue() ?? []),
            { id, dbo: entity },
          ]);
        }),
      );
  };

  public saveEntity = (
    repo: string,
    project: string,
    request: IEntity,
  ): Observable<IRecord<IEntity>> =>
    request.readOnly
      ? throwError(() => new Error('This entity is read-only because the current editor cannot preserve all source fields.'))
      : this.agentProvider.put(repo, '/entities/save_entity', request, {
          params: { project },
        });

  public deleteEntity = (
    from: IProjectRef,
    entityId: string,
  ): Observable<void> => {
    const entities$ = this.cache.getSubject(from);
    const hasEntity = (entities: { id: string }[]) =>
      entities.some((v) => v.id === entityId);
    entities$?.pipe(take(1)).subscribe((entities) => {
      if (hasEntity(entities)) {
        entities$.next(
          entities.map((entity) =>
            entity.id === entityId
              ? {
                  ...entity,
                  state: 'deleting',
                }
              : entity,
          ),
        );
      }
    });

    return this.agentProvider
      .delete<void>(from.storeId, '/entities/delete_entity', {
        params: { project: from.projectId, entity: entityId },
      })
      .pipe(
        // delay(1000),
        tap(() => {
          entities$?.pipe(take(1)).subscribe((entities) => {
            if (hasEntity(entities)) {
              entities$.next(
                entities.filter((entity) => entity.id !== entityId),
              );
            }
          });
        }),
        catchError((err /*, caught*/) => {
          entities$?.pipe(take(1)).subscribe((entities) => {
            if (hasEntity(entities)) {
              entities$.next(
                entities.map((entity) => {
                  if (entity.id === entityId && entity.state === 'deleting') {
                    throw new Error('not implemented');
                    // const v = { ...entity };

                    // delete v.state;
                    // return v;
                  }
                  return entity;
                }),
              );
            }
          });
          throw err;
        }),
      );
  };
}

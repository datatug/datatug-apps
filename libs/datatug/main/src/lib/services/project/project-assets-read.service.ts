import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { ProjectItemNotFoundError } from '../../core/project-item-not-found.error';
import { ProjectEnvironmentStateService } from './project-environment-state.service';
import { resolveEnvironmentOrder } from '../../models/definition/environment-order';
import { Injectable, inject } from '@angular/core';
import {
  Observable,
  catchError,
  defer,
  filter,
  from,
  mergeMap,
  map,
  of,
  switchMap,
  throwError,
  toArray,
} from 'rxjs';
import {
  IProjectRef,
  equalProjectRef,
  isPersonalCloudProjectRef,
  isSharedProjectRef,
} from '../../core/project-context';
import { IProjBoard, IProjEntity } from '../../models/definition/project';
import {
  IEnvironmentFull,
  IEnvironmentPresentation,
} from '../../models/definition/environments';
import { Board } from '@datatug/board-models';
import { IEntity } from '../../models/definition/metapedia/entity';
import { ProjectService } from './project.service';
import { ProjectAssetsApiService } from './project-assets-api.service';
import { ProjectQueryApiService } from './project-query-api.service';
import {
  GithubProjectReaderService,
  IGithubEnvironmentSummary,
  parseGithubProjectId,
} from '../repo/github/github-project-reader.service';
import { formatGithubProjectId } from '@datatug/project-address';
import { projectApiQuery } from '../../nav/project-api-routing';

export interface ProjectEntityBrief extends IProjEntity {
  readonly fields?: IEntity['fields'];
}

export function githubProjectAddressForRef(ref: IProjectRef): string {
  const address = parseGithubProjectId(ref.projectId);
  if (ref.branch && address.ref && ref.branch !== address.ref)
    throw new Error('Project branch conflicts with its GitHub address');
  if (!ref.branch || address.ref) return ref.projectId;
  return formatGithubProjectId({ ...address, ref: ref.branch });
}

const MAX_PROJECT_ASSETS = 100;
const MAX_PARALLEL_PUBLIC_ASSET_READS = 8;

function safeEnvironmentPresentation(
  value: IEnvironmentPresentation | undefined,
): IEnvironmentPresentation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const result: IEnvironmentPresentation = {
    ...(typeof value.label === 'string' && value.label.length <= 120
      ? { label: value.label }
      : {}),
    ...(typeof value.icon === 'string' &&
    [
      'globe-outline',
      'desktop-outline',
      'flask-outline',
      'cloud-outline',
      'shield-checkmark-outline',
      'warning-outline',
    ].includes(value.icon)
      ? { icon: value.icon }
      : {}),
    ...(typeof value.tone === 'string' &&
    ['neutral', 'primary', 'success', 'warning', 'danger'].includes(value.tone)
      ? { tone: value.tone as IEnvironmentPresentation['tone'] }
      : {}),
  };
  return Object.keys(result).length ? result : undefined;
}

/** Read-only project assets scoped to the selected immutable project reference. */
@Injectable({ providedIn: 'root' })
export class ProjectAssetsReadService {
  private readonly api = inject(ProjectQueryApiService);
  private readonly visibility = inject(ProjectItemVisibilityService);
  private readonly environmentState = inject(ProjectEnvironmentStateService);
  private readonly hosted = inject(ProjectAssetsApiService);
  private readonly project = inject(ProjectService);
  private readonly github = inject(GithubProjectReaderService);

  /**
   * Emits when a board is saved in this project and environment, so a list of its boards can be read again. A
   * board saved in another project, Space, branch or environment does not emit.
   */
  boardsChanged(ref: IProjectRef, environment: string): Observable<void> {
    return this.hosted.boardSaved$.pipe(
      filter(
        (saved) =>
          saved.environment === environment && equalProjectRef(saved.ref, ref),
      ),
      map(() => undefined),
    );
  }

  private githubProject(ref: IProjectRef): Observable<string> {
    return defer(() => of(githubProjectAddressForRef(ref)));
  }

  private isUnsupported(ref: IProjectRef): boolean {
    return ref.spaceID !== undefined || isSharedProjectRef(ref);
  }

  private isUnqualifiedLocal(ref: IProjectRef): boolean {
    return (
      ref.branch === undefined &&
      ref.projectApi === undefined &&
      ref.spaceID === undefined &&
      !['github', 'github.com', 'firestore'].includes(ref.storeId)
    );
  }

  private invalidTransport(ref: IProjectRef): Observable<never> | undefined {
    try {
      if (ref.projectApi !== undefined) projectApiQuery(ref);
      if (ref.storeId === 'github' || ref.storeId === 'github.com')
        githubProjectAddressForRef(ref);
      return undefined;
    } catch (error) {
      return throwError(() => error);
    }
  }

  private readPublicAssets<T>(
    ids: readonly string[],
    read: (id: string) => Observable<T>,
  ): Observable<T[]> {
    if (ids.length > MAX_PROJECT_ASSETS) {
      return throwError(
        () =>
          new Error(`Project asset list exceeds ${MAX_PROJECT_ASSETS} items`),
      );
    }
    return from(ids).pipe(
      mergeMap(
        (id, index) => read(id).pipe(map((value) => ({ index, value }))),
        MAX_PARALLEL_PUBLIC_ASSET_READS,
      ),
      toArray(),
      map((results) =>
        results.sort((a, b) => a.index - b.index).map((result) => result.value),
      ),
    );
  }

  boards(ref: IProjectRef, environment?: string): Observable<IProjBoard[]> {
    const source = this.readBoards(ref, environment);
    return !ref.projectApi &&
      (ref.storeId === 'github' ||
        ref.storeId === 'github.com' ||
        !['firestore'].includes(ref.storeId))
      ? this.visibility.active(ref, 'board', source)
      : source;
  }

  /** Full/reference consumers bypass discovery overlays; this does not authorize writes. */
  retainedBoards(
    ref: IProjectRef,
    environment?: string,
  ): Observable<IProjBoard[]> {
    return this.readBoards(ref, environment);
  }

  private readBoards(
    ref: IProjectRef,
    environment?: string,
  ): Observable<IProjBoard[]> {
    if (isSharedProjectRef(ref))
      return this.hosted.boards(ref, environment || '');
    const invalid = this.invalidTransport(ref);
    if (invalid) return invalid;
    if (isPersonalCloudProjectRef(ref)) return of([]);
    if (this.isUnsupported(ref))
      return throwError(
        () =>
          new Error(
            'Project asset reads are not supported for shared Firestore projects',
          ),
      );
    if (ref.projectApi === 'cloud') return this.api.boards<IProjBoard[]>(ref);
    if (ref.storeId === 'github' || ref.storeId === 'github.com') {
      return this.githubProject(ref).pipe(
        switchMap((project) =>
          this.github.listDirectory(project, 'boards').pipe(
            map((entries) =>
              entries.filter((e) => e.type === 'dir').map((e) => e.name),
            ),
            switchMap((ids) =>
              this.readPublicAssets(ids, (id) =>
                this.github.getBoard(project, id),
              ),
            ),
            map((items) => items as unknown as IProjBoard[]),
          ),
        ),
      );
    }
    if (this.isUnqualifiedLocal(ref))
      return this.project
        .getFull(ref)
        .pipe(
          map((project) =>
            (project.boards ?? []).map(({ id, title }) => ({ id, title })),
          ),
        );
    return this.api.boards<IProjBoard[]>(ref);
  }

  boardModificationDates(
    ref: IProjectRef,
    boards: readonly IProjBoard[],
  ): Observable<Record<string, string>> {
    if (
      !ref.projectApi &&
      (ref.storeId === 'github' || ref.storeId === 'github.com')
    ) {
      return this.githubProject(ref).pipe(
        switchMap((project) =>
          from(boards).pipe(
            mergeMap(
              (board) =>
                this.github
                  .getFileModifiedAt(project, `boards/${board.id}/board.json`)
                  .pipe(map((date) => [board.id, date] as const)),
              4,
            ),
            toArray(),
            map((entries) =>
              Object.fromEntries(
                entries.filter(
                  (entry): entry is readonly [string, string] => !!entry[1],
                ),
              ),
            ),
          ),
        ),
      );
    }
    return of(
      Object.fromEntries(
        boards
          .filter(
            (board) =>
              !!board.updatedAt && Number.isFinite(Date.parse(board.updatedAt)),
          )
          .map((board) => [board.id, board.updatedAt as string]),
      ),
    );
  }

  board(
    ref: IProjectRef,
    id: string,
    environment?: string,
    options?: { readonly requireExisting?: boolean },
  ): Observable<Board> {
    if (isSharedProjectRef(ref))
      return this.hosted
        .board(ref, environment || '', id)
        .pipe(map((snapshot) => snapshot.board));
    const invalid = this.invalidTransport(ref);
    if (invalid) return invalid;
    if (this.isUnsupported(ref))
      return throwError(
        () =>
          new Error(
            'Project asset reads are not supported for shared Firestore projects',
          ),
      );
    if (!id || /[\\/]/.test(id))
      return throwError(() => new Error('Invalid board id'));
    if (ref.projectApi === 'cloud') return this.api.board<Board>(ref, id);
    if (ref.storeId === 'github' || ref.storeId === 'github.com')
      return this.githubProject(ref).pipe(
        switchMap(
          (project) =>
            this.github.getBoard(
              project,
              id,
              options?.requireExisting ? { requireExisting: true } : undefined,
            ) as Observable<Board>,
        ),
        catchError((error: unknown) =>
          options?.requireExisting &&
          error instanceof Error &&
          error.message === 'Board metadata unavailable'
            ? throwError(() => new ProjectItemNotFoundError('board', id))
            : throwError(() => error),
        ),
      );
    return this.api.board<Board>(ref, id);
  }

  entities(ref: IProjectRef): Observable<ProjectEntityBrief[]> {
    const source = this.readEntities(ref);
    return !ref.projectApi &&
      (ref.storeId === 'github' ||
        ref.storeId === 'github.com' ||
        !['firestore'].includes(ref.storeId))
      ? this.visibility.active(ref, 'entity', source)
      : source;
  }

  /** Full/reference consumers use the owning read contract without management inventory. */
  retainedEntities(ref: IProjectRef): Observable<ProjectEntityBrief[]> {
    return this.readEntities(ref);
  }

  private readEntities(ref: IProjectRef): Observable<ProjectEntityBrief[]> {
    const invalid = this.invalidTransport(ref);
    if (invalid) return invalid;
    if (isPersonalCloudProjectRef(ref)) return of([]);
    if (this.isUnsupported(ref))
      return throwError(
        () =>
          new Error(
            'Project asset reads are not supported for shared Firestore projects',
          ),
      );
    if (ref.projectApi === 'cloud')
      return this.api.entities<ProjectEntityBrief[]>(ref);
    if (ref.storeId === 'github' || ref.storeId === 'github.com') {
      return this.githubProject(ref).pipe(
        switchMap((project) =>
          this.github.listEntityIds(project).pipe(
            switchMap((ids) =>
              this.readPublicAssets(ids, (id) =>
                this.github.getEntity(project, id),
              ),
            ),
            map((items) =>
              items.map((item) => ({
                id: item.id || '',
                title:
                  typeof item['title'] === 'string' ? item['title'] : undefined,
              })),
            ),
          ),
        ),
      );
    }
    return this.api.entities<ProjectEntityBrief[]>(ref);
  }

  entity(ref: IProjectRef, id: string): Observable<IEntity> {
    const invalid = this.invalidTransport(ref);
    if (invalid) return invalid;
    if (this.isUnsupported(ref))
      return throwError(
        () =>
          new Error(
            'Project asset reads are not supported for shared Firestore projects',
          ),
      );
    if (!id || /[\\/]/.test(id))
      return throwError(() => new Error('Invalid entity id'));
    if (ref.projectApi === 'cloud') return this.api.entity<IEntity>(ref, id);
    if (ref.storeId === 'github' || ref.storeId === 'github.com')
      return this.githubProject(ref).pipe(
        switchMap(
          (project) =>
            this.github.getEntity(project, id) as Observable<IEntity>,
        ),
      );
    return this.api.entity<IEntity>(ref, id);
  }

  environments(ref: IProjectRef): Observable<IEnvironmentFull[]> {
    // Before the environment state read, which would ask the API for a Space-only contract.
    if (isPersonalCloudProjectRef(ref)) return of([]);
    return this.environmentState
      .watch(ref, () => this.legacyEnvironments(ref))
      .pipe(
        map((view) =>
          view.items.filter((environment) => !environment.archived),
        ),
      );
  }

  legacyEnvironments(ref: IProjectRef): Observable<IEnvironmentFull[]> {
    const source = this.readLegacyEnvironments(ref);
    return !ref.projectApi &&
      (ref.storeId === 'github' ||
        ref.storeId === 'github.com' ||
        !['firestore'].includes(ref.storeId))
      ? this.visibility.active(ref, 'environment', source)
      : source;
  }

  private readLegacyEnvironments(
    ref: IProjectRef,
  ): Observable<IEnvironmentFull[]> {
    const invalid = this.invalidTransport(ref);
    if (invalid) return invalid;
    if (isPersonalCloudProjectRef(ref)) return of([]);
    if (this.isUnsupported(ref))
      return throwError(
        () =>
          new Error(
            'Project asset reads are not supported for shared Firestore projects',
          ),
      );
    if (ref.projectApi === 'cloud')
      return this.api.environments<IEnvironmentFull[]>(ref);
    if (ref.storeId === 'github' || ref.storeId === 'github.com') {
      return this.githubProject(ref).pipe(
        switchMap((project) =>
          this.github.listEnvironmentIds(project).pipe(
            switchMap((ids) =>
              this.readPublicAssets(ids, (id) =>
                this.github.getEnvironmentSummary(project, id),
              ),
            ),
            map((items) =>
              items.map((item: IGithubEnvironmentSummary) => {
                const presentation = safeEnvironmentPresentation(
                  item.presentation,
                );
                return {
                  id: item.id,
                  title:
                    typeof item.title === 'string' && item.title.length <= 200
                      ? item.title
                      : item.id,
                  ...(presentation ? { presentation } : {}),
                };
              }),
            ),
            map((items) => resolveEnvironmentOrder(items).items),
          ),
        ),
      );
    }
    if (this.isUnqualifiedLocal(ref))
      return this.project
        .getFull(ref)
        .pipe(
          map(
            (project) =>
              resolveEnvironmentOrder(
                project.environments ?? [],
                project.environmentOrder,
              ).items,
          ),
        );
    return this.api.environments<IEnvironmentFull[]>(ref);
  }
}

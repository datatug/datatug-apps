import { toSignal } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { inject, Injectable, Injector } from '@angular/core';
import {
  catchError,
  defer,
  map,
  Observable,
  of,
  switchMap,
  throwError,
  Subject,
  filter,
  startWith,
  combineLatest,
  distinctUntilChanged,
} from 'rxjs';
import { IEnvironmentFull } from '../../models/definition/environments';
import {
  equalProjectRef,
  IProjectRef,
  isLocalProjectRef,
  isPersonalCloudProjectRef,
} from '../../core/project-context';
import {
  EnvironmentState,
  EnvironmentMutation,
  EnvironmentOperationResult,
  CreateEnvironmentRequest,
  SaveEnvironmentOrderRequest,
} from '../../models/definition/environment-state';
import {
  assertScalarString,
  resolveEnvironmentOrder,
} from '../../models/definition/environment-order';
import { ProjectQueryApiService } from './project-query-api.service';
import { contextualEnvironmentReadRef } from './contextual-environments';
import { isHostedReadRefused, isSignedOut } from './hosted-read-refused';

type EnvironmentReadResult =
  | { status: 'pending' | 'unavailable' }
  | {
      status: 'ready';
      view: {
        state?: EnvironmentState;
        items: IEnvironmentFull[];
        reason?: string;
        contextualReadOnly?: true;
      };
    };

@Injectable({ providedIn: 'root' })
export class ProjectEnvironmentStateService {
  private readonly injector = inject(Injector);
  private readonly api = inject(ProjectQueryApiService);
  private readonly auth = inject(SneatAuthStateService);
  private readonly contextualActor = toSignal(
    this.auth.authState.pipe(map(() => ({}))),
  );
  private readonly changes = new Subject<IProjectRef>();
  changed(ref: IProjectRef): void {
    this.changes.next(ref);
  }
  watch(
    ref: IProjectRef,
    legacy: () => Observable<IEnvironmentFull[]>,
  ): Observable<{
    state?: EnvironmentState;
    items: IEnvironmentFull[];
    reason?: string;
    contextualReadOnly?: true;
  }> {
    return this.triggers(ref).pipe(switchMap(() => this.view(ref, legacy)));
  }

  /** Presentation only: each attempt clears prior items and can recover on a fresh trigger. */
  watchResult(
    ref: IProjectRef,
    legacy: () => Observable<IEnvironmentFull[]>,
  ): Observable<EnvironmentReadResult> {
    return this.triggers(ref).pipe(
      switchMap(() =>
        defer(() => this.view(ref, legacy)).pipe(
          map((view): EnvironmentReadResult => ({ status: 'ready', view })),
          catchError(() =>
            of<EnvironmentReadResult>({ status: 'unavailable' }),
          ),
          startWith<EnvironmentReadResult>({ status: 'pending' }),
        ),
      ),
    );
  }

  private triggers(ref: IProjectRef) {
    return combineLatest([
      this.changes.pipe(
        filter((changed) => equalProjectRef(changed, ref)),
        startWith(ref),
      ),
      this.auth.authState.pipe(
        map((auth) => `${auth.status}:${auth.user?.uid || ''}`),
        distinctUntilChanged(),
      ),
    ]);
  }
  read(ref: IProjectRef): Observable<EnvironmentState> {
    return this.api.environmentState<EnvironmentState>(ref).pipe(
      map((state) => {
        const scope = state?.scope;
        const requested = this.api.environmentReference(ref);
        if (
          state?.contract !== 'environment-state/1' ||
          !scope ||
          scope.storeId !== requested.storeId ||
          scope.projectId !== requested.projectId ||
          scope.branch !== requested.branch ||
          scope.spaceID !== requested.spaceID ||
          scope.projectApi !== requested.projectApi ||
          !scope.authorityId ||
          !state.revision ||
          !/^[a-f0-9]{64}$/.test(state.scopeBinding)
        )
          throw new Error('Environment state scope could not be verified.');
        const resolved = resolveEnvironmentOrder(
          state.environments,
          state.savedOrder,
        );
        if (JSON.stringify(resolved.order) !== JSON.stringify(state.order))
          throw new Error('Environment order could not be verified.');
        return { ...state, environments: resolved.items };
      }),
    );
  }
  view(
    ref: IProjectRef,
    legacy: () => Observable<IEnvironmentFull[]>,
    scopeCurrent: () => boolean = () => true,
  ): Observable<{
    state?: EnvironmentState;
    items: IEnvironmentFull[];
    reason?: string;
    contextualReadOnly?: true;
  }> {
    // A personal cloud project has no environment state to read (the API answers 400 without a Space).
    if (isPersonalCloudProjectRef(ref))
      return legacy().pipe(
        map((items) => ({
          items,
          reason:
            'Environments are available for projects in a Space. Create the project in a Space to add environments.',
        })),
      );
    const selected = { ...ref };
    const actor = this.contextualActor();
    const owning = this.read(selected).pipe(
      map((state) => ({ state, items: [...state.environments] })),
      catchError((error) => {
        if (
          (error as { status?: number } | null)?.status === 403 &&
          contextualEnvironmentReadRef(selected)
        ) {
          if (actor !== this.contextualActor() || !scopeCurrent())
            return throwError(
              () =>
                new Error(
                  'The access context changed during environment discovery.',
                ),
            );
          return this.api.watchContextualEnvironments(
            selected,
            () =>
              actor === this.contextualActor() &&
              equalProjectRef(ref, selected) &&
              scopeCurrent(),
          );
        }
        if (isPublicGithubRead(ref, error))
          // A signed-out visitor (or one the hosted API refuses) can still read
          // a public GitHub project's environments straight from the
          // repository, exactly as the other public project pages do. There is
          // no verified state, so management stays unavailable. A private or
          // missing repository fails that anonymous read too, and the error
          // surfaces instead of an empty list.
          return legacy().pipe(
            map((items) => ({
              items,
              reason: isSignedOut(error)
                ? 'Sign in to create environments or manage shared order.'
                : 'These environments are read from the public repository. Managing them needs access to this project in DataTug.',
            })),
          );
        const local =
          !['github', 'github.com', 'firestore'].includes(ref.storeId) &&
          ref.projectApi !== 'cloud' &&
          ref.spaceID === undefined;
        if (!local) return throwError(() => error);
        const readOnly = () =>
          legacy().pipe(
            map((items) => ({
              items,
              reason:
                'Update the local DataTug agent to create environments or manage shared order.',
            })),
          );
        // The agent explicitly says it cannot serve the contract (426): no further check.
        if ((error as { status?: number } | null)?.status === 426)
          return readOnly();
        // A released agent's unmounted route answers with Go's plain text 404, which a browser reports as status 0
        // (no CORS headers). Either is treated as pre-contract only when the same agent answers its own agent-info
        // with a version that predates the contract. An unreachable agent, a current agent whose handler fails, or
        // any other network failure keeps its real error.
        if (isPreContractSignal(error))
          return this.api.agentInfo(ref).pipe(
            catchError(() => throwError(() => error)),
            switchMap((info) =>
              isPreContractVersion(info) ? readOnly() : throwError(() => error),
            ),
          );
        return throwError(() => error);
      }),
    );
    // The state remains the complete owning reorder/CAS/reference inventory.
    // Archive metadata only annotates its separate discovery projection. Keep
    // this outside the owning-read fallback so a metadata refusal cannot turn
    // a verified state into an unfiltered public/legacy discovery list.
    return owning.pipe(
      switchMap((view) => {
        const state = 'state' in view ? view.state : undefined;
        if (!state) return of(view);
        if (!equalProjectRef(ref, selected))
          return throwError(
            () =>
              new Error(
                'The selected project changed during environment discovery.',
              ),
          );
        if (isLocalProjectRef(selected)) {
          if (
            selected.branch !== undefined &&
            state.scope.resolvedBranch === undefined
          )
            return throwError(
              () =>
                new Error(
                  'The current environment branch could not be verified.',
                ),
            );
          return this.nativeActiveEnvironments(selected, state).pipe(
            map((items) => {
              if (!equalProjectRef(ref, selected))
                throw new Error(
                  'The selected project changed during environment discovery.',
                );
              return { ...view, items };
            }),
          );
        }
        // Hosted discovery retains its owning visibility contract. Native reads
        // never require access to the private aggregate management inventory.
        return this.injector
          .get(ProjectItemVisibilityService)
          .archived(selected, { required: true })
          .pipe(
            map((archived) => {
              if (!equalProjectRef(ref, selected))
                throw new Error(
                  'The selected project changed during environment discovery.',
                );
              return {
                ...view,
                items: state.environments.map((item) => ({
                  ...item,
                  archived:
                    item.archived === true ||
                    archived.has(JSON.stringify(['environment', item.id])),
                })),
              };
            }),
          );
      }),
    );
  }

  /** Normal native discovery must not depend on private management inventory. */
  private nativeActiveEnvironments(
    ref: IProjectRef,
    state: EnvironmentState,
  ): Observable<IEnvironmentFull[]> {
    const branch = state.scope.resolvedBranch;
    if (
      (branch !== undefined &&
        (typeof branch !== 'string' ||
          !branch ||
          branch.length > 256 ||
          branch.trim() !== branch ||
          containsControlCharacters(branch))) ||
      (ref.branch !== undefined && ref.branch !== branch)
    )
      return throwError(
        () =>
          new Error('The current environment branch could not be verified.'),
      );
    // A selected branch stays mandatory for Git. A branchless read is admitted
    // server-side only for a registered non-Git root, under the same read policy.
    const selected =
      branch === undefined
        ? { ...ref }
        : { ...ref, branch, projectApi: 'local' as const };
    return this.api.environments<unknown>(selected).pipe(
      map((rows) => {
        if (!Array.isArray(rows))
          throw new Error('Active environments could not be verified.');
        const known = new Set(state.environments.map((item) => item.id));
        const active = new Set<string>();
        for (const row of rows) {
          const id = row?.id;
          if (
            typeof id !== 'string' ||
            !id ||
            id.length > 128 ||
            id.trim() !== id ||
            id === '.' ||
            id === '..' ||
            /[\\/]/.test(id) ||
            containsControlCharacters(id) ||
            !known.has(id) ||
            active.has(id)
          )
            throw new Error('Active environments could not be verified.');
          assertScalarString(id);
          active.add(id);
        }
        // The full state, shared order and mutation/recovery scope stay intact.
        return state.environments.map((item) => ({
          ...item,
          archived: item.archived === true || !active.has(item.id),
        }));
      }),
    );
  }

  mutation(state: EnvironmentState): EnvironmentMutation {
    return {
      scope: state.scope,
      ifRevision: state.revision,
      operationId: `${state.scopeBinding}.${crypto.randomUUID()}`,
    };
  }
  create(
    ref: IProjectRef,
    request: CreateEnvironmentRequest,
  ): Observable<EnvironmentOperationResult> {
    return defer(() =>
      this.api.environmentOperation<EnvironmentOperationResult>(
        ref,
        'environment/create_environment',
        request,
      ),
    );
  }
  save(
    ref: IProjectRef,
    request: SaveEnvironmentOrderRequest,
  ): Observable<EnvironmentOperationResult> {
    return defer(() =>
      this.api.environmentOperation<EnvironmentOperationResult>(
        ref,
        'environments/save_order',
        request,
      ),
    );
  }
  status(
    ref: IProjectRef,
    request: EnvironmentMutation,
  ): Observable<EnvironmentOperationResult> {
    return this.api.environmentOperation<EnvironmentOperationResult>(
      ref,
      'environments/operation_status',
      {
        scope: request.scope,
        operationId: request.operationId,
      },
    );
  }
}

function containsControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const isPublicGithubRead = (ref: IProjectRef, error: unknown): boolean =>
  ['github', 'github.com'].includes(ref.storeId) &&
  ref.projectApi !== 'cloud' &&
  ref.spaceID === undefined &&
  isHostedReadRefused(error);

/**
 * The first datatug-cli release that serves the `environment-state/1` contract (datatug/datatug-cli#472). Releases
 * between v0.110.1 and this one (v0.111.0, v0.112.0) shipped without the route, so the gate is "below the first
 * contract release", not "at or below the last known pre-contract release".
 */
export const FIRST_CONTRACT_VERSION = [0, 113, 0] as const;

/**
 * The signals of a local agent that may predate the contract: its router answers the unmounted route with Go's plain
 * text `404 page not found`, which a browser sees as status 0 because it has no CORS headers. An agent that
 * implements the route and answers a structured 404 is still surfaced as an error.
 */
const isPreContractSignal = (error: unknown): boolean => {
  const failure = error as { status?: number; error?: unknown } | null;
  return (
    failure?.status === 0 ||
    (failure?.status === 404 && typeof failure.error === 'string')
  );
};

/**
 * True when `/agent-info` reports a version below {@link FIRST_CONTRACT_VERSION}; false for that release or newer,
 * and for an absent or unreadable version (its real error surfaces instead of a silent legacy read).
 */
export const isPreContractVersion = (info: unknown): boolean => {
  const version = (info as { version?: unknown } | null)?.version;
  const match =
    typeof version === 'string' ? /^v?(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
  if (!match) return false;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== FIRST_CONTRACT_VERSION[i])
      return parts[i] < FIRST_CONTRACT_VERSION[i];
  }
  return false;
};

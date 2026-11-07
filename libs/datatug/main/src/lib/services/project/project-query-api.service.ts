import type {
  ProjectObjectRef,
  ProjectLifecycleReview,
  ProjectLifecycleWrite,
  ProjectLifecycleAck,
  ProjectLifecycleCatalog,
  ProjectLifecycleContext,
} from '../../project/lifecycle/project-lifecycle-contract';
import type { SemanticMeaningScope } from '../../queries/semantic-mapping';
import type {
  ProjectMeaningAck,
  ProjectMeaningsCatalog,
  ProjectMeaningWrite,
} from '../../meanings/project-meanings-contract';
import type { GithubProjectCopySource } from '../../project/new-project/github-project-copy-source';
import { projectApiQuery } from '../../nav/project-api-routing';
import { type IProjectSummary } from '../../models/definition/project';
import {
  DestroyRef,
  Injector,
  inject,
  Injectable,
  effect,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { DatatugApiService } from '../base/datatug-api.service';
import {
  formatGithubProjectApiKey,
  readGithubProjectId,
} from '@datatug/project-address';
import {
  Observable,
  EMPTY,
  distinctUntilChanged,
  throwError,
  Subject,
  tap,
  switchMap,
  catchError,
  defer,
  map,
} from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
  isLocalProjectRef,
  equalProjectRef,
} from '../../core/project-context';
import { AgentContextService } from '@sneat/datatug-semantic';
import {
  ContextualEnvironmentView,
  contextualEnvironmentReadRef,
  contextualEnvironmentView,
} from './contextual-environments';
import { agentBaseUrl, buildAgentUrl } from '../repo/agent-url';
import { StoreApiService } from '../repo/store-api.service';
import { GithubAuthorizationStateService } from './github-authorization-state.service';
import {
  type ProjectQueryCapabilities,
  type ProjectQueryRevision,
  type ProjectQueryWire,
} from '../../queries/project-query-contract';

export interface ProjectQuerySave {
  readonly branch?: string;
  readonly expectedBranchHead?: string;
  readonly operationId: string;
  readonly ifNoneMatch?: true;
  readonly ifMatch?: string;
  readonly query: ProjectQueryWire;
}

export interface ProjectBranches {
  readonly branches: readonly {
    readonly name: string;
    readonly head: string;
  }[];
  readonly defaultBranch?: string;
  readonly capabilities?: ProjectQueryCapabilities;
  readonly currentBranch?: string;
}

export const DATATUG_DEMO_PROJECT_TEMPLATE = {
  id: 'demo-project-1',
  commit: '436350d41371103be11144ffa346c605f85e1342',
} as const;

const MIN_QUALIFIED_READ_CLI_VERSION = [0, 97, 0] as const;
const QUALIFIED_READ_CLI_UPDATE_MESSAGE =
  'To load the selected project branch, update DataTug CLI to v0.97.0 or later, restart its agent, and retry.';

/** A safe, actionable client message for agents that predate branch-qualified reads. */
export class QualifiedLocalReadVersionError extends Error {
  constructor() {
    super(QUALIFIED_READ_CLI_UPDATE_MESSAGE);
    this.name = 'QualifiedLocalReadVersionError';
  }
}

/** Only this client-created error is safe to show verbatim in the UI. */
export function qualifiedLocalReadVersionGuidance(
  error: unknown,
): string | undefined {
  return error instanceof QualifiedLocalReadVersionError
    ? QUALIFIED_READ_CLI_UPDATE_MESSAGE
    : undefined;
}

function supportsQualifiedLocalReads(version: unknown): boolean {
  if (typeof version !== 'string') return false;
  // Deliberately require a stable release version. Development builds and
  // prereleases cannot establish that the branch-qualified endpoints exist.
  const match =
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
      version.trim(),
    );
  if (!match) return false;
  const actual = match.slice(1, 4).map(Number);
  if (actual.some((part) => !Number.isSafeInteger(part))) return false;
  for (let i = 0; i < MIN_QUALIFIED_READ_CLI_VERSION.length; i++) {
    if (actual[i] > MIN_QUALIFIED_READ_CLI_VERSION[i]) return true;
    if (actual[i] < MIN_QUALIFIED_READ_CLI_VERSION[i]) return false;
  }
  return true;
}

export type ProjectBillingIntent = 'personal_pro' | 'space_business';

export interface CreateGithubProject {
  readonly title: string;
  readonly spaceID: string;
  readonly billingIntent: ProjectBillingIntent;
  readonly operationID: string;
  readonly ciEnabled: boolean;
  readonly github: {
    readonly repositoryID: number;
    readonly owner: string;
    readonly name: string;
    readonly folder: string;
    readonly branch: string;
    readonly expectedBranchHead: string;
  };
  readonly template?: typeof DATATUG_DEMO_PROJECT_TEMPLATE;
  readonly source?: GithubProjectCopySource;
}

export interface CreatedGithubProject {
  readonly status: 'pending_merge';
  readonly setupPR: {
    readonly url: string;
    readonly number: number;
    readonly headBranch: string;
    readonly baseBranch: string;
    readonly commit: string;
    readonly repositoryID: number;
  };
}

export interface GithubProjectCreateStatus {
  readonly operationID: string;
  readonly status:
    | 'initializing'
    | 'pending_merge'
    | 'merged_ready'
    | 'closed_unmerged'
    | 'failed'
    | 'needs_review';
  readonly setupPR?: CreatedGithubProject['setupPR'];
  readonly projectID?: string;
  readonly errorCode?: string;
}

export interface PendingGithubProjectSetup {
  readonly operationID: string;
  readonly status:
    | 'initializing'
    | 'pending_merge'
    | 'needs_review'
    | 'closed_unmerged'
    | 'failed';
  readonly spaceID: string;
  readonly projectID: string;
  readonly title: string;
  readonly repositoryID: number;
  readonly owner: string;
  readonly name: string;
  readonly folder: string;
  readonly branch: string;
  readonly ciEnabled: boolean;
  readonly expectedHead: string;
  readonly source?: GithubProjectCopySource;
  readonly templateID: string;
  readonly templateCommit: string;
  readonly billingIntent: ProjectBillingIntent;
  readonly setupPR?: CreatedGithubProject['setupPR'];
}

export interface PendingGithubProjectSetupsResponse {
  readonly setups: readonly PendingGithubProjectSetup[];
  readonly truncated: boolean;
}

export interface GithubProjectCreateStatusRequest {
  readonly operationID: string;
  readonly repositoryID: number;
  readonly owner: string;
  readonly name: string;
}

/**
 * Why GitHub access is needed: `expired` (API code `reauthorization_required`: a stored grant stopped working),
 * `not_connected` (API code `github_not_connected`: no grant was ever stored), `scope_required` (codes
 * `scope_required`/`workflow_scope_required`: the grant lacks a permission), or `access_denied` (an operation-specific GitHub access refusal). Only `expired` claims expiry.
 * A generic 401/403 from a project read is not evidence of a GitHub grant failure.
 */
export type GithubReauthorizationReason =
  'expired' | 'not_connected' | 'scope_required' | 'access_denied';

/** The honest reason for a GitHub API error code; anything without evidence of expiry is never `expired`. */
export function githubReauthorizationReason(
  code: string | undefined,
): GithubReauthorizationReason {
  switch (code) {
    case 'reauthorization_required':
      return 'expired';
    case 'github_not_connected':
      return 'not_connected';
    case 'scope_required':
    case 'workflow_scope_required':
      return 'scope_required';
    default:
      return 'access_denied';
  }
}

export interface GithubReauthorizationRequest {
  readonly ref: IProjectRef;
  readonly requiredScopes: readonly ('repo' | 'workflow')[];
  readonly reason: GithubReauthorizationReason;
  readonly operation?: string;
  readonly requestID?: number;
}
export interface GithubAuthorizationAttempt {
  readonly ref: IProjectRef;
  readonly operation: string;
  readonly requestID: number;
  readonly authGeneration: number;
}

/** Store-specific transport only. Cloud always uses the shared Firebase auth bridge; no provider token or private fallback. */
@Injectable({ providedIn: 'root' })
export class ProjectQueryApiService {
  private readonly githubState = inject(GithubAuthorizationStateService);
  readonly githubAuthorizationState = this.githubState.outcomes;
  get githubRequestSequence(): number {
    return this.githubState.captureFloor();
  }
  private readonly injector = inject(Injector);
  private contextualGeneration = 0;
  private authGeneration = 0;
  private authUID: string | undefined;
  constructor() {
    const auth = inject(SneatAuthStateService, { optional: true });
    const destroy = inject(DestroyRef);
    auth?.authState.pipe(takeUntilDestroyed(destroy)).subscribe((state) => {
      this.contextualGeneration++;
      const uid =
        state.status === 'authenticated' ? state.user?.uid : undefined;
      if (uid !== this.authUID) {
        this.authUID = uid;
        this.authGeneration++;
        this.githubState.clear();
      }
    });
  }
  private readonly deniedReads = new Subject<IProjectRef>();
  readonly authorityDenied = this.deniedReads.asObservable();
  private readonly githubReauthorization =
    new Subject<GithubReauthorizationRequest>();
  readonly githubReauthorizationRequired =
    this.githubReauthorization.asObservable();
  private readonly githubRecovery = new Subject<{
    ref: IProjectRef;
    operation: string;
    requestID: number;
  }>();
  readonly githubReauthorizationResolved = this.githubRecovery.asObservable();
  private readonly api = inject(DatatugApiService);
  private readonly http = inject(HttpClient);
  private readonly storeApi = inject(StoreApiService);

  private needsQualifiedLocalReadVersionCheck(ref: IProjectRef): boolean {
    return (
      !!ref.branch &&
      ref.spaceID === undefined &&
      ref.projectApi !== 'cloud' &&
      !['github.com', 'github', 'firestore'].includes(ref.storeId)
    );
  }

  private qualifiedRead<T>(
    ref: IProjectRef,
    path: string,
    extra?: Record<string, string>,
  ): Observable<T> {
    if (!this.needsQualifiedLocalReadVersionCheck(ref))
      return this.get<T>(ref, path, extra);

    return this.readAfterQualifiedLocalProbe(ref, () =>
      this.get<T>(ref, path, extra),
    );
  }

  private readAfterQualifiedLocalProbe<T>(
    ref: IProjectRef,
    read: () => Observable<T>,
  ): Observable<T> {
    try {
      this.reference(ref);
    } catch (error) {
      return throwError(() => error);
    }
    // This probe is intentionally fresh for every qualified read. Agent version
    // admission must never be reused across a different principal or request.
    return defer(() =>
      this.storeApi.get<unknown>(ref.storeId, '/agent-info'),
    ).pipe(
      catchError(() =>
        throwError(
          () =>
            new Error(
              `Could not verify the local DataTug CLI version. ${QUALIFIED_READ_CLI_UPDATE_MESSAGE}`,
            ),
        ),
      ),
      switchMap((info) => {
        const version =
          info && typeof info === 'object' && 'version' in info
            ? info.version
            : undefined;
        if (!supportsQualifiedLocalReads(version))
          return throwError(() => new QualifiedLocalReadVersionError());
        return read();
      }),
    );
  }

  private reference(ref: IProjectRef): {
    storage: string;
    project: string;
    spaceID?: string;
  } {
    if (ref.projectApi !== undefined) projectApiQuery(ref);
    if (ref.spaceID !== undefined) {
      if (!isSharedProjectRef(ref))
        throw new Error('Invalid shared project reference');
      return {
        storage: 'firestore',
        spaceID: ref.spaceID,
        project: ref.projectId,
      };
    }
    if (ref.storeId === 'github' || ref.storeId === 'github.com') {
      const address = readGithubProjectId(ref.projectId);
      if (!address.ok) throw new Error('Invalid GitHub project reference');
      if (ref.branch && address.id.ref && ref.branch !== address.id.ref)
        throw new Error('Project branch conflicts with its GitHub address');
      return {
        storage: 'github.com',
        project: formatGithubProjectApiKey({
          repo: address.id.repo,
          org: address.id.org,
          folder: address.id.folder,
        }),
      };
    }
    return {
      storage: ref.storeId === 'firestore' ? 'firestore' : 'local',
      project: ref.projectId,
    };
  }

  private get<T>(
    ref: IProjectRef,
    path: string,
    extra?: Record<string, string>,
  ): Observable<T> {
    return defer(() => {
      try {
        const requestAuthGeneration = this.authGeneration;
        const requestID = this.githubState.beginRequest();
        const params = new HttpParams({
          fromObject: { ...this.reference(ref), ...extra },
        });
        const operation = `${path}?${params.toString()}`;
        const request = ['github.com', 'github', 'firestore'].includes(
          ref.storeId,
        )
          ? this.api.get<T>(`datatug/${path}`, params)
          : this.http.get<T>(buildAgentUrl(ref.storeId, `/${path}`), {
              params,
            });
        return request.pipe(
          tap({
            next: () => {
              if (
                (ref.storeId === 'github' || ref.storeId === 'github.com') &&
                requestAuthGeneration === this.authGeneration
              )
                this.reportGithubResolved({ ref, operation, requestID });
            },
            error: (error) => {
              const status = error?.status;
              const errorCode = apiErrorCode(error);
              const isGitHub =
                ref.storeId === 'github' || ref.storeId === 'github.com';
              const reason: GithubReauthorizationReason | undefined =
                errorCode === 'reauthorization_required'
                  ? 'expired'
                  : errorCode === 'github_not_connected'
                    ? 'not_connected'
                    : errorCode === 'scope_required' ||
                        errorCode === 'workflow_scope_required'
                      ? 'scope_required'
                      : undefined;
              const requiresReauthorization =
                reason === 'expired' || reason === 'not_connected';
              const denied =
                [401, 403].includes(status) ||
                (isGitHub && requiresReauthorization);
              if (
                denied &&
                requestAuthGeneration === this.authGeneration &&
                (ref.projectApi === 'cloud' || isSharedProjectRef(ref))
              )
                this.deniedReads.next(ref);
              if (
                isGitHub &&
                reason &&
                requestAuthGeneration === this.authGeneration
              )
                this.reportGithubRequired({
                  ref,
                  requiredScopes:
                    errorCode === 'workflow_scope_required'
                      ? ['repo', 'workflow']
                      : ['repo'],
                  reason,
                  operation,
                  requestID,
                });
            },
          }),
        );
      } catch (error) {
        return throwError(() => error);
      }
    });
  }

  summary(ref: IProjectRef): Observable<IProjectSummary> {
    if (this.needsQualifiedLocalReadVersionCheck(ref)) {
      const params = new HttpParams({
        fromObject: {
          storage: 'local',
          id: ref.projectId,
          branch: ref.branch as string,
        },
      });
      return this.readAfterQualifiedLocalProbe(ref, () =>
        this.http.get<IProjectSummary>(
          buildAgentUrl(ref.storeId, '/projects/project_summary'),
          { params },
        ),
      );
    }
    return this.qualifiedRead(
      ref,
      'projects/project_summary',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  /** Authenticated, fixed-file catalogue read for private GitHub projects. */
  connectionCatalog<T>(ref: IProjectRef): Observable<T> {
    return this.qualifiedRead(
      ref,
      'projects/connection_catalog',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  /** Fixed read-only asset endpoints; all identifiers and refs remain query params. */
  boards<T>(ref: IProjectRef): Observable<T> {
    return this.qualifiedRead(
      ref,
      'boards/all_boards',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  board<T>(ref: IProjectRef, id: string): Observable<T> {
    return this.qualifiedRead(ref, 'boards/board', {
      id,
      ...(ref.branch ? { branch: ref.branch } : {}),
    });
  }

  cards<T>(ref: IProjectRef): Observable<T> {
    return this.qualifiedRead(
      ref,
      'cards/all_cards',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  card<T>(ref: IProjectRef, id: string): Observable<T> {
    return this.qualifiedRead(ref, 'cards/card', {
      id,
      ...(ref.branch ? { branch: ref.branch } : {}),
    });
  }

  entities<T>(ref: IProjectRef): Observable<T> {
    return this.qualifiedRead(
      ref,
      'entities/all_entities',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  entity<T>(ref: IProjectRef, id: string): Observable<T> {
    return this.qualifiedRead(ref, 'entities/entity', {
      id,
      ...(ref.branch ? { branch: ref.branch } : {}),
    });
  }

  environments<T>(ref: IProjectRef): Observable<T> {
    return this.qualifiedRead(
      ref,
      'environments/all_environments',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  /** Metadata-only observation: each raw native context owns a fresh read, never a permission or row replay. */
  watchContextualEnvironments(
    ref: IProjectRef,
    scopeCurrent: () => boolean = () => true,
    onContextChange: () => void = () => undefined,
  ): Observable<ContextualEnvironmentView> {
    return defer(() => {
      if (!contextualEnvironmentReadRef(ref) || !scopeCurrent())
        throw new Error(
          'Contextual environments require an unqualified native agent project.',
        );
      const selected = { ...ref };
      const generation = this.contextualGeneration;
      const handle = this.injector
        .get(AgentContextService, null)
        ?.contextFor(agentBaseUrl(selected.storeId));
      if (!handle) throw new Error('The native agent context is unavailable.');
      const current = () =>
        generation === this.contextualGeneration &&
        equalProjectRef(ref, selected) &&
        scopeCurrent();
      const contexts = new Observable<unknown>((subscriber) => {
        // Synchronous first value preserves the existing one-shot request boundary.
        subscriber.next(handle.info());
        const watcher = effect(
          () => {
            const info = handle.info();
            untracked(() => subscriber.next(info));
          },
          { injector: this.injector, manualCleanup: true },
        );
        const auth = this.injector.get(SneatAuthStateService, null);
        let initial = true;
        const authSubscription = auth?.authState.subscribe(() => {
          if (initial) {
            initial = false;
            return;
          }
          subscriber.error(
            new Error(
              'The access context changed during environment discovery.',
            ),
          );
        });
        return () => {
          watcher.destroy();
          authSubscription?.unsubscribe();
        };
      });
      return contexts.pipe(
        distinctUntilChanged(),
        tap(() => onContextChange()),
        switchMap((emittedInfo) =>
          this.contextualEnvironments(selected, current).pipe(
            catchError((error) => {
              // Signal replacement is synchronous; Angular's observing effect is not.
              // Keep observing only when this inner read became obsolete before
              // that effect delivered its replacement. All current-scope errors stay terminal.
              if (current() && handle.info() !== emittedInfo) return EMPTY;
              return throwError(() => error);
            }),
          ),
        ),
      );
    });
  }

  /** One fresh, source-bound read; never routes through ProjectService or owning discovery. */
  contextualEnvironments(
    ref: IProjectRef,
    scopeCurrent: () => boolean = () => true,
  ): Observable<ContextualEnvironmentView> {
    return defer(() => {
      if (!contextualEnvironmentReadRef(ref) || !scopeCurrent())
        throw new Error(
          'Contextual environments require an unqualified native agent project.',
        );
      const selected = { ...ref };
      const generation = this.contextualGeneration;
      const agent = this.injector.get(AgentContextService, null);
      const info = agent?.contextFor(agentBaseUrl(selected.storeId)).info;
      const identity = info?.();
      return this.http
        .get<unknown>(
          buildAgentUrl(selected.storeId, '/projects/project_full'),
          { params: { id: selected.projectId } },
        )
        .pipe(
          map((raw) => {
            if (
              generation !== this.contextualGeneration ||
              !equalProjectRef(ref, selected) ||
              info?.() !== identity ||
              !scopeCurrent()
            )
              throw new Error(
                'The project or access context changed during environment discovery.',
              );
            return contextualEnvironmentView(raw, selected);
          }),
        );
    });
  }

  /** The local agent's own identity endpoint: answers whenever the agent is reachable. */
  agentInfo(ref: IProjectRef): Observable<unknown> {
    return defer(() => this.storeApi.get<unknown>(ref.storeId, '/agent-info'));
  }

  environmentReference(ref: IProjectRef): IProjectRef {
    const wire = this.reference(ref);
    return {
      storeId: wire.storage,
      projectId: wire.project,
      ...(ref.spaceID !== undefined ? { spaceID: ref.spaceID } : {}),
      ...(ref.projectApi !== undefined ? { projectApi: ref.projectApi } : {}),
      ...(ref.branch !== undefined ? { branch: ref.branch } : {}),
    };
  }

  environmentState<T>(ref: IProjectRef): Observable<T> {
    return this.get<T>(ref, 'environments/state', {
      ...(ref.branch !== undefined ? { branch: ref.branch } : {}),
      ...(ref.projectApi !== undefined ? { projectApi: ref.projectApi } : {}),
    });
  }

  publicOvdbConnectionState<T>(
    ref: IProjectRef,
    environment: string,
    database: string,
  ): Observable<T> {
    return this.get<T>(ref, 'connections/public_ovdb_state', {
      environment,
      database,
      ...(ref.branch !== undefined ? { branch: ref.branch } : {}),
      ...(ref.projectApi !== undefined ? { projectApi: ref.projectApi } : {}),
    });
  }

  environmentOperation<T>(
    ref: IProjectRef,
    path: string,
    body: unknown,
  ): Observable<T> {
    return ['github.com', 'github', 'firestore'].includes(ref.storeId)
      ? this.api.post<T>(`datatug/${path}`, body, {
          retryUnauthorizedOnce: false,
        })
      : this.http.post<T>(buildAgentUrl(ref.storeId, `/${path}`), body);
  }

  folder<T>(ref: IProjectRef): Observable<T> {
    return this.get(
      ref,
      'queries/all_queries',
      ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  meaningScope(ref: IProjectRef): SemanticMeaningScope {
    const scope = this.reference(ref);
    const github = ['github', 'github.com'].includes(ref.storeId)
      ? readGithubProjectId(ref.projectId)
      : undefined;
    const branch = ref.branch || (github?.ok ? github.id.ref : undefined);
    return {
      ...scope,
      storage: scope.storage as SemanticMeaningScope['storage'],
      ...(branch ? { branch } : {}),
    };
  }

  meaningsCatalog(ref: IProjectRef): Observable<ProjectMeaningsCatalog> {
    return this.get(ref, 'meanings/catalog', this.discoveryParams(ref));
  }

  /** Ordinary active discovery; the complete catalog remains the detail/write authority. */
  meaningsDiscovery(ref: IProjectRef): Observable<ProjectMeaningsCatalog> {
    return this.get(ref, 'meanings/discovery', this.discoveryParams(ref));
  }

  /** Native active server declarations, read under normal project-read authority. */
  dbServersDiscovery(ref: IProjectRef): Observable<unknown> {
    return this.get(ref, 'dbservers/discovery', this.discoveryParams(ref));
  }

  /** Hosted active native identities only; no connection metadata or archive inventory. */
  dbServersDiscoveryRefs(ref: IProjectRef): Observable<unknown> {
    return defer(() => {
      if (!['github', 'github.com', 'firestore'].includes(ref.storeId))
        throw new Error('Hosted server discovery requires a hosted project.');
      return this.get(
        ref,
        'dbservers/discovery_refs',
        this.discoveryParams(ref),
      );
    });
  }

  private discoveryParams(
    ref: IProjectRef,
  ): Record<string, string> | undefined {
    const branch = this.meaningScope(ref).branch;
    return branch === undefined ? undefined : { branch };
  }

  changeMeaning(
    ref: IProjectRef,
    write: ProjectMeaningWrite,
  ): Observable<ProjectMeaningAck> {
    return defer(() => {
      const body = {
        ...this.reference(ref),
        ...(ref.branch ? { branch: ref.branch } : {}),
        ...write,
      };
      return ['github.com', 'github', 'firestore'].includes(ref.storeId)
        ? this.api.post<ProjectMeaningAck>('datatug/meanings/change', body, {
            retryUnauthorizedOnce: false,
          })
        : this.http.post<ProjectMeaningAck>(
            buildAgentUrl(ref.storeId, '/meanings/change'),
            body,
          );
    });
  }

  lifecycleCatalog(
    ref: IProjectRef,
    archived: boolean,
    context?: ProjectLifecycleContext,
  ): Observable<ProjectLifecycleCatalog> {
    return defer(() => {
      const branch = this.meaningScope(ref).branch;
      return this.get<ProjectLifecycleCatalog>(
        ref,
        'projects/lifecycle/catalog',
        {
          archived: String(archived),
          ...(context?.environment ? { environment: context.environment } : {}),
          ...(branch !== undefined ? { branch } : {}),
          ...(ref.projectApi !== undefined
            ? { projectApi: ref.projectApi }
            : {}),
        },
      );
    });
  }

  lifecycleReview(
    ref: IProjectRef,
    object: ProjectObjectRef,
    context?: { readonly environment?: string },
  ): Observable<ProjectLifecycleReview> {
    return defer(() => {
      const branch = this.meaningScope(ref).branch;
      return this.get<ProjectLifecycleReview>(
        ref,
        'projects/lifecycle/review',
        {
          kind: object.kind,
          id: object.id,
          ...(context?.environment ? { environment: context.environment } : {}),
          ...(branch !== undefined ? { branch } : {}),
          ...(ref.projectApi !== undefined
            ? { projectApi: ref.projectApi }
            : {}),
        },
      );
    });
  }

  lifecycleChange(
    ref: IProjectRef,
    write: ProjectLifecycleWrite,
  ): Observable<ProjectLifecycleAck> {
    return defer(() =>
      this.environmentOperation<ProjectLifecycleAck>(
        ref,
        'projects/lifecycle/change',
        {
          ...this.meaningScope(ref),
          ...(ref.projectApi !== undefined
            ? { projectApi: ref.projectApi }
            : {}),
          ...write,
        },
      ),
    );
  }

  capabilities(ref: IProjectRef): Observable<ProjectQueryCapabilities> {
    return this.get(
      ref,
      'projects/capabilities',
      isLocalProjectRef(ref) && ref.branch ? { branch: ref.branch } : undefined,
    );
  }

  branches(ref: IProjectRef): Observable<ProjectBranches> {
    return this.get(ref, 'projects/branches');
  }

  read(
    ref: IProjectRef,
    id: string,
    branch?: string,
  ): Observable<ProjectQueryRevision> {
    return this.get(ref, 'queries/query_revision', {
      id,
      ...(branch ? { branch } : {}),
    });
  }

  save(
    ref: IProjectRef,
    save: ProjectQuerySave,
  ): Observable<ProjectQueryRevision> {
    try {
      const body = { ...this.reference(ref), ...save };
      return ['github.com', 'github', 'firestore'].includes(ref.storeId)
        ? this.api.post<ProjectQueryRevision>(
            'datatug/queries/save_query',
            body,
          )
        : this.http.post<ProjectQueryRevision>(
            buildAgentUrl(ref.storeId, '/queries/save_query'),
            body,
          );
    } catch (error) {
      return throwError(() => error);
    }
  }

  create(request: CreateGithubProject): Observable<CreatedGithubProject> {
    return this.api.post<CreatedGithubProject>(
      'datatug/projects/create_project',
      request,
      { params: { store: 'github.com' } },
    );
  }

  createStatus(
    request: GithubProjectCreateStatusRequest,
  ): Observable<GithubProjectCreateStatus> {
    return this.api.get<GithubProjectCreateStatus>(
      'datatug/projects/create_project/status',
      new HttpParams({ fromObject: { ...request, store: 'github.com' } }),
    );
  }

  pendingGithubProjectSetups(): Observable<PendingGithubProjectSetupsResponse> {
    return this.api.get<PendingGithubProjectSetupsResponse>(
      'datatug/github/projects/pending-setups',
    );
  }

  reportGithubReauthorizationRequired(
    ref: IProjectRef,
    requiredScopes: readonly ('repo' | 'workflow')[],
    reason: GithubReauthorizationReason,
    attempt: GithubAuthorizationAttempt,
  ): void {
    if (
      attempt.authGeneration !== this.authGeneration ||
      !equalProjectRef(attempt.ref, ref)
    )
      return;
    this.deniedReads.next(ref);
    this.reportGithubRequired({
      ref,
      requiredScopes,
      reason,
      operation: attempt.operation,
      requestID: attempt.requestID,
    });
  }
  beginGithubSetupCheck(
    ref: IProjectRef,
    operationID: string,
    kind: 'status' | 'create',
  ): GithubAuthorizationAttempt {
    return {
      ref,
      operation: `setup:${kind}:${operationID}`,
      requestID: this.githubState.beginRequest(),
      authGeneration: this.authGeneration,
    };
  }
  resolveGithubSetupCheck(attempt: GithubAuthorizationAttempt): void {
    if (attempt.authGeneration === this.authGeneration)
      this.reportGithubResolved(attempt);
  }
  private reportGithubRequired(
    request: GithubReauthorizationRequest & {
      operation: string;
      requestID: number;
    },
  ): void {
    this.githubState.record({ ...request, resolved: false });
    this.githubReauthorization.next(request);
  }
  private reportGithubResolved(request: {
    ref: IProjectRef;
    operation: string;
    requestID: number;
  }): void {
    this.githubState.record({
      ...request,
      requiredScopes: [],
      reason: 'access_denied',
      resolved: true,
    });
    this.githubRecovery.next(request);
  }
}

function apiErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const value = error as {
    code?: unknown;
    error?: { code?: unknown; error?: { code?: unknown } };
  };
  const code = value.error?.error?.code ?? value.error?.code ?? value.code;
  return typeof code === 'string' ? code : undefined;
}

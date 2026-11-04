import { Injectable, Injector, inject } from '@angular/core';
import { ISneatUserState, SneatAuthStateService } from '@sneat/auth-core';
import {
  Observable,
  Subject,
  catchError,
  finalize,
  map,
  of,
  shareReplay,
  startWith,
  switchMap,
  tap,
  throwError,
  defer,
  filter,
  merge,
  timer,
} from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
  projectRefToString,
} from '../../core/project-context';
import { IProjectSummary } from '../../models/definition/project';
import { ProjectQueryApiService } from './project-query-api.service';
import type { ContextualEnvironmentView } from './contextual-environments';
import { projectSummaryProjection } from './project-summary-projection';

/**
 * Where a project summary read stands. `pending` is every state before an answer (auth not settled, read in flight);
 * `failed` is a settled "no summary": the backend read was refused or failed, the project has no readable document,
 * or no answer came within `SUMMARY_READ_TIMEOUT_MS`. Only `failed` may be shown as an error.
 */
export type ProjectSummaryStatus =
  | { readonly status: 'pending' }
  | { readonly status: 'ready'; readonly summary: IProjectSummary }
  | { readonly status: 'failed' }
  | {
      readonly status: 'contextual';
      readonly projectId: string;
      readonly view: ContextualEnvironmentView;
    };

const PENDING: ProjectSummaryStatus = { status: 'pending' };
const FAILED: ProjectSummaryStatus = { status: 'failed' };

/** How long an authenticated summary read may take to answer before it counts as failed. */
export const SUMMARY_READ_TIMEOUT_MS = 20_000;

/**
 * The read's answers, plus `failed` if none has come within `SUMMARY_READ_TIMEOUT_MS`. The read keeps listening, so
 * a summary that arrives later still becomes `ready`.
 */
function failedAfterTimeout(
  read$: Observable<ProjectSummaryStatus>,
): Observable<ProjectSummaryStatus> {
  return defer(() => {
    let answered = false;
    return merge(
      read$.pipe(tap(() => (answered = true))),
      timer(SUMMARY_READ_TIMEOUT_MS).pipe(
        filter(() => !answered),
        map((): ProjectSummaryStatus => FAILED),
      ),
    );
  });
}

/**
 * Backend-authorized metadata only: no raw Firestore fallback or cached permission decision. A same-user token
 * refresh keeps the held summary and quietly re-checks it, while an account/provider change, a sign-out and an
 * explicit grant invalidation clear it immediately.
 */
@Injectable({ providedIn: 'root' })
export class SharedProjectSummaryService {
  private readonly auth = inject(SneatAuthStateService);
  private readonly invalidations = new Subject<string>();
  private readonly injector = inject(Injector);
  private readonly watches = new Map<
    string,
    Observable<ProjectSummaryStatus>
  >();

  watch(ref: IProjectRef): Observable<IProjectSummary | undefined> {
    return this.watchStatus(ref).pipe(
      map((state) => (state.status === 'ready' ? state.summary : undefined)),
    );
  }

  /**
   * The summary with its status. Auth states that are not yet an authenticated user (authenticating, a user with no
   * token yet, signed out) are `pending`, never `failed`: failure is reported only by a read that was made and did
   * not produce a summary.
   */
  watchStatus(ref: IProjectRef): Observable<ProjectSummaryStatus> {
    if (!isSharedProjectRef(ref))
      return throwError(() => new Error('Invalid shared project reference'));
    const frozenRef = Object.freeze({ ...ref });
    const key = projectRefToString(frozenRef);
    if (!key)
      return throwError(() => new Error('Invalid shared project reference'));
    let watch = this.watches.get(key);
    if (!watch) {
      watch = defer(() => {
        // The summary this watch last delivered, and for whom, plus the user whose authenticated read is live.
        // Firebase refreshes an ID token by re-emitting the auth state for the same user (`onIdTokenChanged`:
        // authenticating, then authenticated with the new token). The not-yet-authenticated state is dropped before
        // the switchMap, so the live read carries on and an open page keeps its summary (and admission, and unsaved
        // work). On the new token the backend summary is re-read, silently, so a revoked grant shows at refresh time.
        // A missing user, another user, another provider, or a failed read drops it at once.
        let held: { user: string; summary: IProjectSummary } | undefined;
        let reading: string | undefined;
        let current:
          { state: ISneatUserState; user: string | undefined } | undefined;
        return merge(
          this.auth.authState.pipe(
            map((state) => {
              const uid = state.user?.uid;
              const user = uid
                ? JSON.stringify([
                    uid,
                    (state.user as { providerId?: string }).providerId ?? '',
                  ])
                : undefined;
              return { kind: 'auth' as const, state, user };
            }),
          ),
          this.invalidations.pipe(
            filter((changed) => changed === key),
            map(() => ({ kind: 'invalidate' as const })),
          ),
        ).pipe(
          tap((event) => {
            if (event.kind === 'auth')
              current = { state: event.state, user: event.user };
          }),
          filter((event) => {
            if (event.kind === 'invalidate') return true;
            const { state, user } = event;
            if (!user || user !== reading) return true;
            // Same user as the live read: a token refresh in progress.
            if (state.status !== 'authenticated') return false;
            // A new token. A read with no summary yet (or a failed one) is read again, and a held backend summary is
            // re-checked.
            return true;
          }),
          // Every other session/auth transition cancels old delivery and clears its replay, even for the same UID.
          switchMap((event) => {
            if (event.kind === 'invalidate') {
              // A grant-context change must never leave a previously delivered summary on screen.
              held = undefined;
              reading = undefined;
              const auth = current;
              if (!auth || auth.state.status !== 'authenticated' || !auth.user)
                return of(PENDING);
              reading = auth.user;
              return this.backendSummary(frozenRef).pipe(startWith(PENDING));
            }
            const { state, user } = event;
            const recheck =
              state.status === 'authenticated' && !!user && held?.user === user;
            // The kept path keeps the held summary until the re-check answers, so another same-user token (a forced
            // refresh after a 401, a credential link) during the re-check only restarts the quiet re-check.
            if (!recheck) held = undefined;
            if (state.status !== 'authenticated' || !user) {
              reading = undefined;
              return of(PENDING);
            }
            reading = user;
            const previous = recheck
              ? JSON.stringify(held?.summary)
              : undefined;
            const timed$ = failedAfterTimeout(
              // Every read uses the current backend role/admission policy. Failure never downgrades to raw rules
              // access.
              this.backendSummary(frozenRef),
            ).pipe(
              tap((result) => {
                held =
                  result.status === 'ready'
                    ? { user, summary: result.summary }
                    : undefined;
              }),
            );
            if (!recheck) return timed$.pipe(startWith(PENDING));
            // The kept path: the held summary stays the current value while it is re-checked (no pending), and an
            // unchanged answer emits nothing; a changed or refused one does.
            return timed$.pipe(
              filter(
                (result) =>
                  result.status !== 'ready' ||
                  JSON.stringify(result.summary) !== previous,
              ),
            );
          }),
        );
      }).pipe(
        finalize(() => {
          if (this.watches.get(key) === watch) this.watches.delete(key);
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.watches.set(key, watch);
    }
    return watch;
  }

  /** Mutations must clear all currently held summaries before checking changed grant authority. */
  invalidate(ref: IProjectRef): void {
    const key = projectRefToString(ref);
    if (key) this.invalidations.next(key);
  }

  private backendSummary(ref: IProjectRef): Observable<ProjectSummaryStatus> {
    return this.injector
      .get(ProjectQueryApiService)
      .summary(ref)
      .pipe(
        map((summary): ProjectSummaryStatus => {
          const projected = projectSummaryProjection(ref.projectId, summary);
          return projected ? { status: 'ready', summary: projected } : FAILED;
        }),
        catchError(() => of(FAILED)),
      );
  }
}

import { Injectable, Injector, inject } from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  Observable,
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
import {
  IProjectSummary,
  readProjectCloneSource,
} from '../../models/definition/project';
import { DatatugStoreFirestoreService } from '../repo/datatug-store.service.firestore';
import { ProjectQueryApiService } from './project-query-api.service';

/**
 * Where a project summary read stands. `pending` is every state before an answer (auth not settled, read in flight);
 * `failed` is a settled "no summary": the backend read was refused or failed, the project has no readable document,
 * or no answer came within `SUMMARY_READ_TIMEOUT_MS`. Only `failed` may be shown as an error.
 */
export type ProjectSummaryStatus =
  | { readonly status: 'pending' }
  | { readonly status: 'ready'; readonly summary: IProjectSummary }
  | { readonly status: 'failed' };

const PENDING: ProjectSummaryStatus = { status: 'pending' };
const FAILED: ProjectSummaryStatus = { status: 'failed' };

/** Which read produced a summary: the Firestore rules read (a live listener) or the backend's one-shot `project_summary`. */
type SummarySource = 'rules' | 'backend';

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

/** Rules-gated metadata only. Read success grants no mutation, execution or paid entitlement. */
@Injectable({ providedIn: 'root' })
export class SharedProjectSummaryService {
  private readonly auth = inject(SneatAuthStateService);
  private readonly store = inject(DatatugStoreFirestoreService);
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
        // The summary this watch last delivered, for whom and from which read, and the user whose authenticated read
        // is live. Firebase refreshes an ID token by re-emitting the auth state for the same user
        // (`onIdTokenChanged`: authenticating, then authenticated with the new token). The not-yet-authenticated state
        // is dropped before the switchMap, so the live read carries on and an open page keeps its summary (and
        // admission, and unsaved work). On the new token a Firestore listener simply carries on; a summary from the
        // backend's one-shot `project_summary` is read again, silently, so a revoked access shows at refresh time. A
        // missing user, another user, or a failed read drops it at once.
        let held:
          | { user: string; summary: IProjectSummary; source: SummarySource }
          | undefined;
        let reading: string | undefined;
        return this.auth.authState.pipe(
          map((state) => {
            const uid = state.user?.uid;
            return {
              state,
              user: uid
                ? JSON.stringify([
                    uid,
                    (state.user as { providerId?: string }).providerId ?? '',
                  ])
                : undefined,
            };
          }),
          filter(({ state, user }) => {
            if (!user || user !== reading) return true;
            // Same user as the live read: a token refresh in progress.
            if (state.status !== 'authenticated') return false;
            // A new token. A read with no summary yet (or a failed one) is read again; a held backend summary is
            // re-checked; a held Firestore listener carries on.
            return held?.user !== user || held.source === 'backend';
          }),
          // Every other session/auth transition cancels old delivery and clears its replay, even for the same UID.
          switchMap(({ state, user }) => {
            const recheck =
              state.status === 'authenticated' &&
              !!user &&
              held?.user === user &&
              held.source === 'backend'
                ? held
                : undefined;
            // The kept path keeps the held summary until the re-check answers, so another same-user token (a forced
            // refresh after a 401, a credential link) during the re-check only restarts the quiet re-check.
            if (!recheck) held = undefined;
            if (state.status !== 'authenticated' || !user) {
              reading = undefined;
              return of(PENDING);
            }
            reading = user;
            let source: SummarySource = 'rules';
            const backend$ = this.backendSummary(frozenRef).pipe(
              tap(() => (source = 'backend')),
            );
            const read$: Observable<ProjectSummaryStatus> = recheck
              ? backend$
              : this.store.getSharedProjectSummary(frozenRef).pipe(
                  map((summary): ProjectSummaryStatus =>
                    summary ? { status: 'ready', summary } : FAILED,
                  ),
                  // A private DataTug Cloud project is not rules-readable metadata: its owner reads it through the
                  // backend's project_summary instead (first-cloud-project-endpoints REQ private-owner-authority).
                  catchError(() => backend$),
                );
            const timed$ = failedAfterTimeout(read$).pipe(
              tap((result) => {
                held =
                  result.status === 'ready'
                    ? { user, summary: result.summary, source }
                    : undefined;
              }),
            );
            if (!recheck) return timed$.pipe(startWith(PENDING));
            // The kept path: the held summary stays the current value while it is re-checked (no pending), and an
            // unchanged answer emits nothing; a changed or refused one does.
            const previous = JSON.stringify(recheck.summary);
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

  private backendSummary(ref: IProjectRef): Observable<ProjectSummaryStatus> {
    return this.injector
      .get(ProjectQueryApiService)
      .summary(ref)
      .pipe(
        map((summary): ProjectSummaryStatus =>
          summary && typeof summary.title === 'string'
            ? {
                status: 'ready',
                summary: {
                  id: ref.projectId,
                  title: summary.title,
                  access: summary.access,
                  ...(readProjectCloneSource(summary.cloneSource)
                    ? {
                        cloneSource: readProjectCloneSource(
                          summary.cloneSource,
                        ),
                      }
                    : {}),
                  ...(summary.dedicatedSpace === true
                    ? { dedicatedSpace: true }
                    : {}),
                },
              }
            : FAILED,
        ),
        catchError(() => of(FAILED)),
      );
  }
}

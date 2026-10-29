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
  timeout,
} from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
  projectRefToString,
} from '../../core/project-context';
import { IProjectSummary } from '../../models/definition/project';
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

/** How long an authenticated summary read may take to answer before it counts as failed. */
export const SUMMARY_READ_TIMEOUT_MS = 20_000;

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
      // The summary this watch last delivered, and for whom. A re-emitted auth state for the same user (a token
      // refresh) keeps it, so an open page does not lose its admission every hour; any other user, a signed-out
      // or not yet authenticated state, or a failed read drops it at once.
      let held: { user: string; summary: IProjectSummary } | undefined;
      watch = this.auth.authState.pipe(
        // Every session/auth transition cancels old delivery and clears its replay, even for the same UID.
        switchMap((state) => {
          const uid = state.status === 'authenticated' && state.user?.uid;
          if (!uid) {
            held = undefined;
            return of(PENDING);
          }
          const user = JSON.stringify([
            uid,
            (state.user as { providerId?: string }).providerId ?? '',
          ]);
          const kept = held?.user === user;
          if (!kept) held = undefined;
          const read$: Observable<ProjectSummaryStatus> = this.store
            .getSharedProjectSummary(frozenRef)
            .pipe(
              map((summary): ProjectSummaryStatus =>
                summary ? { status: 'ready', summary } : FAILED,
              ),
              // A private DataTug Cloud project is not rules-readable metadata: its owner reads it through the
              // backend's project_summary instead (first-cloud-project-endpoints REQ private-owner-authority).
              catchError(() => this.backendSummary(frozenRef)),
              timeout({
                first: SUMMARY_READ_TIMEOUT_MS,
                with: () => of(FAILED),
              }),
              tap((result) => {
                held =
                  result.status === 'ready'
                    ? { user, summary: result.summary }
                    : undefined;
              }),
            );
          // The held summary stays the current value until the new read answers; nothing is emitted for it.
          return kept ? read$ : read$.pipe(startWith(PENDING));
        }),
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

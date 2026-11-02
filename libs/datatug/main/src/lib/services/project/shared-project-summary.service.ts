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
  Subject,
  combineLatest,
} from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
  projectRefToString,
} from '../../core/project-context';
import { IProjectSummary } from '../../models/definition/project';
import { ProjectQueryApiService } from './project-query-api.service';
import { projectSummaryProjection } from './project-summary-projection';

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

/** Backend-authorized metadata only; no raw Firestore fallback or cached permission decision. */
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
      watch = combineLatest([
        this.auth.authState,
        this.invalidations.pipe(
          filter((changed) => changed === key),
          startWith(key),
        ),
      ]).pipe(
        switchMap(([state]) => {
          if (state.status !== 'authenticated' || !state.user?.uid)
            return of(PENDING);
          // Every read uses the current backend role/admission policy. Failure never downgrades to raw rules access.
          return failedAfterTimeout(this.backendSummary(frozenRef)).pipe(
            startWith(PENDING),
          );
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

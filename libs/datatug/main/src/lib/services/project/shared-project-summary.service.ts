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
  throwError,
} from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
  projectRefToString,
} from '../../core/project-context';
import { IProjectSummary } from '../../models/definition/project';
import { DatatugStoreFirestoreService } from '../repo/datatug-store.service.firestore';
import { ProjectQueryApiService } from './project-query-api.service';

/** Rules-gated metadata only. Read success grants no mutation, execution or paid entitlement. */
@Injectable({ providedIn: 'root' })
export class SharedProjectSummaryService {
  private readonly auth = inject(SneatAuthStateService);
  private readonly store = inject(DatatugStoreFirestoreService);
  private readonly injector = inject(Injector);
  private readonly watches = new Map<
    string,
    Observable<IProjectSummary | undefined>
  >();

  watch(ref: IProjectRef): Observable<IProjectSummary | undefined> {
    if (!isSharedProjectRef(ref))
      return throwError(() => new Error('Invalid shared project reference'));
    const frozenRef = Object.freeze({ ...ref });
    const key = projectRefToString(frozenRef);
    if (!key)
      return throwError(() => new Error('Invalid shared project reference'));
    let watch = this.watches.get(key);
    if (!watch) {
      watch = this.auth.authState.pipe(
        // Every session/auth transition cancels old delivery and clears its replay, even for the same UID.
        switchMap((state) =>
          state.status === 'authenticated' && state.user?.uid
            ? this.store.getSharedProjectSummary(frozenRef).pipe(
                startWith(undefined),
                // A private DataTug Cloud project is not rules-readable metadata: its owner reads it through the
                // backend's project_summary instead (first-cloud-project-endpoints REQ private-owner-authority).
                catchError(() => this.backendSummary(frozenRef)),
              )
            : of(undefined),
        ),
        finalize(() => {
          if (this.watches.get(key) === watch) this.watches.delete(key);
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.watches.set(key, watch);
    }
    return watch;
  }

  private backendSummary(ref: IProjectRef): Observable<IProjectSummary | undefined> {
    return this.injector
      .get(ProjectQueryApiService)
      .summary(ref)
      .pipe(
        map((summary) =>
          summary && typeof summary.title === 'string'
            ? {
                id: ref.projectId,
                title: summary.title,
                access: summary.access,
                ...(summary.dedicatedSpace === true
                  ? { dedicatedSpace: true }
                  : {}),
              }
            : undefined,
        ),
        catchError(() => of(undefined)),
      );
  }
}

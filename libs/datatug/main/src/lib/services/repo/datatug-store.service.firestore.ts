import { IProjectRef, isSharedProjectRef } from '../../core/project-context';
import { IProjectSummary } from '../../models/definition/project';
import { IDatatugStoreService } from './datatug-store.service.interface';
import { Observable, throwError } from 'rxjs';
import { DocumentReference, doc, Firestore } from 'firebase/firestore';
import { map } from 'rxjs/operators';
import { Injectable, Injector, inject } from '@angular/core';
import { docData, docSnapshots } from './firestore-observables';
import { ProjectQueryApiService } from '../project/project-query-api.service';
import { projectSummaryProjection } from '../project/project-summary-projection';

/**
 * Collection the DataTug cloud backend writes projects to
 * (`ext/datatug/projects/{projectID}` — see `datatug/backend`'s
 * `models4datatug.ProjectsCollection`).
 */
export const FIRESTORE_PROJECTS_COLLECTION = 'ext/datatug/projects';

// `providedIn: 'root'` — needed so `DatatugStoreServiceFactory` (also
// root-provided) can resolve this dependency regardless of which route
// requested it.
@Injectable({ providedIn: 'root' })
export class DatatugStoreFirestoreService implements IDatatugStoreService {
  private readonly db = inject(Firestore);
  private readonly injector = inject(Injector);

  /**
   * Watches the project record the cloud backend writes. It carries the
   * project's own metadata (title, access, userIDs, created); boards, entities
   * and environments are separate documents, so a fresh project legitimately
   * has none. A record that does not exist (or is not readable under the
   * user's Firestore rules) yields `undefined` — the pages treat that as
   * "no such project" rather than as a failure.
   */
  getProjectSummary(
    projectId: string,
  ): Observable<IProjectSummary | undefined> {
    if (!projectId) {
      return throwError(() => 'projectId is a required parameter');
    }
    // `doc(firestore, collection, id)` is typed as DocumentData; the cast gives
    // docData the record type without changing what is read.
    const projectDoc = doc(
      this.db,
      FIRESTORE_PROJECTS_COLLECTION,
      projectId,
    ) as DocumentReference<IProjectSummary>;
    return docData<IProjectSummary>(projectDoc).pipe(
      map((project) => (project ? { ...project, id: projectId } : undefined)),
    );
  }

  /** All Space-backed metadata uses current backend authority; never fall back to raw document rules. */
  getSharedProjectSummary(
    ref: IProjectRef,
  ): Observable<IProjectSummary | undefined> {
    if (!isSharedProjectRef(ref))
      return throwError(() => new Error('Invalid shared project reference'));
    return this.injector
      .get(ProjectQueryApiService)
      .summary({ ...ref })
      .pipe(map((project) => projectSummaryProjection(ref.projectId, project)));
  }

  watchProjectItem<T>(
    projectId: string,
    path?: string,
  ): Observable<T | null | undefined> {
    if (path && !path.startsWith('/')) {
      return throwError(() => 'path should start with a "/", got: ' + path);
    }
    path = `${FIRESTORE_PROJECTS_COLLECTION}/${projectId}${path || ''}`;
    const d = doc(this.db, path);

    return docSnapshots(d).pipe(
      map((changes) => {
        if (!changes.exists()) {
          return null;
        }
        return changes.data() as unknown as T;
      }),
    );
  }
}

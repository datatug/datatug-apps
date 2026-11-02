import { IProjectRef, isSharedProjectRef } from '../../core/project-context';
import {
  IProjectSummary,
  readProjectCloneSource,
} from '../../models/definition/project';
import { IDatatugStoreService } from './datatug-store.service.interface';
import { Observable, throwError } from 'rxjs';
import { DocumentReference, doc, Firestore } from 'firebase/firestore';
import { map } from 'rxjs/operators';
import { Injectable, inject } from '@angular/core';
import { docData, docSnapshots } from './firestore-observables';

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

  /** Reads only the metadata DTO written by NewSharedProjectRecord. Rules decide access. */
  getSharedProjectSummary(
    ref: IProjectRef,
  ): Observable<IProjectSummary | undefined> {
    if (!isSharedProjectRef(ref))
      return throwError(() => new Error('Invalid shared project reference'));
    const { spaceID, projectId } = ref;
    const projectDoc = doc(
      this.db,
      `spaces/${spaceID}/ext/datatug/projects/${projectId}`,
    ) as DocumentReference<IProjectSummary>;
    return docData<IProjectSummary>(projectDoc).pipe(
      map((project) => {
        if (!project) return undefined;
        if (typeof project.title !== 'string' || project.access !== 'protected')
          throw new Error('Invalid shared project metadata');
        // Preserve the manifest descriptor, never operational credentials or
        // private ownership lists. Watch validates the endpoint before use.
        const coordination = project.coordination;
        if (
          coordination &&
          (typeof coordination.endpoint !== 'string' ||
            typeof coordination.namespace !== 'string' ||
            !coordination.namespace.trim())
        )
          throw new Error('Invalid project coordinator metadata');
        return {
          id: projectId,
          title: project.title,
          access: project.access,
          ...(readProjectCloneSource(project.cloneSource)
            ? { cloneSource: readProjectCloneSource(project.cloneSource) }
            : {}),
          ...(project.dedicatedSpace === true ? { dedicatedSpace: true } : {}),
          ...(coordination
            ? {
                coordination: {
                  endpoint: coordination.endpoint,
                  namespace: coordination.namespace,
                },
              }
            : {}),
        };
      }),
    );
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

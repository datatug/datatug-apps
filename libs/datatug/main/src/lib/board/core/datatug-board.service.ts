import { IProjectRef, isLocalProjectRef } from '../../core/project-context';
import { StoreApiService } from '../../services/repo/store-api.service';
import { Injectable, inject } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { map } from 'rxjs/operators';
import { STORE_ID_GITHUB_COM, STORE_TYPE_GITHUB } from '@sneat/core';
import { isSharedProjectRef } from '../../core/project-context';
import { Board } from '@datatug/board-models';
import { CreateNamedRequest } from '../../dto/requests';
import { IProjBoard } from '../../models/definition/project';
import { GithubProjectReaderService } from '../../services/repo/github/github-project-reader.service';
import { GITHUB_READ_ONLY_MESSAGE } from '../../services/repo/store-api.service';

const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

// `providedIn: 'root'` for the same reason DatatugNavService is (see the comment
// there): `DatatugFolderComponent` injects this service directly without importing
// `DatatugBoardCoreModule`, so a module-scoped-only provider threw `NG0201: No
// provider found for _DatatugBoardService` on any page that renders a folder list —
// including the project overview page, which crashed entirely (blocking journey e2e
// J1, discovered wiring stream S9b's semantic-foundation integration). Kept in
// `DatatugBoardCoreModule.providers` too; that's harmless (same class), matching the
// existing `DatatugNavService` precedent.
@Injectable({ providedIn: 'root' })
export class DatatugBoardService {
  private readonly store = inject(StoreApiService);
  private readonly githubReader = inject(GithubProjectReaderService);

  getBoard(
    storeId: string,
    project: string,
    boardId: string,
  ): Observable<Board> {
    if (!boardId) {
      return throwError(
        () => 'required parameter "boardId" has not been provided',
      );
    }
    if (!storeId) {
      return throwError(
        () => 'required parameter "store" has not been provided',
      );
    }
    if (!project) {
      return throwError(
        () => 'required parameter "project" has not been provided',
      );
    }
    if (project === 'undefined') {
      return throwError(
        () => 'required parameter "project" has "undefined" string value',
      );
    }
    // GitHub-store: `boards/<id>/board.json` read directly off the repo —
    // every other store (`agent`/`firestore`) has no working board-read
    // route yet (this method's own pre-existing "not implemented" below;
    // see `agent-url.ts`'s client-call table: `/boards/board` is
    // registered server-side but this class never actually called it).
    if (isGithubStoreId(storeId)) {
      return this.githubReader
        .getBoard(project, boardId)
        .pipe(map((b) => b as unknown as Board));
    }
    return throwError(() => `not implemented ${project} ${storeId} ${boardId}`);
    // return this.repoProviderService.get(storeId, '/boards/board', {params: {id: boardId, project}});
  }

  createNewBoard(request: CreateNamedRequest): Observable<IProjBoard> {
    const { projectRef } = request;
    if (isSharedProjectRef(projectRef))
      return throwError(
        () =>
          new Error(
            'Open Boards and choose an environment to create a hosted board.',
          ),
      );
    if (isGithubStoreId(projectRef.storeId)) {
      return throwError(() => new Error(GITHUB_READ_ONLY_MESSAGE));
    }
    if (!isLocalProjectRef(projectRef) || (projectRef.projectApi && (projectRef.projectApi !== 'local' || !projectRef.branch))) return throwError(() => new Error('Board creation requires an editable local project.'));
    return this.store.post<IProjBoard>(projectRef.storeId, '/boards/create_board', { title: request.name, folder: '~' }, {params: { storage: 'local', project: projectRef.projectId, ...(projectRef.branch ? {branch: projectRef.branch} : {}) }});
    // return this.repoProviderService.post<IProjBoard>(projectRef.storeId, '/datatug/boards/create_board', {title}, {params: {project: projectRef.projectId}});
  }
  deleteBoard(ref: IProjectRef, id: string): Observable<void> {
    if (!isLocalProjectRef(ref) || ref.projectApi || ref.branch || !id)
      return throwError(() => new Error('Board deletion requires an editable local project.'));
    return this.store.delete<void>(ref.storeId, '/boards/delete_board', {params: {project: ref.projectId, id}});
  }

}

import { ProjectItemVisibilityService } from '../project/lifecycle/project-item-visibility.service';
import { validateQueryComparison } from './query-comparison';
import { DevicePersonalQueries, isDevicePersonalQuery } from './device-personal-queries';
import {
  ProjectQueryApiService,
  type ProjectQuerySave,
} from '../services/project/project-query-api.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  fromProjectQueryWire,
  type ProjectQueryRevision,
} from './project-query-contract';
import { Injectable, Injector, inject } from '@angular/core';
import { Observable, throwError, of, switchMap, startWith, from, tap } from 'rxjs';
import { map } from 'rxjs/operators';
import { STORE_ID_GITHUB_COM, STORE_TYPE_GITHUB } from '@sneat/core';
import { IProjectRef, isSharedProjectRef, isLocalProjectRef } from '../core/project-context';
import { StoreApiService } from '../services/repo/store-api.service';
import { IParameterDef } from '../models/definition/parameter';
import { IRecordsetDef } from '../models/definition/recordset';
import {
  IHttpQueryRequest,
  IQueryDef,
  IQueryFolder,
  IQueryRequest,
  IQueryTarget,
  ITextQueryRequest,
  QueryType,
} from '../models/definition/query-def';
import { ProjectItemService } from '../services/repo/project-item-service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { QUERY_PROJ_ITEM_SERVICE } from './queries.service.token';

export const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

/**
 * Shown (via `QueriesTabComponent`'s own friendly-notice handling, the same
 * pattern `GITHUB_DBSERVER_DETAIL_MESSAGE`/`isGithubReadOnlyError` establish
 * in `db-server.service.ts`/`dbserver-page.component.ts`) instead of ever
 * listing the SHARED `queries/` tree for the "Personal" tab of a GitHub-store
 * project.
 *
 * datatug-core's own project-item layout (`pkg/datatug/proj_item.go`,
 * `RootSharedFolderName = "~"` / `RootUserFolderPrefix = "user:"`) puts
 * personal queries under a per-USER root folder (`user:<userID>`), a
 * sibling of the shared `"~"` root — never a path inside `queries/` a
 * GitHub-store project's read-only, unauthenticated `contents`/raw-file
 * reads (`GithubProjectReaderService.getQueriesFolder()`) could ever
 * resolve, since that read has no notion of "current user" to pick a
 * `user:<userID>` folder for in the first place — only a live DataTug agent
 * (which knows who is signed in) can. Before this fix, `getQueriesFolder()`
 * ignored `rootFolder` entirely for a GitHub-store project (queries.service.ts's
 * own doc comment above already conceded the reader "always returns the FULL
 * recursive tree", i.e. the SHARED one), so the "Personal" tab silently
 * showed the exact same shared folder tree as "Shared" — confirmed live
 * against the real demo project (S163, founder-reported follow-up).
 */
/** Why the Queries list offers no New query / New folder / Delete for a project read straight from GitHub. */
export const GITHUB_READ_ONLY_QUERIES_MESSAGE =
  'This project is browsed read-only from GitHub — adding or changing queries needs a DataTug agent. Clone the repo and run `datatug serve --project <path>` to edit them.';

/** True for a project read straight from GitHub by the in-browser reader (no agent, no cloud API): it cannot be written. */
export const isGithubReadOnlyProject = (ref: IProjectRef | undefined): boolean =>
  !!ref && isGithubStoreId(ref.storeId) && !ref.projectApi && ref.spaceID === undefined;

export const GITHUB_PERSONAL_QUERIES_MESSAGE =
  'This project is browsed read-only from GitHub — personal queries need a DataTug agent. Clone the repo and run `datatug serve --project <path>` to see them.';

/**
 * Shown (same `QueriesTabComponent` friendly-notice mechanism as
 * `GITHUB_PERSONAL_QUERIES_MESSAGE` above) when an agent-backed store (not
 * GitHub, not DataTug Cloud/Firestore) answers a `root=personal` request
 * with the SHARED tree instead — the one unambiguous signal datatug-cli's
 * own api-contract.md (PR #55) gives for "this agent predates v0.24.0 and
 * doesn't know `root` at all": an old agent ignores an unrecognized query
 * param and returns `all_queries`' pre-v0.24.0 shared-tree response, whose
 * top-level `id` is always the literal `"~"` (`datatug.RootSharedFolderName`)
 * — never `"user:<principalId>"`, which is what a v0.24.0+ agent's real
 * personal root (supported, just possibly empty) always carries instead.
 * The client must never infer "no personal support" from the REQUEST (it
 * has no version-negotiation any other way) — only from this exact response
 * shape — so `getQueriesFolder()` below only ever raises this for the
 * `root === 'personal'` case, and only once the response has actually come
 * back with `id === '~'`.
 *
 * Wording is a lead assumption (S174) — no founder-approved copy exists yet
 * for this exact case; kept as a single exported constant (this file's own
 * established pattern) so it is easy to revise in one place later.
 */
export const AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE =
  'This DataTug agent does not support personal queries yet — upgrade datatug-cli to v0.24.0 or newer.';

/**
 * The shape datatug-cli's GET /queries/all_queries and /queries/get_query
 * actually put on the wire — flat, matching datatug-core's own
 * `datatug.QueryDef` JSON tags (`type`, `text`) — NOT `IQueryDef`'s nested
 * `request: {queryType, text}` client-side shape. Verified live against a
 * real agent (both endpoints, project_full's embedded queries too — every
 * server response for a query item is this same flat shape). Distinct from
 * `IQueryDef` deliberately, so a mismatch between what the server sends and
 * what this file adapts it to is a compile error, not a silent runtime
 * `undefined.queryType`.
 */
interface IWireQueryItem {
  readonly comparison?: IQueryDef['comparison'];
  readonly createdAt?: string;
  id: string;
  title?: string;
  type: string;
  text?: string;
  /** How a TugQL body is written; unset when the server does not say (then sniffed). */
  representation?: 'text' | 'yaml';
  draft?: boolean;
  connectionId?: string;
  parameters?: IParameterDef[];
  relationshipBindings?: IQueryDef['relationshipBindings'];
  dbModel?: string;
  targets?: IQueryTarget[];
  recordsets?: IRecordsetDef[];
  federation?: IQueryDef['federation'];
}

interface IWireQueryFolder {
  id: string;
  title?: string;
  folders?: IWireQueryFolder[];
  items?: IWireQueryItem[];
}

/**
 * Adapts one flat wire query item into `IQueryDef`'s nested `request` shape
 * — the same translation `query-editor-state-service.ts`'s own
 * `findQueryInProjectFull()` already does for its `project_full` fallback
 * path (this is the same server, the same flat shape, just reached through
 * `all_queries`/`get_query` instead). `text` is absent from `all_queries`'
 * own response (`loadModuleQueries`, datatug-cli, deliberately never reads
 * a query's SQL/TugQL/HTTP body — only `get_query` does, via
 * `store.LoadQuery`), so the folder-list view's inline SQL preview
 * (`queries-tab.component.html`'s `sneat-datatug-sql`) renders empty for a
 * query reached that way; the query PAGE (opened via `get_query`) always
 * has the real text.
 */
function toQueryRequest(
  type: string,
  text: string | undefined,
  representation?: 'text' | 'yaml',
): IQueryRequest {
  if (type === QueryType.HTTP) {
    const httpRequest: IHttpQueryRequest = {
      queryType: QueryType.HTTP,
      url: text ?? '',
      method: 'GET',
    };
    return httpRequest;
  }
  // SQL and TugQL alike: the list/query-page views only ever branch on
  // `queryType === 'SQL'` for the inline-SQL-preview panel
  // (queries-tab.component.html) — a TugQL query's `text` is its own YAML
  // body, harmlessly unused by that branch.
  return {
    queryType: type as QueryType,
    text: text ?? '',
    ...(representation ? { representation } : {}),
  } as ITextQueryRequest;
}

function toQueryDef(item: IWireQueryItem): IQueryDef {
  const { type, text, representation, ...rest } = item;
  const query = { ...rest, request: toQueryRequest(type, text, representation) };
  validateQueryComparison(query);
  return query;
}

function toQueryFolder(folder: IWireQueryFolder): IQueryFolder {
  return {
    id: folder.id,
    title: folder.title,
    folders: folder.folders?.map(toQueryFolder),
    items: folder.items?.map(toQueryDef),
  };
}

// `providedIn: 'root'` (S157, same trap as `QueryEditorStateService`/
// `QueriesUiService` — see `query-editor-state-service.ts`'s own comment):
// this was a plain `@Injectable()`, provided only via
// `DatatugQueriesServicesModule`'s `providers:` array. `QueryEditorStateService`
// (root-provided by the same S157 fix) `inject()`s this as an eager field
// initializer, and a `providedIn: 'root'` service's `inject()` calls always
// resolve against the ROOT injector — so without this also being root,
// `QueryEditorStateService` could not construct at all from a component
// that doesn't import `DatatugQueriesServicesModule` (i.e. the side menu),
// even after being made root-provided itself (confirmed live: rooting
// `QueryEditorStateService` alone reproduces this repo's own 2234728 "make
// ProjectService an app singleton too" follow-up bug — NG0201 for
// `QueriesService` instead of for `QueryEditorStateService`).
@Injectable({ providedIn: 'root' })
export class QueriesService {
  private readonly injector = inject(Injector);
  readonly devicePersonal = inject(DevicePersonalQueries);
  private readonly deviceRevisions = new Map<string, number>();
  private readonly projItemService = inject<ProjectItemService<IQueryDef>>(
    QUERY_PROJ_ITEM_SERVICE,
  );
  private readonly githubReader = inject(GithubProjectReaderService);

  /**
   * GitHub-store branch reads `queries/` directly off the repo (no CLI
   * agent — `GithubProjectReaderService.getQueriesFolder()`); `folderPath`
   * is ignored there deliberately, same as `QueriesTabComponent`'s own
   * agent-backed call already effectively gets: the reader always returns
   * the FULL recursive tree in one shot (mirrors datatug-cli's own
   * `all_queries` — see `query_endpoints.go`'s own doc comment: "the
   * response must carry the FULL recursive tree... not just the top level
   * or whatever folder= was requested"). That FULL tree is the repo's own
   * SHARED `queries/` folder (datatug-core's `"~"` root) — so `rootFolder
   * === 'personal'` short-circuits BEFORE ever calling the reader, instead
   * of handing the shared tree back under the "Personal" label (see
   * `GITHUB_PERSONAL_QUERIES_MESSAGE`'s own doc comment for why a GitHub
   * read can never resolve a real personal folder).
   *
   * S174: for an agent-backed store (the branch below — GitHub is handled
   * entirely above, DataTug Cloud/Firestore inside `projItemService.
   * getFolder()` itself), `rootFolder === 'personal'` sends the CLI's own
   * `root=personal` wire param (datatug-cli v0.24.0+, api-contract.md PR
   * #55); `'shared'`/unset sends no `root` at all — byte-identical to every
   * request this method sent before this fix, old-agent-compatible by
   * construction. The response is checked for the ONE shape an agent that
   * doesn't understand `root` can produce — `id === '~'`, the shared tree —
   * and raises `AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE` for that case,
   * same `QueriesTabComponent`-caught-error convention as
   * `GITHUB_PERSONAL_QUERIES_MESSAGE` (see that constant's own doc comment
   * for why the request alone can never tell an old agent apart from a new
   * one that just has no personal queries yet).
   */
  public getQueriesFolder(
    projRef: IProjectRef,
    folderPath: string,
    rootFolder?: 'shared' | 'personal' | 'bookmarked',
  ): Observable<IQueryFolder | null | undefined> {
    if (rootFolder === 'personal' && (isGithubStoreId(projRef.storeId) || projRef.projectApi === 'cloud' || isSharedProjectRef(projRef)))
      return from(this.devicePersonal.list(projRef)).pipe(map(items => ({ id: 'user:device', title: 'On this device', items: items.map(item => item.query), folders: [] })));
    if (projRef.projectApi === 'cloud' || isSharedProjectRef(projRef)) {
      if (rootFolder === 'personal')
        return throwError(
          () =>
            new Error(
              'Personal queries are not supported by this project API.',
            ),
        );
      const empty: IQueryFolder = { id: '~', folders: [], items: [] };
      return this.authentication().pipe(
        switchMap((auth) =>
          auth.status === 'authenticated' && auth.user?.uid
            ? this.injector
                .get(ProjectQueryApiService)
                .folder<IWireQueryFolder>(projRef)
                .pipe(map(toQueryFolder), startWith(empty))
            : of(empty),
        ),
      );
    }
    if (isGithubStoreId(projRef.storeId)) {
      if (rootFolder === 'personal') {
        return throwError(() => new Error(GITHUB_PERSONAL_QUERIES_MESSAGE));
      }
      return this.injector.get(ProjectItemVisibilityService).archived(projRef).pipe(switchMap(archived => this.githubReader
        .getQueriesFolder(projRef.projectId)
        .pipe(map(folder => {
          const active = (node: IQueryFolder, parent = ''): IQueryFolder => ({
            ...node,
            items: node.items?.filter(item => !archived.has(JSON.stringify(['query', [parent, item.id].filter(Boolean).join('/')]))),
            folders: node.folders?.flatMap(child => {
              const path = [parent, child.id].filter(Boolean).join('/');
              return archived.has(JSON.stringify(['query-folder', path])) ? [] : [active(child, path)];
            }),
          });
          return active(toQueryFolder(folder as unknown as IWireQueryFolder));
        }))));
    }
    const root = rootFolder === 'personal' ? 'personal' : undefined;
    return this.projItemService
      .getFolder<IWireQueryFolder>(projRef, folderPath, root)
      .pipe(
        map((folder) => {
          if (root === 'personal' && folder?.id === '~') {
            throw new Error(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE);
          }
          return folder ? toQueryFolder(folder) : folder;
        }),
      );
  }

  /** A metadata consumer needs the authorized response, without the list UI's loading placeholder. */
  public getLoadedQueriesFolder(projRef: IProjectRef): Observable<IQueryFolder | null | undefined> {
    if (projRef.projectApi === 'cloud' || isSharedProjectRef(projRef))
      return this.injector.get(ProjectQueryApiService).folder<IWireQueryFolder>(projRef).pipe(map(toQueryFolder));
    return this.getQueriesFolder(projRef, '~', 'shared');
  }

  public capabilities(ref: IProjectRef) {
    return this.injector.get(ProjectQueryApiService).capabilities(ref);
  }
  public branches(ref: IProjectRef) {
    return this.injector.get(ProjectQueryApiService).branches(ref);
  }
  public authorityDenied() {
    return this.injector.get(ProjectQueryApiService).authorityDenied;
  }
  public authentication() {
    return this.injector.get(SneatAuthStateService).authState;
  }
  public getRevision(
    ref: IProjectRef,
    id: string,
  ): Observable<ProjectQueryRevision> {
    return this.injector.get(ProjectQueryApiService).read(ref, id, ref.branch);
  }
  public saveRevision(
    ref: IProjectRef,
    save: ProjectQuerySave,
  ): Observable<ProjectQueryRevision> {
    return this.injector.get(ProjectQueryApiService).save(ref, save);
  }
  public getQuery(projRef: IProjectRef, id: string): Observable<IQueryDef> {
    if (isDevicePersonalQuery(id)) return from(this.devicePersonal.read(projRef, id)).pipe(tap(item => this.deviceRevisions.set(id, item.revision)), map(item => item.query));
    if (projRef.projectApi || isSharedProjectRef(projRef))
      return this.getRevision(projRef, id).pipe(
        map((reply) => fromProjectQueryWire(reply.query)),
      );
    if (isGithubStoreId(projRef.storeId)) {
      return this.githubReader
        .getQuery(projRef.projectId, id)
        .pipe(map((item) => toQueryDef(item as unknown as IWireQueryItem)));
    }
    return this.projItemService
      .getProjItem(projRef, id)
      .pipe(map((item) => toQueryDef(item as unknown as IWireQueryItem)));
  }

  public createQueryFolder(
    projRef: IProjectRef,
    path: string,
    id: string,
  ): Observable<IQueryFolder> {
    if (!isLocalProjectRef(projRef)) return throwError(() => new Error('This project provider does not support creating query folders.'));
    return this.injector.get(StoreApiService).put<unknown,IQueryFolder>(projRef.storeId, '/queries/create_folder', {
      storage: 'local', project: projRef.projectId, path, name: id,
      ...(projRef.branch ? {branch: projRef.branch} : {}),
    }, {params: {storage: 'local', project: projRef.projectId}});
  }

  public createQuery(
    projRef: IProjectRef,
    query: IQueryDef,
  ): Observable<IQueryDef> {
    if (isDevicePersonalQuery(query.id)) return from(this.devicePersonal.save(projRef, query, 0)).pipe(tap(item => this.deviceRevisions.set(query.id, item.revision)), map(item => item.query));
    return this.projItemService.createProjItem(projRef, query);
  }

  public updateQuery(
    projRef: IProjectRef,
    query: IQueryDef,
  ): Observable<IQueryDef> {
    if (isDevicePersonalQuery(query.id)) return from(this.devicePersonal.save(projRef, query, this.deviceRevisions.get(query.id) ?? -1)).pipe(tap(item => this.deviceRevisions.set(query.id, item.revision)), map(item => item.query));
    return this.projItemService.updateProjItem(projRef, query);
  }

  public deleteQuery(
    projRef: IProjectRef,
    folder: string,
    query: IQueryDef,
  ): Observable<void> {
    return this.projItemService.deleteProjItem(
      projRef,
      folder ? folder + '/' + query.id : query.id,
    );
  }

  public deleteQueryFolder(
    projRef: IProjectRef,
    path: string,
  ): Observable<void> {
    return this.projItemService.deleteProjItem(projRef, path, 'folder');
  }
}

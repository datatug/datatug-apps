import { HttpParams, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, Subject, defer, map, tap } from 'rxjs';
import {
  isSharedProjectIdentifier,
  isSharedProjectRef,
  type IProjectRef,
} from '../../core/project-context';
import type { QueryConnectionDescriptor } from '../../queries/query-dispatch';
import { DatatugApiService } from '../base/datatug-api.service';
import type { GithubProjectCopySource } from '../../project/new-project/github-project-copy-source';
import { readProjectCloneSource, type ProjectCloneSource } from '../../models/definition/project';

/** `POST datatug/projects/create_cloud_project` (backend `first-cloud-project-endpoints` REQ create-cloud-project). */
export interface CreateCloudProjectRequest {
  /** Client-minted when the form opens and resent on every retry, so a retry never creates a second Space. */
  readonly commandID: string;
  readonly title: string;
  /** Immutable source intent. The server verifies its bytes and derives the version itself. */
  readonly source?: GithubProjectCopySource;
}

export interface CreateCloudProjectResponse {
  readonly spaceID: string;
  readonly projectID: string;
  readonly environmentID: string;
  readonly cloneSource?: ProjectCloneSource;
}

/** The two DemoDB.dev samples whose pinned entries carry a `browserFixture` (journey REQ add-demodb-database). */
export const CLOUD_DEMO_DB_PICKS = [
  {
    demoDb: 'chinook',
    title: 'Chinook',
    description:
      'A digital music store: artists, albums, tracks, customers and invoices.',
  },
  {
    demoDb: 'northwind',
    title: 'Northwind',
    description:
      'A trading company: customers, orders, products, suppliers and employees.',
  },
] as const;

export type CloudDemoDb = (typeof CLOUD_DEMO_DB_PICKS)[number]['demoDb'];

/** A Space project's own connection catalog, with its `connectionsRevision`. */
export interface ProjectConnectionCatalog {
  readonly connections: readonly QueryConnectionDescriptor[];
  /** The body's `connectionsRevision`. Absent when unreadable: a save needs it as `ifMatch`, so none is sent. */
  readonly revision?: string;
}

export interface SaveDemoConnectionRequest {
  readonly demoDb: CloudDemoDb;
  readonly operationId: string;
  /** The catalog revision read; the server refuses a save without it. */
  readonly ifMatch: string;
}

/** The body's `connectionsRevision`: a positive whole number, sent back as the `ifMatch` string. */
export function catalogRevisionFromBody(value: unknown): string | undefined {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 1
      ? String(value)
      : undefined;
  return typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value)
    ? value
    : undefined;
}

function spaceScope(ref: IProjectRef): {
  storage: 'firestore';
  spaceID: string;
  project: string;
} {
  if (
    !isSharedProjectRef(ref) ||
    ref.projectApi !== undefined ||
    ref.branch !== undefined
  )
    throw new Error(
      'This action needs a DataTug Cloud project in its own Space.',
    );
  return { storage: 'firestore', spaceID: ref.spaceID, project: ref.projectId };
}

/**
 * The endpoints of a DataTug Cloud project in its own Space. A new file rather than `ProjectService` methods, so the
 * delete/archive calls appended there (#628) stay untouched (journey REQ coordination). Every write is an HTTPS call
 * to the backend; nothing here writes Firestore (`writes-go-through-sneat-go-endpoints`).
 */
@Injectable({ providedIn: 'root' })
export class CloudProjectApiService {
  private readonly api = inject(DatatugApiService);
  private readonly connectionsChangedSubject = new Subject<IProjectRef>();
  /**
   * Emits the project whose connections were just saved, so its lists re-read without a reload. The query dispatcher
   * subscribes too and drops its shared catalog read (it depends on this service, never the other way round, so the
   * create-project route does not load the query engine).
   */
  readonly connectionsChanged = this.connectionsChangedSubject.asObservable();

  createCloudProject(
    request: CreateCloudProjectRequest,
  ): Observable<CreateCloudProjectResponse> {
    return defer(() =>
      this.api.post<CreateCloudProjectResponse>(
        'datatug/projects/create_cloud_project',
        {
          commandID: request.commandID,
          title: request.title,
          ...(request.source ? { source: request.source } : {}),
        },
      ),
    ).pipe(
      map((response) => {
        if (
          !isSharedProjectIdentifier(response?.spaceID) ||
          !isSharedProjectIdentifier(response?.projectID)
        )
          throw new Error(
            'The project was created, but the server answered without its address.',
          );
        if (request.source) {
          const provenance = readProjectCloneSource(response.cloneSource);
          const keys = ['repositoryID', 'owner', 'name', 'folder', 'branch', 'commit', 'tree'] as const;
          if (!provenance || keys.some(key => provenance[key] !== request.source?.[key]))
            throw new Error('The server did not confirm the copied source revision. Check My projects, then retry the same request.');
        }
        return response;
      }),
    );
  }

  /** The project's own catalog (`connectionCatalog: "own"`), read with its revision. */
  connectionCatalog(ref: IProjectRef): Observable<ProjectConnectionCatalog> {
    return defer(() =>
      this.api.getResponse<{
        readonly connections?: readonly QueryConnectionDescriptor[];
        readonly connectionsRevision?: number;
      }>(
        'datatug/projects/connection_catalog',
        new HttpParams({ fromObject: spaceScope(ref) }),
      ),
    ).pipe(
      map((response) => {
        const body = (
          response instanceof HttpResponse ? response.body : response
        ) as { connections?: unknown; connectionsRevision?: unknown } | null;
        const connections = Array.isArray(body?.connections)
          ? (body.connections as readonly QueryConnectionDescriptor[])
          : [];
        const revision = catalogRevisionFromBody(body?.connectionsRevision);
        return { connections, ...(revision ? { revision } : {}) };
      }),
    );
  }

  /**
   * Copies the pinned `<demoDb>-sqlite` entry into the project (`POST datatug/connections/save_connection`). A
   * successful save announces the change itself, so every save path refreshes the lists and the dispatcher's memo.
   */
  saveDemoConnection(
    ref: IProjectRef,
    request: SaveDemoConnectionRequest,
  ): Observable<unknown> {
    return defer(() =>
      this.api.post<unknown>('datatug/connections/save_connection', {
        ...spaceScope(ref),
        operationId: request.operationId,
        ifMatch: request.ifMatch,
        demoDb: request.demoDb,
      }),
    ).pipe(tap(() => this.connectionsChangedSubject.next(ref)));
  }
}

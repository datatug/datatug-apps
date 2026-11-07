import { AgentLinkApiService } from '../agent-links/agent-link-api.service';
import { currentDemoDbOvdbUrl } from '../queries/demodb-ovdb';
import type {
  ITableFull,
  IColumn,
  IForeignKey,
} from '../models/definition/apis/database';
import {
  isBrowserFixtureConnection,
  type QueryConnectionDescriptor,
} from '../queries/query-dispatch';
import { Injectable, inject } from '@angular/core';
import {
  Observable,
  firstValueFrom,
  fromEvent,
  take,
  takeUntil,
  timeout,
} from 'rxjs';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import type { IProjectSummary } from '../models/definition/project';
import {
  ProjectAssetsReadService,
  githubProjectAddressForRef,
} from '../services/project/project-assets-read.service';
import {
  GithubProjectReaderService,
  parseGithubProjectId,
} from '../services/repo/github/github-project-reader.service';
import { QueriesService } from '../queries/queries.service';
import { QueryDispatchService } from '../queries/query-dispatch.service';
import { ProjectMeaningsService } from '../meanings/project-meanings.service';
import {
  DetectiveClientService,
  DetectiveRequestContext,
} from '../detective/detective-client.service';
import {
  isLocalProjectRef,
  isSharedProjectRef,
  type IProjectRef,
} from '../core/project-context';
import { detectiveRoutesOpen, projectKindOf } from '../core/project-kind';
import type { IQueryFolder } from '../models/definition/query-def';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { DataGraph, snapshotDigest } from './data-graph';
import {
  StorageGraphInput,
  GraphAsset,
  GraphContext,
  declaredQueryIds,
  projectGraph,
} from './graph-projection';
const githubRef = (ref: IProjectRef) =>
  ['github', 'github.com'].includes(ref.storeId) && !ref.projectApi;
@Injectable({ providedIn: 'root' })
export class ProjectGraphService {
  private readonly agentLinks = inject(AgentLinkApiService);
  private readonly api = inject(ProjectQueryApiService);
  private readonly assets = inject(ProjectAssetsReadService);
  private readonly github = inject(GithubProjectReaderService);
  private readonly queries = inject(QueriesService);
  private readonly dispatch = inject(QueryDispatchService);
  private readonly meanings = inject(ProjectMeaningsService);
  private readonly detective = inject(DetectiveClientService);
  private summary(
    ref: IProjectRef,
  ): Observable<IProjectSummary | null | undefined> {
    return githubRef(ref)
      ? this.github.getRawJson<IProjectSummary>(
          githubProjectAddressForRef(ref),
          'datatug-project.json',
        )
      : this.api.summary(ref);
  }
  async connections(
    ref: IProjectRef,
    signal: AbortSignal,
  ): Promise<readonly QueryConnectionDescriptor[]> {
    if (!githubRef(ref))
      return this.dispatch.connectionCatalog({ projectRef: ref, signal });
    const address = githubProjectAddressForRef(ref),
      entries = await this.read(
        this.github.listDirectory(address, 'connections', {
          requireComplete: true,
        }),
        signal,
      ),
      files = entries.filter(
        (e) => e.type === 'file' && e.name.endsWith('.json'),
      );
    if (files.length > 32)
      throw new Error('Connection metadata exceeds 32 catalog files.');
    const result: QueryConnectionDescriptor[] = [];
    for (const file of files) {
      const value = await this.read(
        this.github.getRawJson<{
          format?: string;
          connections?: QueryConnectionDescriptor[];
          sources?: { id: string; title?: string }[];
        }>(address, 'connections/' + file.name),
        signal,
      );
      if (
        value?.format === 'datatug-demo-connections/v1' &&
        Array.isArray(value.connections)
      )
        result.push(...value.connections);
      else if (
        value?.format === 'datatug-log-sources/v1' &&
        Array.isArray(value.sources)
      )
        result.push(
          ...value.sources.map((source) => ({
            id: source.id,
            title: source.title,
            storage: 'logs',
          })),
        );
      else
        throw new Error('An unsupported connection metadata file was found.');
    }
    if (result.some((c) => typeof c.id !== 'string' || !c.id))
      throw new Error('Invalid declared source identity.');
    return result;
  }
  /** Stored catalog listings omit detail; read the existing column/key files before projection. */
  async enrichStorage(
    ref: IProjectRef,
    input: StorageGraphInput,
    signal: AbortSignal,
  ): Promise<StorageGraphInput> {
    if (!input.storedCatalog) return input;
    const diagnostics = [...(input.diagnostics ?? [])];
    const detail = async <T>(source: Observable<T>): Promise<T | undefined> => {
      try {
        return await this.read(source, signal);
      } catch {
        if (signal.aborted) throw new Error('Graph generation cancelled.');
        diagnostics.push(
          'A schema metadata read was unavailable; this graph is incomplete.',
        );
        return undefined;
      }
    };
    if (!githubRef(ref)) {
      // The existing records/schema contract has no branch selector. Never read its default scope for a qualified project.
      if (!isLocalProjectRef(ref) || ref.projectApi || ref.branch) return input;
      if (input.tables.length > 100)
        throw new Error('Live schema export exceeds 100 table metadata reads.');
      const tables: ITableFull[] = [];
      for (const table of input.tables) {
        const schema = await detail(
          this.agentLinks.tableSchema({
            storeId: ref.storeId,
            project: ref.projectId,
            env: input.environment,
            source: input.source,
            table: { schema: table.schema, name: table.name },
          }),
        );
        if (!schema) continue;
        tables.push({
          ...table,
          columns: schema.columns.map((column) => ({
            name: column.name,
            dbType: column.type,
          })),
          primaryKey: schema.primaryKey.length
            ? { name: '', columns: [...schema.primaryKey] }
            : undefined,
          foreignKeys: schema.foreignKeys.length
            ? schema.foreignKeys.map((fk) => ({
                ...fk,
                columns: [...fk.columns],
                refColumns: [...fk.refColumns],
              }))
            : undefined,
        });
      }
      return {
        ...input,
        tables,
        diagnostics,
        observedAt: tables.length ? new Date().toISOString() : undefined,
      };
    }
    if (input.tables.length > 100)
      throw new Error('Stored schema export exceeds 100 table metadata reads.');
    const address = githubProjectAddressForRef(ref);
    const catalog = await detail(
      this.github.getRawJson<{ dbModel?: string }>(
        address,
        `environments/${input.environment}/catalogs/${input.catalog}/${input.catalog}.db.json`,
      ),
    );
    const epoch = this.github.visitEpoch(address);
    const model = catalog?.dbModel;
    if (model && (model.includes('/') || model === '..'))
      throw new Error('Invalid stored database model.');
    if (!model)
      return {
        ...input,
        tables: input.tables.map((table) => ({
          ...table,
          columns: undefined,
          primaryKey: undefined,
          foreignKeys: undefined,
        })),
        diagnostics: [
          ...diagnostics,
          'Stored database detail is unavailable; this graph is incomplete.',
        ],
        observedAt: undefined,
      };
    const refs = await detail(
      this.github.getRawJson<{
        foreignKeys?: (IForeignKey & {
          table: { schema: string; name: string };
          refColumns?: string[];
        })[];
      }>(address, `dbmodels/${model}/${model}.refs.json`),
    );
    const tables: ITableFull[] = [];
    for (const table of input.tables) {
      const kind = table.dbType === 'VIEW' ? 'views' : 'tables';
      const columns = await detail(
        this.github.getRawJson<{ columns?: IColumn[] }>(
          address,
          `dbmodels/${model}/${table.schema}/${kind}/${table.name}/${table.schema}.${table.name}.columns.json`,
        ),
      );
      tables.push({
        ...table,
        columns: columns?.columns,
        foreignKeys: refs?.foreignKeys?.filter(
          (fk) =>
            fk.table.schema === table.schema && fk.table.name === table.name,
        ),
      });
    }
    if (signal.aborted || epoch !== this.github.visitEpoch(address))
      throw new Error('Stored schema context changed.');
    return { ...input, tables, diagnostics, observedAt: undefined };
  }
  async requireReadable(ref: IProjectRef, signal: AbortSignal): Promise<void> {
    const summary = await this.read(this.summary(ref), signal);
    if (!summary) throw new Error('Project access is unavailable.');
  }
  async context(
    ref: IProjectRef,
    name: string,
    signal: AbortSignal,
  ): Promise<GraphContext> {
    const href = new URL(projectPageHref(ref), 'https://datatug.app').href;
    const id = await snapshotDigest(
      JSON.stringify([
        ref.storeId,
        ref.projectId,
        ref.spaceID,
        ref.projectApi,
        ref.branch,
      ]),
    );
    let revision: string | undefined;
    if (githubRef(ref)) {
      const info = await this.read(
        this.github.readInfo(githubProjectAddressForRef(ref)),
        signal,
      );
      revision = info.commit;
    }
    if (signal.aborted) throw new Error('Graph generation cancelled.');
    return {
      id,
      name,
      href,
      provider: githubRef(ref)
        ? 'GitHub'
        : isLocalProjectRef(ref)
          ? 'DataTug agent'
          : 'DataTug Cloud',
      revision,
      generatedAt: new Date().toISOString(),
    };
  }
  async project(
    ref: IProjectRef,
    signal: AbortSignal,
    detectiveContext?: DetectiveRequestContext,
  ): Promise<DataGraph> {
    const summary = await this.read(this.summary(ref), signal);
    if (!summary)
      throw new Error(
        'Project metadata is unavailable. Check project access and retry.',
      );
    if (githubRef(ref))
      await this.read(
        this.github.listDirectory(githubProjectAddressForRef(ref), '', {
          requireComplete: true,
        }),
        signal,
      );
    const epoch = githubRef(ref)
      ? this.github.visitEpoch(githubProjectAddressForRef(ref))
      : undefined;
    const diagnostics: string[] = [],
      assets: GraphAsset[] = [];
    const cloudCatalog =
      isSharedProjectRef(ref) &&
      !ref.projectApi &&
      !ref.branch &&
      projectKindOf({ summary }) === 'cloud';
    const boardEnvironment = cloudCatalog ? 'dev' : undefined;
    const checksSupported = detectiveRoutesOpen({ ref, summary });
    if (!checksSupported)
      diagnostics.push('Check metadata is unsupported for this project.');
    const href = (page: string[]) =>
      new URL(projectPageHref(ref, page), 'https://datatug.app').href;
    const read = async <T>(
      label: string,
      load: () => Promise<T>,
      fallback: T,
    ): Promise<T> => {
      try {
        return await load();
      } catch {
        if (signal.aborted) throw new Error('Graph generation cancelled.');
        diagnostics.push(
          label + ' metadata is unavailable; this graph is incomplete.',
        );
        return fallback;
      }
    };
    const [
      environments,
      boards,
      entities,
      folder,
      connections,
      meanings,
      checks,
    ] = await Promise.all([
      read(
        'Environment',
        () => this.read(this.assets.environments(ref), signal),
        [],
      ),
      read(
        'Board',
        () => this.read(this.assets.boards(ref, boardEnvironment), signal),
        [],
      ),
      read('Entity', () => this.read(this.assets.entities(ref), signal), []),
      read(
        'Query',
        () =>
          this.read(
            this.queries.getLoadedQueriesFolder(
              githubRef(ref)
                ? {
                    ...ref,
                    projectId: githubProjectAddressForRef(ref),
                    branch: undefined,
                  }
                : ref,
            ),
            signal,
          ),
        undefined,
      ),
      read('Source', () => this.connections(ref, signal), []),
      read(
        'Meaning',
        () => this.read(this.meanings.catalog(ref), signal),
        undefined,
      ),
      checksSupported
        ? read('Check', () => this.checks(ref, signal, detectiveContext), [])
        : [],
    ]);
    const contexts = await this.context(
      ref,
      summary.title || ref.projectId,
      signal,
    );
    for (const env of environments) {
      assets.push({
        kind: 'environment',
        id: env.id,
        label: env.title || env.id,
        href: href(['env', env.id]),
      });
      for (const server of env.dbServers ?? env.dbServer ?? [])
        for (const catalog of server.catalogs ?? [])
          assets.push({
            kind: 'source',
            id: JSON.stringify([env.id, server.id, catalog]),
            label: catalog,
            href: href(['env', env.id, 'db', catalog]),
            uses: [{ kind: 'environment', id: env.id }],
          });
    }
    const databases = summary.databases ?? [];
    for (const database of databases)
      assets.push({
        kind: 'source',
        id: database.connectionId,
        label: database.title || database.id,
        href: href(['database', database.id]),
      });
    for (const connection of connections) {
      if (!connection.id) continue;
      const environments =
        connection.environments ??
        (connection.environment ? [connection.environment] : []);
      assets.push({
        kind: 'source',
        id: connection.id,
        label: connection.title || connection.id,
        ...(cloudCatalog && isBrowserFixtureConnection(connection)
          ? { href: href(['browser-db', connection.id]) }
          : /^https:\/\/ovdb\.demodb\.dev\/v1\/databases\/[a-z0-9-]+$/.test(
                currentDemoDbOvdbUrl(connection.source ?? ''),
              )
            ? { href: href(['graph-source', connection.id]) }
            : {}),
        uses: environments.map((id) => ({ kind: 'environment', id })),
      });
    }
    const queries = (f: IQueryFolder | undefined | null, path = ''): void => {
      if (!f) return;
      const here =
        f.id && f.id !== '~' ? [path, f.id].filter(Boolean).join('/') : path;
      for (const q of f.items ?? []) {
        const id = q.id.includes('/') || !here ? q.id : here + '/' + q.id;
        assets.push({
          kind: 'query',
          id,
          label: q.title || id,
          href: withQuery(
            href(['query', ...id.split('/')]),
            new URLSearchParams({ id }).toString(),
          ),
          uses: q.connectionId ? [{ kind: 'source', id: q.connectionId }] : [],
        });
      }
      for (const sub of f.folders ?? []) queries(sub, here);
    };
    queries(folder);
    if (boards.length > 100)
      throw new Error('Graph exceeds the 100-board metadata read limit.');
    for (const board of boards) {
      const full = await read(
        'Board references',
        () =>
          this.read(this.assets.board(ref, board.id, boardEnvironment), signal),
        undefined,
      );
      assets.push({
        kind: 'board',
        id: board.id,
        label: board.title || board.id,
        href: href(['board', board.id]),
        uses: declaredQueryIds(full).map((id) => ({ kind: 'query', id })),
      });
    }
    for (const entity of entities)
      assets.push({
        kind: 'entity',
        id: entity.id,
        label: entity.title || entity.id,
        href: href(['entity', entity.id]),
      });
    for (const entity of meanings?.entities ?? []) {
      const id = entity.documentId + ':' + entity.conceptId;
      assets.push({
        kind: 'meaning',
        id,
        label: entity.name,
        uses: entity.resources
          .filter((r) => ['query', 'board'].includes(r.kind))
          .map((r) => ({
            kind: r.kind as 'query' | 'board',
            id: r.id,
            binding: true,
          })),
      });
      for (const field of entity.fields)
        assets.push({
          kind: 'meaning',
          id: id + ':' + field.conceptId,
          label: entity.name + '.' + field.name,
          uses: field.resources
            .filter((r) => ['query', 'board'].includes(r.kind))
            .map((r) => ({
              kind: r.kind as 'query' | 'board',
              id: r.id,
              binding: true,
            })),
        });
    }
    if (meanings?.discoveryComplete === false)
      diagnostics.push('Meaning discovery is incomplete.');
    for (const check of checks)
      assets.push({
        kind: 'check',
        id: check.id,
        label: check.title || check.id,
        href: href(['checks', check.id]),
        uses: declaredQueryIds(check).map((id) => ({ kind: 'query', id })),
      });
    if (
      signal.aborted ||
      (epoch !== undefined &&
        epoch !== this.github.visitEpoch(githubProjectAddressForRef(ref)))
    )
      throw new Error('Graph context changed.');
    await this.requireReadable(ref, signal);
    return projectGraph(contexts, assets, diagnostics);
  }
  private async checks(
    ref: IProjectRef,
    signal: AbortSignal,
    context?: DetectiveRequestContext,
  ): Promise<{ id: string; title: string; steps?: unknown }[]> {
    if (githubRef(ref)) {
      const address = githubProjectAddressForRef(ref),
        entries = await this.read(
          this.github.listDirectory(address, 'checks'),
          signal,
        ),
        files = entries.filter(
          (e) => e.type === 'file' && e.name.endsWith('.json'),
        );
      if (files.length > 100)
        throw new Error('Check metadata exceeds 100 definitions.');
      const checks = [];
      for (const file of files) {
        const check = await this.read(
          this.github.getRawJson<{
            id: string;
            title: string;
            steps?: unknown;
          }>(address, 'checks/' + file.name),
          signal,
        );
        if (check) checks.push(check);
      }
      return checks;
    }
    if (context)
      return (await this.read(this.detective.state(context), signal)).checks;
    throw new Error('Check metadata is unsupported for this provider.');
  }
  read<T>(source: Observable<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted)
      return Promise.reject(new Error('Graph generation cancelled.'));
    return firstValueFrom(
      source.pipe(
        take(1),
        timeout(20000),
        takeUntil(fromEvent(signal, 'abort')),
      ),
    );
  }
  address(ref: IProjectRef) {
    return githubRef(ref)
      ? parseGithubProjectId(githubProjectAddressForRef(ref))
      : undefined;
  }
}

import type { ParamMap } from '@angular/router';
import type { IProjectRef } from '../core/project-context';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import { type QueryConnectionDescriptor, QueryDispatchError, resolveQueryDispatchPlan } from './query-dispatch';
import sourceAuthorities from './browser-sqlite-source-authorities.json';

/** URL-supplied query text remains an untrusted, unsaved draft. */
export interface PublicSqlHandoff {
  readonly sql: string;
  readonly connectionId: string;
  readonly autoRun: boolean;
}
export const MAX_PUBLIC_SQL_BYTES = 64 * 1024;

export function parsePublicSqlHandoff(fragment: string | null | undefined): PublicSqlHandoff | undefined {
  if (!fragment) return undefined;
  // Leave ordinary anchors to the page; partial handoffs are errors, not anchors.
  if (!/(?:^|&)(?:sql|connection|run)=/.test(fragment)) return undefined;
  if (fragment.length > MAX_PUBLIC_SQL_BYTES * 9 || /%(?![\da-f]{2})/i.test(fragment))
    throw new Error('This SQL link is malformed or exceeds the 64 KiB SQL limit.');
  try { decodeURIComponent(fragment.replace(/\+/g, ' ')); }
  catch { throw new Error('This SQL link contains invalid text encoding.'); }
  const values = new URLSearchParams(fragment);
  if ([...values.keys()].some(key => !['sql', 'connection', 'run'].includes(key)) ||
    ['sql', 'connection', 'run'].some(key => values.getAll(key).length !== 1))
    throw new Error('A SQL link must contain exactly one sql, connection and run value.');
  const sql = values.get('sql') ?? '';
  const connectionId = values.get('connection') ?? '';
  if (!sql.trim() || sql.includes(String.fromCharCode(0)) || new TextEncoder().encode(sql).byteLength > MAX_PUBLIC_SQL_BYTES ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(connectionId) ||
    !['0', '1'].includes(values.get('run') ?? ''))
    throw new Error('This SQL link has empty, oversized or invalid SQL/connection settings.');
  // The worker remains the authority for single-statement SELECT/WITH admission,
  // PRAGMA query_only and resource bounds. Do not add a second SQL parser here.
  return Object.freeze({ sql, connectionId, autoRun: values.get('run') === '1' });
}

/** New links carry exact text in q and require an explicit supported language.
 * Legacy SQL fragments are accepted only when no new handoff parameter exists. */
export function parsePublicQueryHandoff(params: ParamMap, legacyFragment?: string | null): PublicSqlHandoff | undefined {
  const hasQuery = params.has('q') || params.has('queryType');
  if (!hasQuery) return parsePublicSqlHandoff(legacyFragment);
  if (['q', 'queryType', 'connection', 'run'].some(key => params.getAll(key).length !== 1))
    throw new Error('A query link requires exactly one q, queryType, connection and run parameter.');
  if (params.get('queryType') !== 'sql')
    throw new Error('This queryType is unsupported. Only queryType=sql is available for public read-only query links.');
  const draft = parsePublicSqlHandoff(new URLSearchParams({
    sql: params.get('q') ?? '', connection: params.get('connection') ?? '', run: params.get('run') ?? '',
  }).toString());
  // Router normalization emits query parameters before clearing the legacy hash.
  // Identical transitional payloads are one intent; conflicting ones are rejected.
  const legacy = parsePublicSqlHandoff(legacyFragment);
  if (legacy && JSON.stringify(legacy) !== JSON.stringify(draft))
    throw new Error('This query link has conflicting query-string and legacy fragment text.');
  return draft;
}

export function publicSqlHandoffRouteAllowed(ref: IProjectRef, params: ParamMap, savedRouteId: string | null, ownDraftId?: string): boolean {
  return ['github', 'github.com'].includes(ref.storeId) && !ref.projectApi && !ref.spaceID &&
    !savedRouteId && params.keys.every(key => ['id', 'editor', 'env', 'q', 'queryType', 'connection', 'run'].includes(key)) &&
    (!params.get('id') || params.get('id') === ownDraftId);
}

/** Only app-reviewed bundled public fixtures, never project-authored remote URLs. */
export function admitPublicSqlHandoff(
  handoff: PublicSqlHandoff,
  ref: IProjectRef,
  catalog: readonly QueryConnectionDescriptor[],
  id: string,
  requestedEnvironment?: string,
): { definition: IQueryDef; environment?: string } {
  if (!['github', 'github.com'].includes(ref.storeId) || ref.spaceID || ref.projectApi)
    throw new QueryDispatchError('SQL links can only open public read-only project connections.');
  const matches = catalog.filter(connection => connection.id === handoff.connectionId);
  const connection = matches.length === 1 ? matches[0] : undefined;
  const fixture = connection?.browserFixture;
  const rights = fixture?.sourceRights;
  const authority = sourceAuthorities.publications.find(entry =>
    entry.url === rights?.url && entry.sha256 === rights.sha256 && entry.bytes === rights.bytes &&
    entry.fixtureSha256 === connection?.fixtureSha256 && entry.fixtureBytes === fixture?.bytes &&
    fixture?.url === entry.url.replace(/-source-rights\.json$/, '.sqlite'));
  if (!connection || connection.storage !== 'sqlite' || !authority)
    throw new QueryDispatchError('This SQL link requires an unambiguous app-pinned public read-only SQLite connection.');
  const environment = requestedEnvironment ?? connection.environment ??
    (connection.environments?.length === 1 ? connection.environments[0] : undefined);
  const definition: IQueryDef = { id, connectionId: handoff.connectionId, request: { queryType: QueryType.SQL, text: handoff.sql } as ITextQueryRequest };
  resolveQueryDispatchPlan({ projectRef: ref, definition, environment, target: { kind: 'browser-sqlite' } }, { connections: [connection] });
  return { definition, ...(environment ? { environment } : {}) };
}

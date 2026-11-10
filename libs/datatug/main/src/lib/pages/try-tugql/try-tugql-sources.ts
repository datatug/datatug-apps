// Binds a TugQL text query from a `/try` link to the browser federation path (FederatedQueryService, the same
// executor that runs the demo project's cross-database queries). A link names its databases in a `databases (`
// block; each declared target is looked up in a fixed allowlist of public, read-only demo sources and nothing else
// is ever fetched: an unknown target, or an alias without one, stops the run before any request.
import { parseTugQL, type TugQLDiagnostic, type TugQLTree } from '@dalgo/core';
import { stringify } from 'yaml';
import type { IQueryDef } from '../../models/definition/query-def';
import { QueryType } from '../../models/definition/query-def';

/** The public OpenVaultDB server that hosts the demo databases. */
export const TRY_OVDB_BASE_URL = 'https://cloud.openvaultdb.com';
const TRY_OVDB_SERVER_ID = 'https://demodb.dev/ovdb';

/** Demo databases on TRY_OVDB_BASE_URL a link may name as `<base>/v1/databases/<id>`. */
export const TRY_OVDB_DATABASES: readonly string[] = [
  'adventureworks',
  'adventureworks-postgresql',
  'chinook',
  'chinook-postgresql',
  'countries',
  'employees',
  'employees-postgresql',
  'northwind',
  'northwind-postgresql',
  'pubs',
  'pubs-postgresql',
  'sakila',
  'sakila-postgresql',
  'shipping',
];

/** inGitDB databases on GitHub a link may name by repository URL, each with its pinned OVDB descriptor. */
export const TRY_INGITDB_SOURCES: Readonly<
  Record<string, { readonly id: string; readonly descriptor: string }>
> = {
  'https://github.com/ingitdb/geo-ingitdb': {
    id: 'geo',
    descriptor:
      'https://raw.githubusercontent.com/datatug/datatug-demo-project/50ed33afd0aee803588b186a2a09b36760a7c99e/demo-project-1/fixtures/ovdb/geo-github.ovdb.yaml',
  },
};

type Bound =
  | { readonly kind: 'ovdb'; readonly id: string }
  | { readonly kind: 'ingitdb'; readonly id: string; readonly descriptor: string };

/** The allowlisted source a declared target names, if any. Exact match only (a trailing `/` is tolerated). */
export function bindTryTarget(target: string): Bound | undefined {
  const normalized = target.trim().replace(/\/+$/, '');
  const git = TRY_INGITDB_SOURCES[normalized];
  if (git) return { kind: 'ingitdb', ...git };
  const prefix = `${TRY_OVDB_BASE_URL}/v1/databases/`;
  if (normalized.startsWith(prefix)) {
    const id = normalized.slice(prefix.length);
    if (TRY_OVDB_DATABASES.includes(id)) return { kind: 'ovdb', id };
  }
  return undefined;
}

export type TryTugqlPlan =
  | { readonly ok: true; readonly definition: IQueryDef }
  | { readonly ok: false; readonly diagnostics: readonly TugQLDiagnostic[] };

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** A diagnostic of this page, placed on the first line that mentions `word` (line 1 when none does). */
function diagnostic(source: string, code: string, message: string, word?: string): TugQLDiagnostic {
  const lines = source.split('\n');
  let line = 0;
  if (word) {
    const pattern = new RegExp(`(^|[^A-Za-z0-9_])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`);
    const found = lines.findIndex((text) => pattern.test(text.replace(/--.*$/, '')));
    if (found >= 0) line = found;
  }
  const length = lines[line]?.length ?? 0;
  return {
    code,
    message,
    span: { start: { line: line + 1, column: 1 }, end: { line: line + 1, column: length + 1 } },
  } as TugQLDiagnostic;
}

/** Every source of the query: the root `from` and, recursively, each joined `from`. */
function relationsOf(from: unknown, out: Rec[]): void {
  if (!isRecord(from)) return;
  out.push(from);
  for (const join of Array.isArray(from['joins']) ? from['joins'] : [])
    if (isRecord(join)) relationsOf(join['from'], out);
}

/** Copies the query, renaming database aliases and spelling aggregate names as the structured executor reads them. */
function rewrite(value: unknown, databases: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => rewrite(item, databases));
  if (!isRecord(value)) return value;
  const copy: Rec = {};
  for (const [key, item] of Object.entries(value)) copy[key] = rewrite(item, databases);
  if (typeof copy['database'] === 'string' && typeof copy['name'] === 'string')
    copy['database'] = databases.get(copy['database'].toLowerCase()) ?? copy['database'];
  if (isRecord(copy['aggregate']) && typeof copy['aggregate']['function'] === 'string')
    copy['aggregate'] = { ...copy['aggregate'], function: copy['aggregate']['function'].toLowerCase() };
  return copy;
}

/** Every `{field, source}` reference in the query, by source alias. */
function fieldsBySource(value: unknown, out: Map<string, Set<string>>): void {
  if (Array.isArray(value)) {
    for (const item of value) fieldsBySource(item, out);
    return;
  }
  if (!isRecord(value)) return;
  if (typeof value['field'] === 'string' && typeof value['source'] === 'string') {
    const fields = out.get(value['source']) ?? new Set<string>();
    fields.add(value['field']);
    out.set(value['source'], fields);
  }
  for (const item of Object.values(value)) fieldsBySource(item, out);
}

/**
 * Parses `source` and binds it to allowlisted sources. On success the definition is ready for
 * FederatedQueryService.run; otherwise the diagnostics say what to change, with line numbers.
 */
export function planTryTugql(source: string): TryTugqlPlan {
  const parsed = parseTugQL(source);
  if (parsed.diagnostics.length) return { ok: false, diagnostics: parsed.diagnostics };
  const tree = parsed.document.tree as TugQLTree | undefined;
  if (!tree) return { ok: false, diagnostics: [diagnostic(source, 'empty', 'Write a TugQL query to run.')] };
  const problems: TugQLDiagnostic[] = [];
  if (tree.parameters?.length)
    problems.push(diagnostic(source, 'unsupported_parameters', 'Parameters are not supported here yet: write the values into the query.', 'param'));
  if (tree.definitions?.length) {
    const first = tree.definitions[0] as { readonly name?: string };
    problems.push(diagnostic(source, 'unsupported_definitions',
      'A query run from this page cannot use "with ... as (...)" yet. Join the sources in one query and group the result instead.',
      first.name ?? 'with'));
  }

  // Bind each declared alias through the allowlist.
  const canonical = new Map<string, string>();
  const kinds = new Map<string, Bound>();
  for (const database of tree.databases ?? []) {
    const target = (database as { readonly target?: string }).target;
    if (!target) {
      problems.push(diagnostic(source, 'unbound_database',
        `The database "${database.name}" has no target. Give it one of the public demo sources, e.g. ${database.name} = '${TRY_OVDB_BASE_URL}/v1/databases/chinook'.`,
        database.name));
      continue;
    }
    const bound = bindTryTarget(target);
    if (!bound) {
      problems.push(diagnostic(source, 'unknown_database_target',
        `The database "${database.name}" points to a source this page cannot open. Links run only on the public demo databases (${TRY_OVDB_BASE_URL}/v1/databases/<name> and https://github.com/ingitdb/geo-ingitdb); nothing was fetched.`,
        database.name));
      continue;
    }
    const clash = [...kinds.entries()].find(([, other]) => other.id === bound.id && other.kind !== bound.kind);
    if (clash) {
      problems.push(diagnostic(source, 'conflicting_database_targets',
        `The databases "${clash[0]}" and "${database.name}" name two different sources with the same id "${bound.id}".`, database.name));
      continue;
    }
    canonical.set(database.name.toLowerCase(), bound.id);
    kinds.set(database.name.toLowerCase(), bound);
  }

  const relations: Rec[] = [];
  relationsOf(tree.query['from'], relations);
  for (const relation of relations) {
    const name = typeof relation['name'] === 'string' ? relation['name'] : undefined;
    const database = typeof relation['database'] === 'string' ? relation['database'] : undefined;
    if (!name) {
      problems.push(diagnostic(source, 'unsupported_source', 'Every source must be a table, written as <database>::<table>.', 'from'));
      continue;
    }
    if (!database) {
      if (!tree.definitions?.some((definition) => (definition as { readonly name?: string }).name === name))
        problems.push(diagnostic(source, 'unqualified_source',
          `The source "${name}" names no database. Write it as <database>::${name}, with the database declared in "databases (".`, name));
      continue;
    }
    if (!kinds.has(database.toLowerCase()) && !problems.some((problem) => problem.message.includes(`"${database}"`)))
      problems.push(diagnostic(source, 'undeclared_database',
        `The database "${database}" is not declared. Add it to the "databases (" block with one of the public demo sources.`, database));
  }
  if (!problems.length && relations.length < 2)
    problems.push(diagnostic(source, 'single_source', 'This page runs queries that join two or more sources. Add a join.', 'from'));
  if (problems.length) return { ok: false, diagnostics: problems };

  const query = rewrite(tree.query, canonical) as Rec;
  const fields = new Map<string, Set<string>>();
  fieldsBySource(query, fields);
  const rewritten: Rec[] = [];
  relationsOf(query['from'], rewritten);
  const tables = rewritten.map((relation) => ({
    database: relation['database'] as string,
    name: relation['name'] as string,
    fields: [...(fields.get(String(relation['alias'] ?? relation['name'])) ?? [])],
  }));
  const ovdb = [...kinds.values()].some((bound) => bound.kind === 'ovdb');
  const ingitdb = new Map<string, string>();
  for (const bound of kinds.values()) if (bound.kind === 'ingitdb') ingitdb.set(bound.id, bound.descriptor);
  const definition: IQueryDef = {
    id: 'try-tugql',
    title: 'TugQL link',
    request: { queryType: QueryType.TugQL, text: stringify(query), representation: 'yaml' } as IQueryDef['request'],
    federation: {
      ovdbBaseUrl: TRY_OVDB_BASE_URL,
      ...(ovdb ? { expectedServerIdentity: { baseUrl: TRY_OVDB_BASE_URL, serverId: TRY_OVDB_SERVER_ID } } : {}),
      ...(ingitdb.size
        ? { ingitdbSources: [...ingitdb.entries()].map(([database, descriptor]) => ({ database, descriptor })) }
        : {}),
      tables,
    },
  };
  return { ok: true, definition };
}

/**
 * Hand-editable, account-free embed fragment (`#engine=…&query=…`).
 *
 * The fragment never reaches a server. Fields are form-urlencoded: `+` is a
 * space and `%HH` a UTF-8 byte. Each field appears at most once:
 *
 *   engine            postgres | sqlite | duckdb (required)
 *   v                 engine version; must equal the bundled pin (optional)
 *   title             1..256 UTF-8 bytes (default "QueryDock example")
 *   schema            schema SQL (default empty)
 *   seed              SQL seed, or one or more csv.<table> / json.<table>
 *   query             the SQL to show and run (required)
 *   p.<name>[:<type>] named parameter; type string|number|boolean|null,
 *                     untyped means string (never guessed)
 *   theme             light | dark | auto (embed presentation only)
 *   s                 the compressed portable snapshot, instead of the above
 *
 * Everything is validated with the shared snapshot contract before any engine
 * is constructed.
 */
import {
  PARAMETER_NAME,
  QUERYDOCK_ENGINE_VERSIONS,
  SNAPSHOT_MAX_BYTES,
  exportSnapshot,
  importSeedFile,
  validateSnapshot,
  type QueryDockEngine,
  type QueryDockParameter,
  type QueryDockSeed,
  type QueryDockSnapshot,
  type QueryDockTableSeed,
} from '@datatug/querydock';
import {
  SNAPSHOT_FRAGMENT_MAX_CHARS,
  decodeSnapshotFragment,
  encodeSnapshotFragment,
} from '@datatug/querydock/snapshot-transfer';

export type EmbedTheme = 'light' | 'dark' | 'auto';
export const EMBED_QUERY_ID = 'main';
export const EMBED_QUERY_NAME = 'Query';
export const EMBED_DEFAULT_TITLE = 'QueryDock example';
const ENGINES: readonly QueryDockEngine[] = ['postgres', 'sqlite', 'duckdb'];
const ENGINE_NAMES: Record<QueryDockEngine, string> = {
  postgres: 'PostgreSQL',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
};
const SIMPLE = new Set(['engine', 'v', 'title', 'schema', 'seed', 'query']);
const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).byteLength;

/** A specific, user-facing reason; messages are rendered as text only. */
export class EmbedFragmentError extends Error {}
const fail = (message: string): never => {
  throw new EmbedFragmentError(message);
};
/** Field names are user text: keep messages short and printable. */
const shown = (name: string) =>
  JSON.stringify(name.length > 64 ? name.slice(0, 64) + '…' : name);

function decodePart(raw: string, field: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return fail(
      `${field === '' ? 'A field name' : shown(field)} has invalid percent-encoding. Use %HH UTF-8 bytes, for example %26 for & and %2B for +.`,
    );
  }
}

/** Splits and decodes fields, enforcing the encoded and decoded bounds first. */
export function embedFields(hash: string): Map<string, string> {
  if (hash.length > SNAPSHOT_FRAGMENT_MAX_CHARS)
    fail(
      'This embed link is longer than the 128 KiB limit. Save the example online and use its short link, or make the example smaller.',
    );
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  const fields = new Map<string, string>();
  let total = 0;
  for (const pair of body.split('&')) {
    if (!pair) continue;
    const split = pair.indexOf('=');
    const name = decodePart(split < 0 ? pair : pair.slice(0, split), '');
    const value = decodePart(split < 0 ? '' : pair.slice(split + 1), name);
    if (fields.has(name))
      fail(`The field ${shown(name)} appears more than once. Keep one.`);
    total += bytes(name) + bytes(value);
    if (total > SNAPSHOT_MAX_BYTES)
      fail(
        'The example in this link is larger than the 512 KiB limit. Make the schema, data or query smaller.',
      );
    fields.set(name, value);
  }
  return fields;
}

function isKnown(name: string): boolean {
  return (
    SIMPLE.has(name) ||
    name === 'theme' ||
    name === 's' ||
    /^(?:csv|json|p)\./.test(name)
  );
}

function parameter(spec: string, value: string): [string, QueryDockParameter] {
  const parts = spec.split(':');
  if (parts.length > 2)
    fail(`Parameter field p.${spec} has more than one ":type".`);
  const [name, type = 'string'] = parts;
  if (!PARAMETER_NAME.test(name) || name.length > 128)
    fail(
      `Parameter name ${shown(name)} must start with a letter or _ and use only letters, digits and _.`,
    );
  switch (type) {
    case 'string':
      return [name, { type: 'string', value }];
    case 'number': {
      const number = Number(value);
      if (!NUMBER.test(value) || !Number.isFinite(number))
        fail(
          `p.${name}:number needs a number such as 42 or -1.5, not ${shown(value)}.`,
        );
      return [
        name,
        { type: 'number', value: Object.is(number, -0) ? 0 : number },
      ];
    }
    case 'boolean':
      if (value !== 'true' && value !== 'false')
        fail(`p.${name}:boolean needs true or false, not ${shown(value)}.`);
      return [name, { type: 'boolean', value: value === 'true' }];
    case 'null':
      if (value !== '')
        fail(`p.${name}:null takes no value. Write p.${name}:null= instead.`);
      return [name, { type: 'null', value: null }];
    default:
      return fail(
        `Unsupported parameter type ${shown(type)} in p.${spec}. Use string, number, boolean or null.`,
      );
  }
}

function tableSeed(
  format: 'csv' | 'json',
  table: string,
  content: string,
): QueryDockTableSeed {
  if (!table)
    fail(`${format}.<table> needs a table name, for example ${format}.ships=…`);
  if (format === 'json' && !/^\s*\[/.test(content))
    fail(`json.${table} must be a JSON array of row objects.`);
  let seed: QueryDockSeed;
  try {
    seed = importSeedFile(format, content, `${table}.${format}`, table);
  } catch (error) {
    return fail(
      `${format}.${table} is not valid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (seed.format === 'sql' || seed.tables.length !== 1)
    fail(`json.${table} must be a JSON array of row objects.`);
  return (seed as Exclude<QueryDockSeed, { format: 'sql' }>).tables[0];
}

function readableSnapshot(fields: Map<string, string>): QueryDockSnapshot {
  const engine = fields.get('engine');
  if (engine === undefined)
    fail(
      'Missing engine=. Start the link with engine=postgres, engine=sqlite or engine=duckdb.',
    );
  if (!ENGINES.includes(engine as QueryDockEngine))
    fail(
      `Unsupported engine ${shown(engine as string)}. Use postgres, sqlite or duckdb.`,
    );
  const pinned = engine as QueryDockEngine,
    version = QUERYDOCK_ENGINE_VERSIONS[pinned],
    requested = fields.get('v');
  if (requested !== undefined && requested !== version)
    fail(
      `Unsupported ${ENGINE_NAMES[pinned]} version ${shown(requested)}. This QueryDock runs ${version}; remove v= to use it.`,
    );
  const query = fields.get('query');
  if (query === undefined || !query.trim())
    fail('Missing query=. Add the SQL to run, for example query=SELECT+1.');
  const title = fields.get('title') ?? EMBED_DEFAULT_TITLE;
  if (!title.trim())
    fail('title= is empty. Remove it or give the example a title.');
  if (bytes(title) > 256) fail('title= is longer than 256 bytes.');
  const csv: QueryDockTableSeed[] = [],
    json: QueryDockTableSeed[] = [];
  const parameters: Record<string, QueryDockParameter> = {};
  for (const [name, value] of fields) {
    if (name.startsWith('csv.'))
      csv.push(tableSeed('csv', name.slice(4), value));
    else if (name.startsWith('json.'))
      json.push(tableSeed('json', name.slice(5), value));
    else if (name.startsWith('p.')) {
      const [key, typed] = parameter(name.slice(2), value);
      if (Object.hasOwn(parameters, key))
        fail(
          `Parameter ${key} is given more than once. Keep one p.${key} field.`,
        );
      parameters[key] = typed;
    }
  }
  if (Object.keys(parameters).length > 256)
    fail('A link can carry at most 256 parameters.');
  const sql = fields.get('seed');
  if (
    [sql !== undefined, csv.length > 0, json.length > 0].filter(Boolean)
      .length > 1
  )
    fail(
      'Use one kind of seed data: seed=, csv.<table>= or json.<table>=, not a mix.',
    );
  const seed: QueryDockSeed = csv.length
    ? { format: 'csv', tables: csv }
    : json.length
      ? { format: 'json', tables: json }
      : { format: 'sql', sql: sql ?? '' };
  try {
    return validateSnapshot({
      format: 'querydock-fiddle/1',
      language: 'sql',
      engine: pinned,
      engineVersion: version,
      title,
      schemaSql: fields.get('schema') ?? '',
      seed,
      queries: [
        {
          id: EMBED_QUERY_ID,
          name: EMBED_QUERY_NAME,
          sql: query as string,
          parameters,
        },
      ],
      activeQueryId: EMBED_QUERY_ID,
    });
  } catch (error) {
    return fail(
      `This example is not valid: ${error instanceof Error ? error.message : String(error)}.`,
    );
  }
}

export interface DecodedEmbed {
  readonly snapshot: QueryDockSnapshot;
  readonly theme: EmbedTheme;
  readonly form: 'readable' | 'compressed';
}

/** Validates the whole fragment and returns a detached snapshot; never runs SQL. */
export async function decodeEmbedFragment(
  hash: string,
  signal?: AbortSignal,
): Promise<DecodedEmbed> {
  const fields = embedFields(hash);
  if (!fields.size)
    fail(
      'This embed has no example in its link. Add #engine=sqlite&query=SELECT+1 after /sql/embed.',
    );
  for (const name of fields.keys())
    if (!isKnown(name))
      fail(
        `Unknown field ${shown(name)}. Use engine, v, title, schema, seed, csv.<table>, json.<table>, query, p.<name>, theme or s.`,
      );
  const theme = fields.get('theme') ?? 'auto';
  if (!['light', 'dark', 'auto'].includes(theme))
    fail(`theme= must be light, dark or auto, not ${shown(theme)}.`);
  const compressed = fields.get('s');
  if (compressed === undefined)
    return {
      snapshot: readableSnapshot(fields),
      theme: theme as EmbedTheme,
      form: 'readable',
    };
  if ([...fields.keys()].some((name) => name !== 's' && name !== 'theme'))
    fail(
      'Use either s= or readable fields such as engine= and query=, not both.',
    );
  try {
    return {
      snapshot: await decodeSnapshotFragment('#s=' + compressed, signal),
      theme: theme as EmbedTheme,
      form: 'compressed',
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return fail(
      error instanceof Error ? error.message : 'Invalid s= snapshot fragment.',
    );
  }
}

/** True when the fragment carries a readable embed example (not only s=). */
export function hasReadableEmbed(hash: string): boolean {
  try {
    return embedFields(hash).has('engine');
  } catch {
    return /(?:^#?|&)engine=/.test(hash);
  }
}

/** Remove every embed field, keeping unrelated fields such as the workspace q= selector. */
export function withoutEmbedFields(hash: string): string {
  const kept = (hash.startsWith('#') ? hash.slice(1) : hash)
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const raw = pair.split('=', 1)[0];
      let name: string;
      try {
        name = decodeURIComponent(raw.replace(/\+/g, ' '));
      } catch {
        return true;
      }
      return !isKnown(name);
    });
  return kept.length ? '#' + kept.join('&') : '';
}

/** Readable but still a valid fragment: space as +, unreserved and safe sub-delims kept. */
function encodePart(text: string, name = false): string {
  return encodeURIComponent(text)
    .replace(/%20/g, '+')
    .replace(/%(24|2C|3B|3A|40|2F|3F|3D)/g, (escaped, hex: string) =>
      name && hex === '3D' ? escaped : String.fromCharCode(parseInt(hex, 16)),
    );
}

/** The embed runs one query: the readable form carries the active query only. */
function activeOnly(snapshot: QueryDockSnapshot): QueryDockSnapshot {
  return {
    ...snapshot,
    queries: snapshot.queries.filter((q) => q.id === snapshot.activeQueryId),
  };
}

function readableFragment(snapshot: QueryDockSnapshot): string | undefined {
  if (snapshot.queries.length !== 1) return;
  const [query] = snapshot.queries;
  const fields: [string, string][] = [
    ['engine', snapshot.engine],
    ['title', snapshot.title],
  ];
  if (snapshot.schemaSql) fields.push(['schema', snapshot.schemaSql]);
  if (snapshot.seed.format === 'sql') {
    if (snapshot.seed.sql) fields.push(['seed', snapshot.seed.sql]);
  } else
    for (const table of snapshot.seed.tables)
      fields.push([`${snapshot.seed.format}.${table.table}`, table.content]);
  fields.push(['query', query.sql]);
  for (const [name, value] of Object.entries(query.parameters))
    fields.push(
      value.type === 'string'
        ? [`p.${name}`, value.value]
        : [
            `p.${name}:${value.type}`,
            value.value === null ? '' : String(value.value),
          ],
    );
  return (
    '#' +
    fields
      .map(([name, value]) => `${encodePart(name, true)}=${encodePart(value)}`)
      .join('&')
  );
}

/** The labels the readable form does not carry, normalised for comparison. */
function readableEquivalent(snapshot: QueryDockSnapshot): string {
  const seed: QueryDockSeed =
    snapshot.seed.format === 'sql'
      ? snapshot.seed
      : {
          format: snapshot.seed.format,
          tables: snapshot.seed.tables.map((table) => ({
            ...table,
            fileName: `${table.table}.${snapshot.seed.format}`,
          })),
        };
  return exportSnapshot({
    ...snapshot,
    seed,
    queries: snapshot.queries.map((query) => ({
      ...query,
      id: EMBED_QUERY_ID,
      name: EMBED_QUERY_NAME,
    })),
    activeQueryId: EMBED_QUERY_ID,
  });
}

export type EmbedFragmentResult =
  | {
      readonly kind: 'fragment';
      readonly fragment: string;
      readonly form: 'readable' | 'compressed';
      /** True when the readable form left out the draft's other (inactive) queries. */
      readonly activeOnly: boolean;
    }
  | { readonly kind: 'too-large' };

/**
 * Readable when it carries the active query and all of its inputs exactly within
 * the link limit (other queries are left out, since an embed runs one); else the
 * complete snapshot as s=; never truncated.
 */
export async function encodeEmbedFragment(
  snapshot: QueryDockSnapshot,
  signal?: AbortSignal,
): Promise<EmbedFragmentResult> {
  const active = activeOnly(snapshot);
  const readable = readableFragment(active);
  if (readable && readable.length <= SNAPSHOT_FRAGMENT_MAX_CHARS) {
    try {
      const decoded = await decodeEmbedFragment(readable, signal);
      if (exportSnapshot(decoded.snapshot) === readableEquivalent(active))
        return {
          kind: 'fragment',
          fragment: readable,
          form: 'readable',
          activeOnly: snapshot.queries.length > 1,
        };
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const transfer = await encodeSnapshotFragment(snapshot, signal);
  return transfer.kind === 'fragment'
    ? {
        kind: 'fragment',
        fragment: transfer.fragment,
        form: 'compressed',
        activeOnly: false,
      }
    : { kind: 'too-large' };
}

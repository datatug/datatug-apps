import {
  QueryDispatchError,
  type QueryConnectionDescriptor,
} from './query-dispatch';
import {
  MAX_FILES_PER_RUN,
  MAX_PROJECT_FILE_BYTES,
} from '../project-files/project-file-limits';

export const CONNECTION_CATALOG_LIMITS = Object.freeze({
  files: MAX_FILES_PER_RUN,
  fileBytes: MAX_PROJECT_FILE_BYTES,
  totalBytes: 1024 * 1024,
  entries: 1000,
  concurrency: 4,
});
const FORMAT = 'datatug-demo-connections/v1';
const LOG_FORMAT = 'datatug-log-sources/v1';
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, limit = 2048): value is string =>
  typeof value === 'string' &&
  value.length <= limit &&
  [...value].every(
    (character) =>
      character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
  );
const optionalText = (value: unknown, limit = 2048): boolean =>
  value === undefined || text(value, limit);
const positiveInteger = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;
const hash = (value: unknown): boolean =>
  typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const fail = (path: string, reason: string): never => {
  throw new QueryDispatchError(`Connection catalog ${path} ${reason}.`);
};

/** Limits decoded UTF-8 bytes, including cached reads; never trusts response headers. */
export function connectionCatalogBytes(path: string, value: unknown): number {
  if (typeof value !== 'string')
    return fail(path, 'was listed but could not be read');
  const bytes = new TextEncoder().encode(value).byteLength;
  if (bytes > CONNECTION_CATALOG_LIMITS.fileBytes)
    return fail(path, 'exceeds the project-file size limit');
  return bytes;
}

function descriptor(value: unknown, path: string): QueryConnectionDescriptor {
  if (!record(value) || !text(value['id'], 200) || !value['id'].trim())
    return fail(path, 'has an invalid connection identity');
  for (const key of [
    'title',
    'dataset',
    'storage',
    'source',
    'readiness',
    'query',
    'environment',
  ]) {
    if (!optionalText(value[key]))
      return fail(path, `has an invalid ${key} field`);
  }
  if (value['archived'] !== undefined && typeof value['archived'] !== 'boolean')
    return fail(path, 'has an invalid archived field');
  const environments = value['environments'];
  if (
    environments !== undefined &&
    (!Array.isArray(environments) ||
      environments.length > 1000 ||
      !environments.every((item) => text(item, 200)))
  )
    return fail(path, 'has invalid environments');
  if (value['fixtureSha256'] !== undefined && !hash(value['fixtureSha256']))
    return fail(path, 'has an invalid fixture hash');
  const fixture = value['browserFixture'];
  if (fixture !== undefined) {
    if (
      !record(fixture) ||
      !text(fixture['url']) ||
      !fixture['url'] ||
      (fixture['bytes'] !== undefined && !positiveInteger(fixture['bytes']))
    )
      return fail(path, 'has an invalid browser fixture');
    const rights = fixture['sourceRights'];
    if (
      rights !== undefined &&
      (!record(rights) ||
        !text(rights['url']) ||
        !rights['url'] ||
        !positiveInteger(rights['bytes']) ||
        !hash(rights['sha256']))
    )
      return fail(path, 'has invalid source-rights evidence');
  }
  // Extra versioned metadata (e.g. tags, manifest, schemaMeanings) stays opaque.
  // It is not runtime authority; the existing planner/runner still validates admission.
  return { ...value } as unknown as QueryConnectionDescriptor;
}

/** JSON.parse does not detect duplicate JSON object keys; connection ID duplicates are checked below. */
export function decodeConnectionCatalog(
  path: string,
  value: unknown,
): readonly QueryConnectionDescriptor[] {
  connectionCatalogBytes(path, value);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value as string);
  } catch {
    return fail(path, 'is not valid JSON');
  }
  if (!record(parsed)) return fail(path, 'has an unsupported layout');
  if (parsed['format'] === LOG_FORMAT) {
    if (
      !Array.isArray(parsed['sources']) ||
      parsed['connections'] !== undefined
    )
      return fail(path, 'has an invalid log-source layout');
    return [];
  }
  if (parsed['format'] !== undefined && parsed['format'] !== FORMAT)
    return fail(path, 'uses an unsupported format');
  if (
    !Array.isArray(parsed['connections']) ||
    parsed['connections'].length > CONNECTION_CATALOG_LIMITS.entries
  )
    return fail(path, 'has an invalid or oversized connections list');
  return parsed['connections'].map((item) => descriptor(item, path));
}

export function mergeConnectionCatalogs(
  catalogs: readonly (readonly QueryConnectionDescriptor[])[],
): readonly QueryConnectionDescriptor[] {
  const ids = new Set<string>();
  const result: QueryConnectionDescriptor[] = [];
  for (const catalog of catalogs)
    for (const connection of catalog) {
      if (typeof connection.id !== 'string' || ids.has(connection.id))
        throw new QueryDispatchError(
          'The project connection catalog contains duplicate or invalid identities.',
        );
      ids.add(connection.id);
      result.push(connection);
      if (result.length > CONNECTION_CATALOG_LIMITS.entries)
        throw new QueryDispatchError(
          'The project connection catalog exceeds the connection count limit.',
        );
    }
  return result;
}

import { demoSqliteDatasetIds } from '../queries/demo-sqlite-catalog';
export type NativeRecordKey = Readonly<Record<string, string | number | boolean>>;
type Params = { get(name: string): string | null };

export function parseNativeRecordKey(value: string | null): NativeRecordKey | undefined {
  if (!value || value.length > 2048) return undefined;
  try {
    const key: unknown = JSON.parse(value);
    if (!key || typeof key !== 'object' || Array.isArray(key) || !Object.keys(key).length || Object.keys(key).length > 16) return undefined;
    if (!Object.entries(key).every(([name, field]) => name.length > 0 && name.length <= 256 && (typeof field === 'string' && field.length <= 1024 || typeof field === 'boolean' || typeof field === 'number' && Number.isSafeInteger(field)))) return undefined;
    return key as NativeRecordKey;
  } catch { return undefined; }
}

/** Source-specific protocol admission stays outside the domain-neutral browser UI. */
export function demoOriginContext(params: Params, dataset: string | undefined, table: string | undefined, sha256: string | undefined) {
  const result = { backHref: undefined as string | undefined, revision: '', message: '', mismatch: false, record: parseNativeRecordKey(params.get('recordKey')) };
  if (!dataset || !table) return result;
  result.backHref = demoDbReturnHref(params.get('returnTo'), dataset, table);
  const revision = params.get('sourceRevision');
  result.revision = revision && /^[a-f0-9]{40}$/.test(revision) ? revision : '';
  const expected = params.get('sourceSha256');
  if (expected && /^[a-f0-9]{64}$/.test(expected)) {
    result.mismatch = expected !== sha256;
    result.message = result.mismatch ? 'This browser copy uses a different source fixture from the linked page. Return to the source to inspect its version.' : 'The requested fixture checksum matches. This editable browser copy may include your local changes.';
  } else if (result.backHref) result.message = 'This is an editable browser copy. The source link did not include a verifiable fixture checksum.';
  if (params.get('sourceFilter')) result.message += ' The source page retains your row search and filters; this browser opens the table’s first page instead of applying that search.';
  if (params.get('recordKey') && !result.record) result.message += ' The selected record link is invalid; no record was selected.';
  return result;
}

const DEMODB_DATASETS = new Set<string>([...demoSqliteDatasetIds,'shipping-logs']);
export function demoDbReturnHref(requested: string | null, dataset: string, table: string): string | undefined {
  if (!requested || requested.length > 8192 || !table || table.length > 256 || !DEMODB_DATASETS.has(dataset)) return;
  try {
    const url = new URL(requested);
    const id = url.hostname.replace(/\.demodb\.dev$/u,'');
    const profilePath = ['/', '/tables/', '/learn/'].includes(url.pathname) || /^\/tables\/[^/]+\/$/u.test(url.pathname);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname.endsWith('.demodb.dev') && DEMODB_DATASETS.has(id) && profilePath || url.hostname === 'demodb.dev' && url.pathname === '/concepts/')) return url.href;
  } catch { /* Untrusted return addresses never become navigation targets. */ }
  return;
}

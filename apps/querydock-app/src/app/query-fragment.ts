import { SNAPSHOT_FRAGMENT_MAX_CHARS } from '@datatug/querydock/snapshot-transfer';
import { exportSnapshot, type QueryDockSnapshot } from '@datatug/querydock';

function parts(hash: string): string[] {
  if (hash.length > SNAPSHOT_FRAGMENT_MAX_CHARS)
    throw new Error('Fragment exceeds the supported size.');
  return hash && hash !== '#' ? hash.replace(/^#/, '').split('&') : [];
}
function key(pair: string): string {
  try {
    return decodeURIComponent(pair.split('=', 1)[0].replace(/\+/g, ' '));
  } catch {
    return '';
  }
}
export function fragmentValues(hash: string, name: string): string[] {
  return parts(hash)
    .filter((pair) => key(pair) === name)
    .map((pair) =>
      pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : '',
    );
}
/** Retain unrelated fields, ordering, duplicates and their original encoded bytes. */
export function withFragmentValue(
  hash: string,
  name: string,
  value?: string,
): string {
  const other = parts(hash).filter((pair) => key(pair) !== name);
  if (value !== undefined)
    other.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  const result = other.length ? '#' + other.join('&') : '';
  if (result.length > SNAPSHOT_FRAGMENT_MAX_CHARS)
    throw new Error('Fragment exceeds the supported size.');
  return result;
}
export function queryFromFragment(
  hash: string,
  snapshot: QueryDockSnapshot,
): string | undefined {
  const values = fragmentValues(hash, 'q');
  if (values.length !== 1) return;
  let value: string;
  try {
    value = decodeURIComponent(values[0].replace(/\+/g, ' '));
  } catch {
    return;
  }
  if (!value || value.length > 128) return;
  const exact = snapshot.queries.find((query) => query.id === value);
  if (exact) return exact.id;
  if (!/^[1-9][0-9]{0,2}$/.test(value)) return;
  return snapshot.queries[Number(value) - 1]?.id;
}
export function sourceAddress(address: string): string {
  const url = new URL(address);
  if (url.hash.length > SNAPSHOT_FRAGMENT_MAX_CHARS) return url.href;
  const snapshots = fragmentValues(url.hash, 's');
  url.hash =
    snapshots.length === 1
      ? '#s=' + snapshots[0]
      : snapshots.length
        ? url.hash
        : fragmentValues(url.hash, 'engine').length
          ? // A readable embed fragment is the source; only q= is view state.
            withFragmentValue(url.hash, 'q')
          : '';
  return url.href;
}
/** View selection changes URL state, never the actual saved snapshot digest. */
export function queryContentFingerprint(
  snapshot: QueryDockSnapshot | string,
): string {
  return JSON.stringify({
    ...JSON.parse(
      typeof snapshot === 'string' ? snapshot : exportSnapshot(snapshot),
    ),
    activeQueryId: '',
  });
}
export function incomingSnapshotFragment(hash: string): string | undefined {
  const values = fragmentValues(hash, 's');
  if (!values.length) return;
  if (values.length !== 1)
    throw new Error('Snapshot fragment must contain one s parameter.');
  return '#s=' + values[0];
}

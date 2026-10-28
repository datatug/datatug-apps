export type Scalar = string | number | boolean | null;
export type GridState = { q: string; sort: string; desc: boolean; page: number; filter: Record<string, Scalar>; record?: Record<string, Scalar> };
export const emptyGridState = (): GridState => ({ q: '', sort: '', desc: false, page: 0, filter: {} });
const scalar = (value: unknown): value is Scalar => value === null || typeof value === 'string' && value.length <= 1024 || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
function fields(value: unknown, columns: string[]): Record<string, Scalar> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 128) throw new Error('Invalid table filter.');
  if (!Object.entries(value).every(([key, item]) => columns.includes(key) && scalar(item))) throw new Error('This table link names an unavailable field or value.');
  return value as Record<string, Scalar>;
}
export function readGridState(search: string, key: string, columns: string[]): GridState {
  const value = new URLSearchParams(search).get(key);
  if (value === null) return emptyGridState();
  if (value.length > 4096) throw new Error('This table link is too large.');
  const input: unknown = JSON.parse(value);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid table link.');
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some((name) => !['q','sort','desc','page','filter','record'].includes(name))) throw new Error('This table link uses unsupported filters.');
  if (data['q'] !== undefined && (typeof data['q'] !== 'string' || data['q'].length > 256)) throw new Error('Invalid row search.');
  if (data['sort'] !== undefined && (typeof data['sort'] !== 'string' || data['sort'] !== '' && !columns.includes(data['sort']))) throw new Error('Invalid sort column.');
  if (data['desc'] !== undefined && typeof data['desc'] !== 'boolean') throw new Error('Invalid sort direction.');
  if (data['page'] !== undefined && (typeof data['page'] !== 'number' || !Number.isInteger(data['page']) || data['page'] < 0 || data['page'] > 1000000)) throw new Error('Invalid table page.');
  return { q: data['q'] as string ?? '', sort: data['sort'] as string ?? '', desc: data['desc'] as boolean ?? false, page: data['page'] as number ?? 0, filter: data['filter'] === undefined ? {} : fields(data['filter'], columns), ...(data['record'] === undefined ? {} : { record: fields(data['record'], columns) }) };
}
export function matchesFields(row: Record<string, unknown>, filter: Record<string, Scalar>): boolean {
  return Object.entries(filter).every(([key, value]) => Object.hasOwn(row, key) && row[key] === value);
}
export function recordKey(row: Record<string, unknown>, keys: string[]): Record<string, Scalar> | undefined {
  if (!keys.length || keys.length > 16 || keys.some((key) => key.length > 256) || !keys.every((key) => Object.hasOwn(row, key) && row[key] !== null && scalar(row[key]) && (typeof row[key] !== 'number' || Number.isSafeInteger(row[key])))) return undefined;
  const key = Object.fromEntries(keys.map((field) => [field, row[field] as Scalar]));
  return JSON.stringify(key).length <= 2048 ? key : undefined;
}
export type RowRelation = { href: string; bindings: { local: string; remote: string }[] };
export function relatedRowHref(row: Record<string, unknown>, column: string, relations: RowRelation[], base: string): string | null {
  const relation = relations.find((candidate) => candidate.bindings.some((binding) => binding.local === column));
  if (!relation?.bindings.length || relation.bindings.some((binding) => !Object.hasOwn(row, binding.local) || row[binding.local] === null || !scalar(row[binding.local]) || typeof row[binding.local] === 'number' && !Number.isSafeInteger(row[binding.local]))) return null;
  let href: URL, origin: URL;
  try { href = new URL(relation.href, base); origin = new URL(base); } catch { return null; }
  if (href.origin !== origin.origin || href.username || href.password || !href.pathname.startsWith('/tables/')) return null;
  const filter = Object.fromEntries(relation.bindings.map((binding) => [binding.remote, row[binding.local]]));
  const state = JSON.stringify({ filter });
  if (state.length > 4096) return null;
  href.searchParams.set('rows', state);
  href.hash = 'data';
  return href.href;
}

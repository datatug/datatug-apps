import {
  canonicalizeJson,
  type JsonValue,
  type QueryDockSnapshot,
} from '@datatug/querydock';

export interface RevisionDifference {
  readonly field: string;
  readonly before: string;
  readonly after: string;
  readonly clipped: boolean;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly excerptStart: number;
}
/** Linear field comparison, bounded display; never HTML or a quadratic line diff. */
export function revisionDiff(
  before: QueryDockSnapshot,
  after: QueryDockSnapshot,
) {
  const fields = (snapshot: QueryDockSnapshot): Map<string, string> => {
    const values = new Map<string, string>();
    const add = (field: string, value: unknown) =>
      values.set(
        field,
        typeof value === 'string'
          ? value
          : canonicalizeJson(value as JsonValue),
      );
    for (const key of [
      'format',
      'language',
      'title',
      'engine',
      'engineVersion',
      'schemaSql',
      'seed',
      'activeQueryId',
    ] as const)
      add(key, snapshot[key]);
    add(
      'query order',
      snapshot.queries.map((query) => query.id),
    );
    for (const query of snapshot.queries) {
      add(`query ${query.id} · name`, query.name);
      add(`query ${query.id} · SQL`, query.sql);
      add(`query ${query.id} · parameters`, query.parameters);
    }
    return values;
  };
  const left = fields(before),
    right = fields(after);
  const changes: RevisionDifference[] = [];
  let changedFields = 0;
  for (const field of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(field),
      b = right.get(field);
    if (a === b) continue;
    changedFields++;
    if (changes.length >= 32) continue;
    const old = a ?? '',
      current = b ?? '';
    let firstDifference = 0;
    while (
      firstDifference < old.length &&
      firstDifference < current.length &&
      old[firstDifference] === current[firstDifference]
    )
      firstDifference++;
    const excerptStart = Math.max(0, firstDifference - 192);
    changes.push({
      field,
      before: old.slice(excerptStart, excerptStart + 768),
      after: current.slice(excerptStart, excerptStart + 768),
      clipped: excerptStart > 0 || old.length > 768 || current.length > 768,
      kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed',
      excerptStart,
    });
  }
  return {
    changes,
    changedFields,
    truncated:
      changedFields > changes.length ||
      changes.some((change) => change.clipped),
  };
}

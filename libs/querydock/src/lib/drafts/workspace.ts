import type { QueryDockSnapshot } from '../snapshot';
import { QUERY_ID } from '../snapshot';
import { validateSnapshot } from '../snapshot-codec';
import { SnapshotError } from '../strict-json';

export interface QueryDockDraft {
  readonly id: string;
  readonly snapshot: QueryDockSnapshot;
}
export interface QueryDockDraftWorkspace {
  readonly format: 'querydock-drafts/1';
  readonly drafts: readonly QueryDockDraft[];
  readonly activeFiddleId: string;
}
export const MAX_LOCAL_FIDDLES = 128;
function record(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw new SnapshotError('Invalid local draft record.');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (
    Object.getOwnPropertySymbols(value).length ||
    Object.keys(descriptors).length !== keys.length ||
    keys.some(
      (key) =>
        !Object.hasOwn(descriptors, key) ||
        !('value' in descriptors[key]) ||
        !descriptors[key].enumerable,
    )
  )
    throw new SnapshotError('Invalid local draft fields.');
  return value as Record<string, unknown>;
}
export function validateDraftWorkspace(
  value: unknown,
): QueryDockDraftWorkspace {
  const data = record(value, ['format', 'drafts', 'activeFiddleId']);
  if (
    data['format'] !== 'querydock-drafts/1' ||
    !Array.isArray(data['drafts']) ||
    data['drafts'].length < 1 ||
    data['drafts'].length > MAX_LOCAL_FIDDLES
  )
    throw new SnapshotError('Unsupported or invalid local draft workspace.');
  const drafts: QueryDockDraft[] = [];
  for (const input of data['drafts']) {
    const draft = record(input, ['id', 'snapshot']);
    if (
      typeof draft['id'] !== 'string' ||
      !QUERY_ID.test(draft['id']) ||
      drafts.some((other) => other.id === draft['id'])
    )
      throw new SnapshotError('Invalid or duplicate local fiddle ID.');
    drafts.push({
      id: draft['id'],
      snapshot: validateSnapshot(draft['snapshot']),
    });
  }
  if (
    typeof data['activeFiddleId'] !== 'string' ||
    !drafts.some((draft) => draft.id === data['activeFiddleId'])
  )
    throw new SnapshotError('Active local fiddle does not exist.');
  return {
    format: 'querydock-drafts/1',
    drafts,
    activeFiddleId: data['activeFiddleId'],
  };
}
/** Prevent consumers from mutating nested objects without scheduling autosave. */
export function freezeDraftWorkspace(
  value: QueryDockDraftWorkspace,
): QueryDockDraftWorkspace {
  const freeze = (item: unknown): void => {
    if (!item || typeof item !== 'object' || Object.isFrozen(item)) return;
    for (const child of Object.values(item)) freeze(child);
    Object.freeze(item);
  };
  freeze(value);
  return value;
}

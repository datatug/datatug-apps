export interface ProjectObjectRef {
  readonly kind: string;
  readonly id: string;
}
/** Permission context never partitions the project-wide reference graph. */
export interface ProjectLifecycleContext {
  readonly environment?: string;
}
export interface ProjectUsageItem {
  readonly ref?: ProjectObjectRef;
  readonly title?: string;
  readonly archived: boolean;
  readonly historical?: boolean;
  readonly restricted?: boolean;
}
export interface ProjectLifecycleReview {
  /** Provider verified visibility changes independently from the complete deletion reference graph. */
  readonly archiveSupported?: boolean;
  readonly revision: string;
  readonly complete: boolean;
  readonly target: ProjectUsageItem;
  readonly incoming: readonly ProjectUsageItem[];
  readonly canArchive: boolean;
  readonly canDelete: boolean;
  readonly canRestore: boolean;
}
export type ProjectLifecycleAction = 'archive' | 'restore' | 'delete';
export function lifecycleObjectLabel(kind: string | undefined): string {
  return kind?.replaceAll('-', ' ') || 'item';
}
export interface ProjectLifecycleWrite extends ProjectLifecycleContext {
  readonly operationId: string;
  readonly expectedRevision: string;
  readonly change: {
    readonly object: ProjectObjectRef;
    readonly action: ProjectLifecycleAction;
  };
}
export interface ProjectLifecycleAck {
  readonly operationId: string;
  readonly revision: string;
  readonly change: ProjectLifecycleWrite['change'];
}
export interface ProjectLifecycleCatalog {
  readonly archiveSupported?: boolean;
  readonly revision: string;
  readonly complete: boolean;
  readonly items: readonly ProjectUsageItem[];
}
export const projectLifecycleKinds = [
  'query',
  'query-folder',
  'board',
  'card',
  'check',
  'validator',
  'query-validator',
  'entity',
  'meaning',
  'environment',
  'connection',
  'database',
  'server',
  'scenario',
  'case',
  'incident',
  'watch',
  'work',
  'session',
  'data-model',
] as const;
export function lifecycleGroupLabel(kind: string | undefined): string {
  const labels: Readonly<Record<string, string>> = {
    query: 'Queries',
    'query-folder': 'Query folders',
    board: 'Boards',
    card: 'Cards',
    check: 'Checks',
    validator: 'Validators',
    entity: 'Entities',
    meaning: 'Meanings',
    favorite: 'Favorites',
    environment: 'Environments',
    connection: 'Connections',
    database: 'Databases',
    server: 'Servers',
    scenario: 'Scenarios',
    case: 'Cases',
    incident: 'Incidents',
    watch: 'Watches',
    work: 'Work items',
    session: 'Sessions',
    'data-model': 'Data models',
    execution: 'Executions',
    run: 'Runs',
    snapshot: 'Snapshots',
  };
  return kind ? labels[kind] || 'Items' : 'Items';
}
/** A catalog is display-only; every action still needs a fresh usage review. */
export function validLifecycleCatalog(
  value: ProjectLifecycleCatalog,
  archived: boolean,
): boolean {
  if (
    !value ||
    typeof value.complete !== 'boolean' ||
    (value.archiveSupported !== undefined &&
      typeof value.archiveSupported !== 'boolean') ||
    typeof value.revision !== 'string' ||
    !value.revision.trim() ||
    value.revision.length > 512 ||
    !Array.isArray(value.items) ||
    value.items.length > 10000
  )
    return false;
  const seen = new Set<string>();
  return value.items.every((item: ProjectUsageItem) => {
    const ref = item?.ref;
    if (
      !ref ||
      !(projectLifecycleKinds as readonly string[]).includes(ref.kind) ||
      typeof ref.id !== 'string' ||
      !ref.id ||
      ref.id.length > 512 ||
      ref.id.trim() !== ref.id ||
      ref.id.includes('\0') ||
      /[\\\r\n]/.test(ref.id) ||
      ref.id
        .split('/')
        .some((part) => !part || part === '.' || part === '..') ||
      item.archived !== archived ||
      item.historical ||
      item.restricted ||
      (item.title !== undefined &&
        (typeof item.title !== 'string' || item.title.length > 10000))
    )
      return false;
    const key = JSON.stringify([ref.kind, ref.id]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function sameProjectObject(
  a: ProjectObjectRef | undefined,
  b: ProjectObjectRef,
): boolean {
  return a?.kind === b.kind && a.id === b.id;
}
/** An absent or malformed capability response never enables a destructive action. */
export function validLifecycleReview(
  value: ProjectLifecycleReview,
  object: ProjectObjectRef,
): boolean {
  return (
    !!value &&
    typeof value.complete === 'boolean' &&
    (value.archiveSupported === undefined ||
      typeof value.archiveSupported === 'boolean') &&
    typeof value.revision === 'string' &&
    value.revision.length > 0 &&
    value.revision.length <= 512 &&
    !!value.target &&
    sameProjectObject(value.target.ref, object) &&
    typeof value.target.archived === 'boolean' &&
    Array.isArray(value.incoming) &&
    value.incoming.length <= 10000 &&
    value.incoming.every(
      (item) =>
        !!item &&
        typeof item.archived === 'boolean' &&
        (item.historical === undefined ||
          typeof item.historical === 'boolean') &&
        (item.restricted === true ||
          (!!item.ref &&
            typeof item.ref.kind === 'string' &&
            typeof item.ref.id === 'string')),
    ) &&
    [value.canArchive, value.canDelete, value.canRestore].every(
      (flag) => typeof flag === 'boolean',
    )
  );
}

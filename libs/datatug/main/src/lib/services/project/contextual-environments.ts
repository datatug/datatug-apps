import { IProjectRef } from '../../core/project-context';
import {
  IEnvironmentFull,
  IEnvironmentPresentation,
} from '../../models/definition/environments';
import { assertScalarString } from '../../models/definition/environment-order';
import { localProjectStoreId } from './local-project-api.service';

export interface ContextualEnvironmentView {
  readonly items: IEnvironmentFull[];
  readonly contextualReadOnly: true;
  readonly reason: string;
}

export function contextualEnvironmentReadRef(ref: IProjectRef): boolean {
  return (
    id(ref.projectId, 512) &&
    ref.spaceID === undefined &&
    ref.projectApi === undefined &&
    ref.branch === undefined &&
    localProjectStoreId(ref.storeId) !== undefined
  );
}

/** A bound read projection is never an owning EnvironmentState or a management grant. */
export function contextualEnvironmentView(
  raw: unknown,
  ref: IProjectRef,
): ContextualEnvironmentView {
  const fail = () => {
    throw new Error(
      'Contextual environments are unavailable. Reconnect an updated DataTug agent and retry.',
    );
  };
  const full = record(raw);
  const marker = record(full?.['contextualEnvironments']);
  const scope = record(marker?.['scope']);
  if (
    !contextualEnvironmentReadRef(ref) ||
    !full ||
    full['id'] !== ref.projectId ||
    !marker ||
    marker['version'] !== 1 ||
    !scope ||
    !keys(scope, ['projectId', 'environmentId', 'catalogId']) ||
    scope['projectId'] !== ref.projectId ||
    !id(scope['projectId'], 512) ||
    !id(scope['environmentId']) ||
    !id(scope['catalogId'], 512)
  )
    return fail();
  if (marker['status'] === 'unavailable') {
    if (
      !keys(marker, ['version', 'status', 'scope', 'reasonCode']) ||
      !['TEMPORARILY_UNAVAILABLE', 'INVALID_REQUEST'].includes(
        String(marker['reasonCode']),
      )
    )
      return fail();
    return fail();
  }
  const parent = record(marker['parent']);
  if (
    marker['status'] !== 'available' ||
    !keys(marker, ['version', 'status', 'scope', 'parent', 'items']) ||
    !parent ||
    !keys(parent, ['archived', 'readOnly']) ||
    typeof parent['archived'] !== 'boolean' ||
    parent['readOnly'] !== true ||
    !Array.isArray(marker['items'])
  )
    return fail();
  const environments = full['environments'];
  if (!Array.isArray(environments) || environments.length !== 1) return fail();
  const bound = record(environments[0]);
  const servers = bound?.['dbServers'];
  if (
    bound?.['id'] !== scope['environmentId'] ||
    !Array.isArray(servers) ||
    servers.length !== 1
  )
    return fail();
  const catalogs = record(servers[0])?.['catalogs'];
  if (
    !Array.isArray(catalogs) ||
    catalogs.length !== 1 ||
    catalogs[0] !== scope['catalogId']
  )
    return fail();
  const seen = new Set<string>();
  const items = marker['items'].map((value): IEnvironmentFull => {
    const row = record(value);
    if (
      !row ||
      !keys(row, ['id'], ['title', 'presentation']) ||
      !id(row['id']) ||
      row['id'] !== scope['environmentId'] ||
      seen.has(row['id']) ||
      (row['title'] !== undefined && !text(row['title'], 256))
    )
      return fail();
    seen.add(row['id']);
    let presentation: IEnvironmentPresentation | undefined;
    if (row['presentation'] !== undefined) {
      const display = record(row['presentation']);
      if (
        !display ||
        !keys(display, [], ['label', 'icon', 'tone']) ||
        (display['label'] !== undefined && !text(display['label'], 256)) ||
        (display['icon'] !== undefined &&
          (typeof display['icon'] !== 'string' ||
            ![
              'globe-outline',
              'desktop-outline',
              'flask-outline',
              'cloud-outline',
              'shield-checkmark-outline',
              'warning-outline',
            ].includes(display['icon']))) ||
        (display['tone'] !== undefined &&
          (typeof display['tone'] !== 'string' ||
            !['neutral', 'primary', 'success', 'warning', 'danger'].includes(
              display['tone'],
            )))
      )
        return fail();
      presentation = display as IEnvironmentPresentation;
    }
    return {
      id: row['id'],
      title: typeof row['title'] === 'string' ? row['title'] : row['id'],
      ...(presentation ? { presentation: { ...presentation } } : {}),
    };
  });
  return {
    items,
    contextualReadOnly: true,
    reason: parent['archived']
      ? 'This project is archived. Its authorized environments remain readable; environment management is unavailable in this read-only context.'
      : 'These environments are available in a read-only project context. Environment management requires separate access.',
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function keys(
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = [],
): boolean {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every(
      (key) => required.includes(key) || optional.includes(key),
    )
  );
}
function containsControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
function text(value: unknown, limit: number): value is string {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    containsControlCharacters(value)
  )
    return false;
  try {
    assertScalarString(value);
    return true;
  } catch {
    return false;
  }
}
function id(value: unknown, limit = 128): value is string {
  return (
    text(value, limit) &&
    value.length > 0 &&
    value.trim() === value &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/]/u.test(value)
  );
}

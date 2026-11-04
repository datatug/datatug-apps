import {
  exactKeys,
  ControlledConnection,
} from '../controlled/controlled-access-config';
import {
  TableEnvelopeBinding,
  tableCanonical,
} from '../controlled/table-envelope';

export type HostedTableDescriptor =
  | { readonly status: 'absent' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'available';
      readonly connection: ControlledConnection;
      readonly fingerprint: TableEnvelopeBinding['fingerprint'];
    };
const unavailable: HostedTableDescriptor = { status: 'unavailable' };
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}(?![\s\S])/.test(v);
/** Presence is a routing decision, never permission. Only a successful supported discovery proves absence. */
export function hostedTableDescriptor(catalog: unknown): HostedTableDescriptor {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog))
    return unavailable;
  const result = catalog as Record<string, unknown>;
  if (!Array.isArray(result['tables']) || !Array.isArray(result['views']))
    return unavailable;
  if (!Object.hasOwn(result, 'hostedTableRead')) return { status: 'absent' };
  const value = result['hostedTableRead'];
  if (
    exactKeys(value, ['version', 'status', 'reasonCode']) &&
    value['version'] === 1 &&
    value['status'] === 'unavailable' &&
    value['reasonCode'] === 'source-binding-unavailable'
  )
    return unavailable;
  if (
    !exactKeys(value, [
      'version',
      'status',
      'spaceID',
      'projectId',
      'connectionId',
      'fingerprint',
    ]) ||
    value['version'] !== 1 ||
    value['status'] !== 'available' ||
    !id(value['spaceID']) ||
    !id(value['projectId']) ||
    !id(value['connectionId'])
  )
    return unavailable;
  const fp = value['fingerprint'];
  if (
    !exactKeys(fp, ['engine', 'database', 'engineIdentity']) ||
    fp['engine'] !== 'sqlite' ||
    typeof fp['database'] !== 'string' ||
    !tableCanonical(fp['database']) ||
    typeof fp['engineIdentity'] !== 'string' ||
    !/^sqlite-file-route-v1:[a-f0-9]{64}(?![\s\S])/.test(fp['engineIdentity'])
  )
    return unavailable;
  return {
    status: 'available',
    connection: {
      spaceID: value['spaceID'],
      projectId: value['projectId'],
      connectionId: value['connectionId'],
    },
    fingerprint: {
      engine: 'sqlite',
      database: fp['database'],
      engineIdentity: fp['engineIdentity'],
    },
  };
}
/** A later missing marker in the same native source visit cannot restore legacy dispatch. */
export class HostedTableVisit {
  private present = false;
  decode(catalog: unknown): HostedTableDescriptor {
    const marker =
      !!catalog &&
      typeof catalog === 'object' &&
      Object.hasOwn(catalog, 'hostedTableRead');
    this.present ||= marker;
    const result = hostedTableDescriptor(catalog);
    return this.present && result.status === 'absent' ? unavailable : result;
  }
}

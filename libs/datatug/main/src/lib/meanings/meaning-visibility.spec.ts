import { describe, expect, it } from 'vitest';
import {
  activeMeaningEntities,
  activeMeaningFields,
  archivedMeaningsFromDiscovery,
} from './meaning-visibility';
import type {
  MeaningEntity,
  ProjectMeaningsCatalog,
} from './project-meanings-contract';

const entities: readonly MeaningEntity[] = [
  {
    documentId: 'project',
    conceptId: 'customer',
    name: 'Customer',
    description: 'Buyer',
    origin: 'project',
    resources: [],
    fields: [
      {
        documentId: 'project',
        conceptId: 'customer-id',
        name: 'Customer ID',
        description: 'Stable buyer identity',
        resources: [{ kind: 'query', id: 'orders', title: 'Orders' }],
      },
    ],
  },
];
const archived = (...ids: string[]): ReadonlySet<string> =>
  new Set(ids.map((id) => JSON.stringify(['meaning', id])));

describe('meaning discovery visibility', () => {
  it('keeps discovery closed when visibility is unavailable without changing selected definitions', () => {
    expect(activeMeaningEntities(entities, undefined)).toEqual([]);
    expect(activeMeaningFields(entities[0].fields, undefined)).toEqual([]);
    expect(entities[0].fields[0].resources[0].id).toBe('orders');
  });
  it('hides archived parents with nested fields without changing the complete catalog', () => {
    const before = JSON.stringify(entities);
    expect(
      activeMeaningEntities(entities, archived('project/customer')),
    ).toEqual([]);
    expect(JSON.stringify(entities)).toBe(before);
    expect(entities[0].fields[0].resources[0].id).toBe('orders');
  });
  it('filters an active parent’s archived fields while retaining the selected field metadata and references', () => {
    const hidden = archived('project/customer-id');
    expect(activeMeaningEntities(entities, hidden)[0].fields).toEqual([]);
    expect(activeMeaningFields(entities[0].fields, hidden)).toEqual([]);
    expect(entities[0].fields[0].description).toBe('Stable buyer identity');
    expect(entities[0].fields[0].resources).toHaveLength(1);
    expect(activeMeaningEntities(entities, archived())[0].fields[0]).toBe(
      entities[0].fields[0],
    );
  });
  it('matches the exact document and kind so imported concepts with the same ID remain visible', () => {
    const imported: MeaningEntity = {
      ...entities[0],
      documentId: 'source',
      fields: [],
    };
    expect(
      activeMeaningEntities(
        [...entities, imported],
        archived('project/customer'),
      ),
    ).toEqual([imported]);
    expect(
      activeMeaningEntities(
        entities,
        new Set([JSON.stringify(['entity', 'project/customer'])]),
      ),
    ).toEqual(entities);
  });
});

describe('ordinary meaning projection admission', () => {
  const full: ProjectMeaningsCatalog = {
    version: 1,
    scope: { storage: 'local', project: 'mine', branch: 'main' },
    revision: 'r1',
    writable: false,
    referencesComplete: false,
    entities,
  };
  it('hides only missing project identities while preserving full retained references and imported/query identities', () => {
    const external = {
      ...entities[0],
      documentId: 'query/orders',
      origin: 'query' as const,
      fields: [],
    };
    const complete = { ...full, entities: [...entities, external] };
    const active = {
      ...full,
      entities: [{ ...entities[0], fields: [] }, external],
    };
    const hidden = archivedMeaningsFromDiscovery(complete, active);
    expect(activeMeaningEntities(complete.entities, hidden)[0].fields).toEqual(
      [],
    );
    expect(activeMeaningEntities(complete.entities, hidden)[1]).toEqual(
      external,
    );
    expect(complete.entities[0].fields[0].resources[0].id).toBe('orders');
    expect(
      archivedMeaningsFromDiscovery(complete, { ...full, entities: [] }),
    ).toEqual(archived('project/customer', 'project/customer-id'));
  });
  it.each(['revision', 'scope', 'authority', 'unknown'] as const)(
    'refuses %s mismatch instead of publishing an unverified active list',
    (kind) => {
      const active =
        kind === 'revision'
          ? { ...full, revision: 'new' }
          : kind === 'scope'
            ? { ...full, scope: { ...full.scope, branch: 'foreign' } }
            : kind === 'authority'
              ? { ...full, writable: true }
              : {
                  ...full,
                  entities: [{ ...entities[0], conceptId: 'unknown' }],
                };
      expect(() => archivedMeaningsFromDiscovery(full, active)).toThrow();
    },
  );
});

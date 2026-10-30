import {
  patchProposalDefinition,
  nativeProposalReference,
  type ProposalFields,
} from './postmortem-proposal';
const fields: ProposalFields = {
  kind: 'check',
  id: 'native',
  title: 'Reviewed',
  description: 'Why',
  connection: 'source',
  queryType: 'SQL',
  queryText: 'SELECT 1 LIMIT 1',
  queryId: 'new-query',
  environment: 'uat',
  checkId: 'check',
  interval: 300,
};
describe('native recommendation adjustments', () => {
  it('preserves all Check steps and nested bindings/validators when changing the first query', () => {
    const original = {
      steps: [
        {
          id: 'one',
          kind: 'query',
          queryId: 'old',
          bindings: [{ input: 'order_id', fromInput: 'order_id' }],
          validators: [{ id: 'non-null' }],
        },
        { id: 'two', kind: 'check', checkId: 'other' },
      ],
      inputs: [{ name: 'order_id', type: 'integer' }],
    };
    const updated = patchProposalDefinition(original, fields);
    expect(updated['steps']).toEqual([
      { ...original.steps[0], queryId: 'new-query' },
      original.steps[1],
    ]);
    expect(updated['inputs']).toEqual(original.inputs);
    expect(original.steps[0].queryId).toBe('old');
  });
  it('round trips the real flat native query while preserving parameters, schema and purpose', () => {
    const native = {
      id: 'native-query',
      title: 'Receipt evidence',
      folderPath: 'checks',
      type: 'SQL',
      text: 'SELECT order_id FROM shipping WHERE order_id=@order_id LIMIT 1',
      connectionId: 'shipping',
      parameters: [{ name: 'order_id', type: 'integer' }],
      recordsets: [
        { name: 'receipt', columns: [{ name: 'order_id', type: 'integer' }] },
      ],
      purpose: 'Inspect receipt evidence',
    };
    const updated = patchProposalDefinition(native, {
      ...fields,
      kind: 'query',
      id: native.id,
      queryText: 'SELECT order_id FROM shipping LIMIT 10',
      description: native.purpose,
    });
    expect(updated).toMatchObject({
      type: 'SQL',
      text: 'SELECT order_id FROM shipping LIMIT 10',
      parameters: native.parameters,
      recordsets: native.recordsets,
      purpose: native.purpose,
    });
    expect(updated).not.toHaveProperty('request');
    expect(updated).not.toHaveProperty('description');
    expect(updated).not.toHaveProperty('createdAt');
    expect(native.text).toContain('@order_id');
  });
  it('keeps Watch subscriptions and native source pins while proposing paused execution', () => {
    const updated = patchProposalDefinition(
      {
        sourceRevision: 'pin',
        sourceFingerprint: 'fingerprint',
        checkVersion: '5',
        notificationPolicy: { recovery: true, cooldownSeconds: 180 },
        enabled: true,
        lifecycle: 'enabled',
      },
      { ...fields, kind: 'watch' },
    );
    expect(updated).toMatchObject({
      sourceRevision: 'pin',
      sourceFingerprint: 'fingerprint',
      checkVersion: '5',
      enabled: false,
      lifecycle: 'paused',
      notificationPolicy: { recovery: true, cooldownSeconds: 180 },
      schedule: { intervalSeconds: 300 },
    });
  });
  it('uses native root-folder defaults and exact folder-qualified dependency identities', () => {
    expect(
      patchProposalDefinition({}, { ...fields, kind: 'query' })['folderPath'],
    ).toBe('~');
    expect(
      nativeProposalReference({
        id: 'proposal',
        kind: 'query',
        dto: { id: 'q', folderPath: 'checks' },
      }),
    ).toBe('checks/q');
    expect(
      nativeProposalReference({
        id: 'proposal',
        kind: 'query',
        dto: { id: 'q', folderPath: '~' },
      }),
    ).toBe('q');
  });
});

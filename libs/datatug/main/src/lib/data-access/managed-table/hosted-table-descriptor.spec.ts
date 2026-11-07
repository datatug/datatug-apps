import {
  hostedTableDescriptor,
  HostedTableVisit,
} from './hosted-table-descriptor';
const fingerprint = {
  engine: 'sqlite',
  database: 'controlled',
  engineIdentity: 'sqlite-file-route-v1:' + 'a'.repeat(64),
};
const witness = {
  version: 1,
  status: 'available',
  spaceID: 'S1',
  projectId: 'P1',
  connectionId: 'C1',
  fingerprint,
};
const catalog = (marker: unknown) => ({
  tables: [],
  views: [],
  hostedTableRead: marker,
});
describe('native hosted table routing witness', () => {
  it('preserves absence only for successful supported discovery, including an empty native table list', () => {
    expect(hostedTableDescriptor({ tables: [], views: [] }).status).toBe(
      'absent',
    );
    expect(hostedTableDescriptor(catalog(witness))).toEqual({
      status: 'available',
      connection: { spaceID: 'S1', projectId: 'P1', connectionId: 'C1' },
      fingerprint,
    });
  });
  it.each([
    undefined,
    null,
    [],
    {},
    { version: 2 },
    { ...witness, origin: 'https://evil.test' },
    { ...witness, spaceID: ['S1'] },
    { ...witness, fingerprint: { ...fingerprint, database: ['controlled'] } },
    {
      ...witness,
      fingerprint: { ...fingerprint, engineIdentity: 'random-session-id' },
    },
    {
      version: 1,
      status: 'unavailable',
      reasonCode: 'source-binding-unavailable',
    },
    { version: 1, status: 'unavailable', reasonCode: 'other' },
  ])('keeps every present unsupported marker terminal: %j', (marker) => {
    expect(hostedTableDescriptor(catalog(marker)).status).toBe('unavailable');
  });
  it.each([
    'sha256:' + 'a'.repeat(64),
    'sqlite-file-route-v2:' + 'a'.repeat(64),
    'sqlite-file-route-v1:' + 'A'.repeat(64),
    'sqlite-file-route-v1:' + 'a'.repeat(63),
    'sqlite-file-route-v1:' + 'a'.repeat(65),
    'sqlite-file-route-v1:' + 'a'.repeat(64) + '\n',
  ])(
    'keeps unsupported hosted identities terminal without native fallback: %s',
    (engineIdentity) => {
      const visit = new HostedTableVisit();
      expect(
        visit.decode(
          catalog({
            ...witness,
            fingerprint: { ...fingerprint, engineIdentity },
          }),
        ).status,
      ).toBe('unavailable');
      expect(visit.decode({ tables: [], views: [] }).status).toBe(
        'unavailable',
      );
    },
  );
  it('rejects final-LF identity/hash scalars without trimming them into an admitted witness', () => {
    for (const key of ['spaceID', 'projectId', 'connectionId'] as const) {
      expect(
        hostedTableDescriptor(
          catalog({ ...witness, [key]: witness[key] + '\n' }),
        ).status,
      ).toBe('unavailable');
    }
    expect(
      hostedTableDescriptor(
        catalog({
          ...witness,
          fingerprint: {
            ...fingerprint,
            engineIdentity: fingerprint.engineIdentity + '\n',
          },
        }),
      ).status,
    ).toBe('unavailable');
  });
  it('does not treat malformed discovery as absence or downgrade a present source later in its visit', () => {
    expect(hostedTableDescriptor(undefined).status).toBe('unavailable');
    expect(hostedTableDescriptor({}).status).toBe('unavailable');
    const visit = new HostedTableVisit();
    expect(visit.decode(catalog(witness)).status).toBe('available');
    expect(visit.decode({ tables: [], views: [] }).status).toBe('unavailable');
    expect(
      new HostedTableVisit().decode({ tables: [], views: [] }).status,
    ).toBe('absent');
  });
});

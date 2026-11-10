import type { IProjectFull } from '../models/definition/project';
import { normalizeReconcileResponse } from './reconcile-client.service';
import {
  RECONCILE_FIXTURES,
  type ReconcileFixtureName,
} from './reconcile-fixtures';
import {
  formatKey,
  formatTypedValue,
  policyLimited,
  reconcileCandidates,
  reconcileCheckStep,
  reconcileRunCommand,
  reconcileSaveCommand,
  selectCandidates,
  sharedFamilies,
  statusExplanation,
  statusLabel,
  statusTone,
  suggestProfileId,
  unavailableText,
  valueGroupViews,
} from './reconcile-presentation';
import type { ReconcileCandidate, ReconcileStatus } from './reconcile.models';

const fixture = (name: ReconcileFixtureName) =>
  normalizeReconcileResponse(RECONCILE_FIXTURES[name]).result;
function must<T>(value: T | undefined): T {
  if (value === undefined)
    throw new Error('fixture is missing the expected part');
  return value;
}
const instance = (name: ReconcileFixtureName, id: string) => {
  const found = fixture(name).instances.find((i) => i.instance.id === id);
  if (!found) throw new Error(`${name}: no instance ${id}`);
  return found;
};

describe('reconcile verdict presentation', () => {
  it('is green only for consistent; nothing unread reads as agreement', () => {
    const statuses: ReconcileStatus[] = [
      'consistent',
      'discrepancies',
      'partial',
      'inconclusive',
    ];
    expect(statuses.map(statusTone)).toEqual([
      'success',
      'danger',
      'warning',
      'medium',
    ]);
    expect(statusLabel('inconclusive')).toBe('Inconclusive');
    expect(statusExplanation('inconclusive')).toContain(
      'could not be read — not compared',
    );
    for (const status of statuses)
      expect(statusExplanation(status).toLowerCase()).not.toContain('same');
  });

  it('formats typed values and keys', () => {
    expect(formatTypedValue({ type: 'string', value: ' Eire' })).toBe(
      '" Eire"',
    );
    expect(formatTypedValue({ type: 'null', value: null })).toBe('NULL');
    expect(formatTypedValue({ type: 'decimal', value: '0.12' })).toBe('0.12');
    expect(formatTypedValue({ type: 'boolean', value: false })).toBe('false');
    expect(formatTypedValue(undefined)).toBe('');
    expect(
      formatKey([
        { type: 'string', value: 'IE' },
        { type: 'integer', value: '7' },
      ]),
    ).toBe('IE · 7');
  });
});

describe('recorded engine fixtures', () => {
  it('consistent: every instance consistent, no lists', () => {
    const result = fixture('consistent');
    expect(result.status).toBe('consistent');
    expect(result.instances.map((i) => i.status)).toEqual([
      'consistent',
      'consistent',
      'consistent',
    ]);
    expect(result.unexpected).toEqual([]);
    expect(result.caveats).toEqual([]);
  });

  it('five factories: IE is unexpected, e deviates, no group is authoritative', () => {
    const result = fixture('five-factories');
    expect(result.status).toBe('discrepancies');
    expect(result.summary.consistent).toBe(4);
    expect(result.unexpected).toHaveLength(1);
    const [ie] = result.unexpected;
    expect(formatKey(ie.key)).toBe('IE');
    const name = ie.fields?.[0];
    expect(name?.deviating).toEqual(['factory-e-prod']);
    const views = valueGroupViews(must(name), result.mode);
    expect(views.map((v) => [formatTypedValue(v.group.value), v.role])).toEqual(
      [
        ['"Ireland"', 'agreeing'],
        ['"Eire"', 'deviating'],
      ],
    );
    expect(views.some((v) => v.role === 'authoritative')).toBe(false);
    expect(views[0].badge).toBe('Largest group');
    expect(views[1].badge).toBe('Outlier');
    expect(instance('five-factories', 'factory-e-prod').status).toBe(
      'discrepancies',
    );
    expect(result.caveats[0]).toContain('not from one snapshot');
  });

  it('expected local price: B stays consistent and is listed as expected; C is unexpected', () => {
    const result = fixture('expected-price');
    expect(result.expected.map((r) => formatKey(r.key))).toEqual(['BOLT-M6']);
    expect(result.unexpected.map((r) => formatKey(r.key))).toEqual([
      'WASHER-6',
    ]);
    expect(instance('expected-price', 'factory-b-prod').status).toBe(
      'consistent',
    );
    expect(instance('expected-price', 'factory-c-prod').status).toBe(
      'discrepancies',
    );
    const price = result.expected[0].fields?.[0];
    expect(price?.expected).toBe(true);
    expect(valueGroupViews(must(price), result.mode)[1]).toMatchObject({
      role: 'deviating',
      badge: 'Differs (allowed)',
    });
  });

  it('a tie is no consensus: no group singled out', () => {
    const result = fixture('no-consensus');
    const field = result.unexpected[0].fields?.[0];
    expect(field?.noConsensus).toBe(true);
    const views = valueGroupViews(must(field), result.mode);
    expect(views.every((v) => v.role === 'agreeing' && v.badge === '')).toBe(
      true,
    );
  });

  it('a denied instance is inconclusive and says it was not compared', () => {
    const result = fixture('denied-instance');
    expect(result.status).toBe('inconclusive');
    expect(statusTone(result.status)).not.toBe('success');
    const d = instance('denied-instance', 'factory-d-prod');
    expect(d.status).toBe('inconclusive');
    expect(unavailableText(must(d.unavailable))).toBe(
      'Could not be read — not compared (permission denied)',
    );
    expect(
      RECONCILE_FIXTURES['denied-instance'].receipts['factory-d-prod'],
    ).toBe(undefined);
  });

  it('baseline and schema drift: authority, presence subset, drifted columns', () => {
    const result = fixture('schema-drift');
    expect(result.mode).toBe('baseline');
    expect(instance('schema-drift', 'central-prod').authoritative).toBe(true);
    expect(
      result.expected.map((r) => [formatKey(r.key), r.missingExpected]),
    ).toEqual([['FR', true]]);
    const extra = result.unexpected.find((r) => formatKey(r.key) === 'XK');
    expect(extra?.extra).toEqual(['factory-c-prod']);
    const name = result.unexpected.find((r) => formatKey(r.key) === 'IE')
      ?.fields?.[0];
    expect(
      valueGroupViews(must(name), result.mode).map((v) => [v.role, v.badge]),
    ).toEqual([
      ['authoritative', 'Baseline'],
      ['deviating', 'Deviating'],
    ]);
    expect(result.columns.map((c) => [c.column, c.compared])).toEqual([
      ['currency', true],
      ['population', false],
    ]);
    expect(result.columns[0].missingIn).toEqual(['factory-b-prod']);
    expect(result.columns[0].hiddenIn).toEqual(['factory-c-prod']);
    expect(policyLimited(instance('schema-drift', 'factory-c-prod'))).toBe(
      true,
    );
    expect(policyLimited(instance('schema-drift', 'factory-d-prod'))).toBe(
      false,
    );
  });

  it('groups-only disclosure carries instances and no values', () => {
    const result = fixture('groups-only');
    expect(result.disclosure).toBe('groups-only');
    const groups = result.unexpected[0].fields?.[0].groups ?? [];
    expect(groups.map((g) => g.instances.length)).toEqual([4, 1]);
    expect(groups.every((g) => g.value === undefined)).toBe(true);
  });
});

describe('reconcile candidates from project_full', () => {
  const project = {
    id: 'p',
    title: 'P',
    access: 'private',
    dbDrivers: [
      {
        id: 'sqlite3',
        servers: [
          {
            id: 'local',
            server: { driver: 'sqlite3', host: '' },
            catalogs: [
              { id: 'factory_a', dbModel: 'factory', tenants: ['factory-a'] },
              { id: 'factory_b', dbModel: 'factory', tenants: ['factory-b'] },
              { id: 'scratch' },
            ],
          },
        ],
      },
    ],
    environments: [
      {
        id: 'a-prod',
        title: 'A production',
        kind: 'production',
        dbServers: [
          {
            id: 'l',
            driver: 'sqlite3',
            host: '',
            catalogs: ['factory_a', 'scratch'],
          },
        ],
      },
      {
        id: 'b-prod',
        title: 'b-prod',
        kind: 'not-a-kind',
        dbServers: [
          { id: 'l', driver: 'sqlite3', host: '', catalogs: ['factory_b'] },
        ],
      },
      { id: 'old', title: 'old', archived: true, dbServers: [] },
    ],
  } as unknown as IProjectFull;

  it('pairs environment catalogs with their model, kind and tenants', () => {
    expect(reconcileCandidates(project)).toEqual([
      {
        environment: 'a-prod',
        environmentTitle: 'A production',
        catalog: 'factory_a',
        family: 'factory',
        kind: 'production',
        tenants: ['factory-a'],
      },
      {
        environment: 'b-prod',
        catalog: 'factory_b',
        family: 'factory',
        tenants: ['factory-b'],
      },
    ]);
    expect(reconcileCandidates(undefined)).toEqual([]);
  });

  it('suggests a family only when two or more environments share it', () => {
    expect(sharedFamilies(reconcileCandidates(project))).toEqual([
      { family: 'factory', environments: ['a-prod', 'b-prod'] },
    ]);
    expect(sharedFamilies(reconcileCandidates(project).slice(0, 1))).toEqual(
      [],
    );
  });
});

describe('selectCandidates mirrors InstanceSelector.Select', () => {
  const c = (
    environment: string,
    family: string,
    extra: Partial<ReconcileCandidate> = {},
  ): ReconcileCandidate => ({
    environment,
    catalog: environment,
    family,
    ...extra,
  });
  const all = [
    c('a', 'f', { kind: 'production', tenants: ['t1'] }),
    c('b', 'f', { kind: 'production', tenants: ['t2'] }),
    c('c', 'f', { kind: 'test' }),
    c('d', 'g'),
  ];

  it('filters by family, kind, tenant and explicit list', () => {
    const ids = (s: Parameters<typeof selectCandidates>[0]) =>
      selectCandidates(s, all).selected.map((x) => x.environment);
    expect(ids({ family: 'f' })).toEqual(['a', 'b', 'c']);
    expect(ids({ family: 'f', kind: 'production' })).toEqual(['a', 'b']);
    expect(ids({ family: 'f', environments: ['a', 'c'] })).toEqual(['a', 'c']);
    expect(
      selectCandidates({ family: 'f', tenants: ['t1'] }, all),
    ).toMatchObject({
      ok: false,
    });
  });

  it('refuses an empty selector, fewer than two, and ambiguity', () => {
    expect(selectCandidates({}, all).ok).toBe(false);
    expect(selectCandidates({ family: 'g' }, all)).toMatchObject({
      ok: false,
      error: expect.stringContaining('at least two'),
    });
    const outcome = selectCandidates({ environments: ['a', 'd'] }, [
      ...all,
      c('a', 'g'),
    ]);
    expect(outcome).toMatchObject({
      ok: false,
      error: expect.stringContaining('two matching databases'),
    });
  });
});

describe('CLI commands', () => {
  const input = {
    queryId: 'reference/countries',
    selector: {
      family: 'factory',
      kind: 'production' as const,
      tenants: ['north west'],
    },
    rules: {
      key: ['code'],
      mode: 'baseline' as const,
      baseline: 'central-prod',
      presence: 'subset' as const,
      fields: {
        price: 'instance-specific' as const,
        description: 'normalized' as const,
      },
      defaultField: 'ignored' as const,
      disclosure: 'groups-only' as const,
      limit: 20,
    },
  };

  it('builds the run and save commands with every flag', () => {
    expect(reconcileRunCommand(input)).toBe(
      "datatug reconcile --query reference/countries --key code --family factory --kind production --tenant 'north west' --baseline central-prod --presence subset --field description=normalized --field price=instance-specific --default-field ignored --groups-only --limit 20",
    );
    expect(
      reconcileSaveCommand('reference-countries', {
        queryId: 'countries',
        selector: { environments: ['a', 'b'] },
        rules: { key: ['code', 'region'], mode: 'consensus' },
      }),
    ).toBe(
      'datatug reconcile save reference-countries --query countries --key code,region --env a,b',
    );
  });

  it('suggests profile ids and the Check step', () => {
    expect(suggestProfileId('Reference/Countries')).toBe('reference-countries');
    expect(suggestProfileId('')).toBe('reconciliation');
    expect(reconcileCheckStep('reference-countries')).toBe(
      '{"kind":"reconcile","profile":"reference-countries"}',
    );
  });
});

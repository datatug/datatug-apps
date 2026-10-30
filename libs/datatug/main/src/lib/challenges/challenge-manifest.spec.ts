import {
  CHALLENGE_SUPPORTED_ENGINE,
  challengeAssetPath,
  challengeFixtureAssetPath,
  challengeGuidedRouteSuffix,
  loadChallengeManifest,
} from './challenge-manifest';
import {
  openChallengeBundle,
  openLoadedChallengeBundle,
  type OpenedChallengeBundle,
} from './challenge-bundle';
import {
  ChallengeContractError,
  type ChallengeContractErrorCode,
} from './challenge-contract-error';
import { assertNoDuplicateJsonKeys } from './challenge-strict-json';
import {
  CHALLENGE_PARITY_CORE_COMMIT,
  readChallengeDigestGoldens,
  readChallengeFixtures,
  readChallengeManifestBytes,
  readPublicFixtures,
  readPublicManifestBytes,
} from './challenge-parity.spec-helper';

const DEDUPLICATE = 'deduplicate-customers';
const RETRY = 'retry-evidence';
const UTF8 = new TextEncoder();
const DECODER = new TextDecoder();

function encode(value: unknown): Uint8Array {
  return UTF8.encode(JSON.stringify(value));
}

function decode(bytes: Uint8Array): unknown {
  return JSON.parse(DECODER.decode(bytes));
}

function mutate(
  bytes: Uint8Array,
  change: (value: Record<string, unknown>) => void,
): Uint8Array {
  const value = decode(bytes) as Record<string, unknown>;
  change(value);
  return encode(value);
}

function duplicateKey(bytes: Uint8Array, key: string): Uint8Array {
  const text = DECODER.decode(bytes);
  return UTF8.encode(text.replace(`"${key}":`, `"${key}":null,"${key}":`));
}

function refusal(run: () => unknown): ChallengeContractError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ChallengeContractError);
    return error as ChallengeContractError;
  }
  throw new Error('expected the definition to be refused');
}

function expectRefusal(
  run: () => unknown,
  code: ChallengeContractErrorCode,
): void {
  expect(refusal(run).code).toBe(code);
}

async function expectOpenRefusal(
  manifest: Uint8Array,
  fixtures: Readonly<Record<string, Uint8Array>>,
  code: ChallengeContractErrorCode,
): Promise<void> {
  await expect(openChallengeBundle(manifest, fixtures)).rejects.toMatchObject({
    code,
  });
}

async function openGolden(
  challengeId: string,
): Promise<OpenedChallengeBundle> {
  return openChallengeBundle(
    readChallengeManifestBytes(challengeId),
    readChallengeFixtures(challengeId),
  );
}

function bytesOf(value: Uint8Array | undefined): readonly number[] {
  return value === undefined ? [] : Array.from(value);
}

describe('challenge manifest and bundle contract (Core parity)', () => {
  it('records the exact Core revision whose contract is copied', () => {
    expect(CHALLENGE_PARITY_CORE_COMMIT).toBe(
      '0f250aa56cb6187a9ef625d83c9181ab06be4b9f',
    );
  });

  it('loads and opens both Core manifests with pristine fixtures', async () => {
    for (const challengeId of [DEDUPLICATE, RETRY]) {
      const bytes = readChallengeManifestBytes(challengeId);
      const manifest = loadChallengeManifest(bytes);
      expect(manifest.schemaVersion).toBe(1);
      expect(manifest.gradingVersion).toBe('challenge-grading-v1');
      expect(manifest.challengeId).toBe(challengeId);
      expect(manifest.revision).toBe(1);
      expect(manifest.engine).toEqual(CHALLENGE_SUPPORTED_ENGINE);
      expect(manifest.parts.length).toBeGreaterThan(0);

      const opened = await openChallengeBundle(
        bytes,
        readChallengeFixtures(challengeId),
      );
      expect(opened.definitionDigest).toMatch(/^[a-f0-9]{64}$/u);
      expect(opened.fixtureIDs()).toEqual(
        [...opened.fixtureIDs()].sort(),
      );
      for (const fixture of manifest.fixtureSuite.fixtures) {
        const fixtureBytes = opened.fixture(fixture.id);
        expect(fixtureBytes?.byteLength).toBe(fixture.bytes);
        expect(opened.hasFixture(fixture.id)).toBe(true);
        expect(opened.fixtureBytesEqual(fixture.id, fixtureBytes ?? new Uint8Array())).toBe(true);
      }

      const again = await openChallengeBundle(
        bytes,
        readChallengeFixtures(challengeId),
      );
      expect(again.definitionDigest).toBe(opened.definitionDigest);

      expect(challengeAssetPath(challengeId, 1)).toBe(
        `challenges/${challengeId}/1.json`,
      );
      expect(challengeGuidedRouteSuffix(challengeId, 1)).toBe(
        `challenge/${challengeId}/v/1`,
      );
    }
    expect(challengeFixtureAssetPath(DEDUPLICATE, 'nonsequential')).toBe(
      `challenges/${DEDUPLICATE}/fixtures/nonsequential.db`,
    );
  });

  it('holds defensive fixture copies against caller mutation', async () => {
    const input = readChallengeFixtures(DEDUPLICATE);
    const opened = await openChallengeBundle(
      readChallengeManifestBytes(DEDUPLICATE),
      input,
    );
    const pristine = bytesOf(opened.fixture('nonsequential'));
    expect(pristine.length).toBeGreaterThan(0);

    input['nonsequential'][0] ^= 0xff;
    expect(bytesOf(opened.fixture('nonsequential'))).toEqual(pristine);

    const returned = opened.fixture('nonsequential');
    expect(returned).toBeDefined();
    if (returned !== undefined) returned[0] ^= 0xff;
    expect(bytesOf(opened.fixture('nonsequential'))).toEqual(pristine);
  });

  it('snapshots every fixture and the definition before the first hash await', async () => {
    const definition = readChallengeManifestBytes(DEDUPLICATE);
    const input = readChallengeFixtures(DEDUPLICATE);
    const pristine = new Map(
      Object.entries(input).map(([id, bytes]) => [id, bytes.slice()]),
    );
    const expectedDigest = (
      await openChallengeBundle(definition, readChallengeFixtures(DEDUPLICATE))
    ).definitionDigest;

    const opened = openChallengeBundle(definition, input);
    // The first fixture hash is now awaiting. Mutating the definition and a
    // later fixture cannot change the verified snapshots.
    definition.fill(0);
    input['three-member']?.fill(0);
    input['null-text']?.fill(0);
    const bundle = await opened;

    expect(bundle.definitionDigest).toBe(expectedDigest);
    for (const [id, bytes] of pristine) {
      expect(bytesOf(bundle.fixture(id))).toEqual(Array.from(bytes));
    }

    // Mutating the caller's objects after open cannot reach the bundle.
    input['nonsequential']?.fill(0xff);
    bundle.fixture('nonsequential')?.fill(0xff);
    for (const [id, bytes] of pristine) {
      expect(bytesOf(bundle.fixture(id))).toEqual(Array.from(bytes));
    }
  });

  it('requires the exact pinned browser engine', async () => {
    const opened = await openGolden(DEDUPLICATE);
    expect(() => opened.requireEngine(CHALLENGE_SUPPORTED_ENGINE)).not.toThrow();
    expect(() =>
      opened.requireEngine({
        ...CHALLENGE_SUPPORTED_ENGINE,
        version: '0.0.0',
      }),
    ).toThrow(ChallengeContractError);
  });

  it('refuses unsupported versions, dialects and engines before execution', () => {
    const valid = readChallengeManifestBytes(DEDUPLICATE);
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            value['schemaVersion'] = 2;
            value['futureField'] = true;
          }),
        ),
      'unsupported_schema',
    );
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            value['gradingVersion'] = 'challenge-grading-v2';
          }),
        ),
      'unsupported_grading_version',
    );
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            value['dialect'] = 'postgres';
          }),
        ),
      'unsupported_dialect',
    );
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            const engine = value['engine'] as Record<string, unknown>;
            engine['version'] = '0.0.0';
          }),
        ),
      'unsupported_engine',
    );
    expectRefusal(
      () => loadChallengeManifest(mutate(valid, (value) => { delete value['schemaVersion']; })),
      'invalid_manifest',
    );
    expectRefusal(
      () => loadChallengeManifest(mutate(valid, (value) => { value['schemaVersion'] = '1'; })),
      'invalid_manifest',
    );
  });

  it('refuses unknown fields and duplicate JSON keys at every level', () => {
    const valid = readChallengeManifestBytes(DEDUPLICATE);
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            value['debug'] = true;
          }),
        ),
      'invalid_manifest',
    );
    expectRefusal(
      () =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            const parts = value['parts'] as Record<string, unknown>[];
            const sql = parts[0]['sql'] as Record<string, unknown>;
            sql['debug'] = true;
          }),
        ),
      'invalid_manifest',
    );
    expectRefusal(
      () => loadChallengeManifest(duplicateKey(valid, 'schemaVersion')),
      'invalid_manifest',
    );
    expectRefusal(
      () => loadChallengeManifest(duplicateKey(valid, 'cases')),
      'invalid_manifest',
    );
    const text = DECODER.decode(valid);
    expectRefusal(
      () => loadChallengeManifest(UTF8.encode(`{"SchemaVersion":1,${text.slice(1)}`)),
      'invalid_manifest',
    );
  });

  it('refuses range and internal-reference violations', () => {
    const valid = readChallengeManifestBytes(DEDUPLICATE);
    const mutations: readonly {
      readonly name: string;
      readonly change: (value: Record<string, unknown>) => void;
    }[] = [
      {
        name: 'revision below range',
        change: (value) => {
          value['revision'] = 0;
        },
      },
      {
        name: 'empty title',
        change: (value) => {
          value['title'] = ' ';
        },
      },
      {
        name: 'unknown timing',
        change: (value) => {
          value['timing'] = 'paused';
        },
      },
      {
        name: 'unknown operation',
        change: (value) => {
          value['allowedOperation'] = 'admin';
        },
      },
      {
        name: 'no parts',
        change: (value) => {
          value['parts'] = [];
        },
      },
      {
        name: 'duplicate part id',
        change: (value) => {
          const parts = value['parts'] as unknown[];
          parts.push(parts[0]);
        },
      },
      {
        name: 'unknown case fixture',
        change: (value) => {
          const parts = value['parts'] as Record<string, unknown>[];
          const sql = parts[0]['sql'] as Record<string, unknown>;
          const cases = sql['cases'] as Record<string, unknown>[];
          cases[0]['fixture'] = 'missing';
        },
      },
      {
        name: 'duplicate case fixture',
        change: (value) => {
          const parts = value['parts'] as Record<string, unknown>[];
          const sql = parts[0]['sql'] as Record<string, unknown>;
          const cases = sql['cases'] as unknown[];
          cases.push(cases[0]);
        },
      },
      {
        name: 'fixture runs out of range',
        change: (value) => {
          const suite = value['fixtureSuite'] as Record<string, unknown>;
          const fixtures = suite['fixtures'] as Record<string, unknown>[];
          fixtures[0]['runs'] = 9;
        },
      },
      {
        name: 'fixture hash malformed',
        change: (value) => {
          const suite = value['fixtureSuite'] as Record<string, unknown>;
          const fixtures = suite['fixtures'] as Record<string, unknown>[];
          fixtures[0]['sha256'] = 'not-a-sha';
        },
      },
      {
        name: 'visible schema unknown type',
        change: (value) => {
          const schema = value['visibleSchema'] as Record<string, unknown>;
          const tables = schema['tables'] as Record<string, unknown>[];
          const columns = tables[0]['columns'] as Record<string, unknown>[];
          columns[0]['type'] = 'blob';
        },
      },
      {
        name: 'hint duplicate id',
        change: (value) => {
          const hints = value['hints'] as unknown[];
          hints.push(hints[0]);
        },
      },
      {
        name: 'reference to missing part',
        change: (value) => {
          const references = value['referenceSolutions'] as Record<string, unknown>[];
          references[0]['partId'] = 'missing';
        },
      },
      {
        name: 'reference answer kind mismatch',
        change: (value) => {
          const references = value['referenceSolutions'] as Record<string, unknown>[];
          references[0]['answer'] = { structured: { selections: {} } };
        },
      },
      {
        name: 'too much SQL',
        change: (value) => {
          const references = value['referenceSolutions'] as Record<string, unknown>[];
          references[0]['answer'] = { sql: 'x'.repeat(65537) };
        },
      },
      {
        name: 'no required part',
        change: (value) => {
          const parts = value['parts'] as Record<string, unknown>[];
          for (const part of parts) part['required'] = false;
        },
      },
    ];
    for (const mutation of mutations) {
      expectRefusal(
        () => loadChallengeManifest(mutate(valid, mutation.change)),
        'invalid_manifest',
      );
    }
  });

  it('accepts every declared timing, operation, difficulty and run count', () => {
    const valid = readChallengeManifestBytes(DEDUPLICATE);
    for (const timing of ['off', 'optional', 'required'] as const) {
      for (const operation of ['read', 'write'] as const) {
        for (const difficulty of [
          'intro',
          'intermediate',
          'advanced',
        ] as const) {
          const manifest = loadChallengeManifest(
            mutate(valid, (value) => {
              value['timing'] = timing;
              value['allowedOperation'] = operation;
              value['difficulty'] = difficulty;
            }),
          );
          expect(manifest.timing).toBe(timing);
          expect(manifest.allowedOperation).toBe(operation);
          expect(manifest.difficulty).toBe(difficulty);
        }
      }
    }
    for (const runs of [1, 4]) {
      expect(() =>
        loadChallengeManifest(
          mutate(valid, (value) => {
            const suite = value['fixtureSuite'] as Record<string, unknown>;
            const fixtures = suite['fixtures'] as Record<string, unknown>[];
            fixtures[0]['runs'] = runs;
          }),
        ),
      ).not.toThrow();
    }
  });

  it('rejects open structured answer references', () => {
    const valid = readChallengeManifestBytes(RETRY);
    const value = decode(valid) as Record<string, unknown>;
    const parts = value['parts'] as Record<string, unknown>[];
    const structuredIndex = parts.findIndex(
      (part) => part['answerKind'] === 'structured',
    );
    expect(structuredIndex).toBeGreaterThanOrEqual(0);
    const mutations: readonly {
      readonly name: string;
      readonly change: (root: Record<string, unknown>) => void;
    }[] = [
      {
        name: 'expected unknown field',
        change: (root) => {
          const rootParts = root['parts'] as Record<string, unknown>[];
          const structured = rootParts[structuredIndex]['structured'] as Record<
            string,
            unknown
          >;
          structured['expected'] = {
            selections: { 'not-a-field': ['x'] },
          };
        },
      },
      {
        name: 'expected unknown option',
        change: (root) => {
          const rootParts = root['parts'] as Record<string, unknown>[];
          const structured = rootParts[structuredIndex]['structured'] as Record<
            string,
            unknown
          >;
          const fields = structured['fields'] as Record<string, unknown>[];
          structured['expected'] = {
            selections: {
              [String(fields[0]['id'])]: ['not-an-option'],
            },
          };
        },
      },
      {
        name: 'expected cardinality out of range',
        change: (root) => {
          const rootParts = root['parts'] as Record<string, unknown>[];
          const structured = rootParts[structuredIndex]['structured'] as Record<
            string,
            unknown
          >;
          const fields = structured['fields'] as Record<string, unknown>[];
          structured['expected'] = {
            selections: { [String(fields[0]['id'])]: [] },
          };
        },
      },
      {
        name: 'duplicate field id',
        change: (root) => {
          const rootParts = root['parts'] as Record<string, unknown>[];
          const structured = rootParts[structuredIndex]['structured'] as Record<
            string,
            unknown
          >;
          const fields = structured['fields'] as unknown[];
          fields.push(fields[0]);
        },
      },
    ];
    for (const mutation of mutations) {
      expectRefusal(
        () => loadChallengeManifest(mutate(valid, mutation.change)),
        'invalid_manifest',
      );
    }
  });

  it('treats oracle column metadata as descriptive for group-min retention cells', () => {
    const base = JSON.parse(
      DECODER.decode(readPublicManifestBytes()),
    ) as Record<string, unknown>;
    const parts = base['parts'] as Record<string, unknown>[];
    const sql = parts[0]['sql'] as Record<string, unknown>;
    const cases = sql['cases'] as Record<string, unknown>[];
    const oracle = cases[0]['oracle'] as Record<string, unknown>;
    const tables = oracle['tables'] as Record<string, unknown>[];
    const customers = tables[0];
    const columns = customers['columns'] as Record<string, unknown>[];
    // Metadata says string while every retention cell is an INTEGER. Only the
    // typed cells determine numeric retention, so this remains valid.
    columns[0]['type'] = 'string';
    expect(() => loadChallengeManifest(encode(base))).not.toThrow();

    const rows = customers['rows'] as unknown[][];
    rows[0][0] = { type: 'string', value: '2' };
    expectRefusal(
      () => loadChallengeManifest(encode(base)),
      'invalid_manifest',
    );
  });

  it('refuses tampered, missing and unpinned fixture bytes', async () => {
    const manifest = readChallengeManifestBytes(DEDUPLICATE);

    const corrupted = readChallengeFixtures(DEDUPLICATE);
    corrupted['nonsequential'][0] ^= 0xff;
    await expectOpenRefusal(manifest, corrupted, 'fixture_hash');

    const truncated = readChallengeFixtures(DEDUPLICATE);
    truncated['nonsequential'] = truncated['nonsequential'].slice(
      0,
      truncated['nonsequential'].byteLength - 1,
    );
    await expectOpenRefusal(manifest, truncated, 'fixture_bytes');

    const missing = readChallengeFixtures(DEDUPLICATE);
    delete missing['nonsequential'];
    await expectOpenRefusal(manifest, missing, 'fixture_missing');

    const unpinned = readChallengeFixtures(DEDUPLICATE);
    unpinned['surprise'] = UTF8.encode('not pinned');
    await expectOpenRefusal(manifest, unpinned, 'fixture_unknown');
  });

  it('matches Core canonical definition digest goldens and ignores JSON formatting', async () => {
    const goldens = readChallengeDigestGoldens();
    const digestOf = (id: string): string => {
      const entry = goldens.entries.find((candidate) => candidate.id === id);
      if (entry === undefined) throw new Error(`digest golden "${id}" is missing`);
      return entry.digest;
    };
    expect(
      digestOf('public-delete-duplicates'),
    ).toBe('1f13c11b2bb20a4c1024525236a86aa3c976f6e0994f151d12e0c22f421f5a51');

    for (const [id, challengeId] of [
      ['core-deduplicate-customers', DEDUPLICATE],
      ['core-retry-evidence', RETRY],
    ] as const) {
      const opened = await openChallengeBundle(
        readChallengeManifestBytes(challengeId),
        readChallengeFixtures(challengeId),
      );
      expect(opened.definitionDigest).toBe(digestOf(id));
    }

    const publicDefinition = readPublicManifestBytes();
    const publicFixtures = readPublicFixtures();
    const opened = await openChallengeBundle(publicDefinition, publicFixtures);
    expect(opened.definitionDigest).toBe(digestOf('public-delete-duplicates'));

    // Whitespace and key ordering are not identity; the canonical Go bytes are.
    const parsed = JSON.parse(DECODER.decode(publicDefinition)) as Record<
      string,
      unknown
    >;
    const whitespace = UTF8.encode(JSON.stringify(parsed, null, 4));
    const whitespaceOpened = await openChallengeBundle(
      whitespace,
      publicFixtures,
    );
    expect(whitespaceOpened.definitionDigest).toBe(digestOf('public-whitespace'));
    expect(whitespaceOpened.definitionDigest).toBe(opened.definitionDigest);
  });

  it('mirrors Go optional-default, escaping, numeric and nil-slice digest semantics', async () => {
    const goldens = readChallengeDigestGoldens();
    const digestOf = (id: string): string => {
      const entry = goldens.entries.find((candidate) => candidate.id === id);
      if (entry === undefined) throw new Error(`digest golden "${id}" is missing`);
      return entry.digest;
    };
    const publicDefinition = readPublicManifestBytes();
    const publicFixtures = readPublicFixtures();
    const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
    const base = JSON.parse(DECODER.decode(publicDefinition)) as Record<
      string,
      unknown
    >;
    const openVariant = (value: Record<string, unknown>) =>
      openChallengeBundle(encode(value), publicFixtures);

    const explicit = clone(base);
    const explicitTables = (explicit['visibleSchema'] as Record<string, unknown>)[
      'tables'
    ] as Record<string, unknown>[];
    for (const table of explicitTables) {
      for (const column of table['columns'] as Record<string, unknown>[]) {
        column['primaryKey'] = false;
        column['notNull'] = false;
        column['collation'] = '';
      }
    }
    const omitted = clone(base);
    const omittedTables = (omitted['visibleSchema'] as Record<string, unknown>)[
      'tables'
    ] as Record<string, unknown>[];
    for (const table of omittedTables) {
      for (const column of table['columns'] as Record<string, unknown>[]) {
        delete column['primaryKey'];
        delete column['notNull'];
        delete column['collation'];
      }
    }
    const explicitDigest = (await openVariant(explicit)).definitionDigest;
    const omittedDigest = (await openVariant(omitted)).definitionDigest;
    expect(explicitDigest).toBe(digestOf('public-optional-defaults-explicit'));
    expect(omittedDigest).toBe(digestOf('public-optional-defaults-omitted'));
    expect(explicitDigest).toBe(omittedDigest);

    const escaped = clone(base);
    escaped['title'] = 'Dedupe & <cleanup> "customers"';
    escaped['objective'] =
      'Keep rows & <safe> > quoted: \u2028 and \u2029 stay escaped.';
    expect((await openVariant(escaped)).definitionDigest).toBe(
      digestOf('public-html-escaping'),
    );

    const numeric = clone(base);
    const parts = numeric['parts'] as Record<string, unknown>[];
    const sql = parts[0]['sql'] as Record<string, unknown>;
    const cases = sql['cases'] as Record<string, unknown>[];
    const oracle = cases[0]['oracle'] as Record<string, unknown>;
    const tables = oracle['tables'] as Record<string, unknown>[];
    const rows = tables[0]['rows'] as unknown[][];
    rows[0][0] = { type: 'number', value: 1e-7 };
    rows[1][0] = { type: 'number', value: 1e21 };
    rows[2][0] = { type: 'number', value: 2.5 };
    rows[0][1] = { type: 'decimal', value: '0.10000000000000001' };
    expect((await openVariant(numeric)).definitionDigest).toBe(
      digestOf('public-numeric-values'),
    );

    const nilSlices = clone(base);
    delete nilSlices['hints'];
    delete nilSlices['referenceSolutions'];
    const emptySlices = clone(base);
    emptySlices['hints'] = [];
    emptySlices['referenceSolutions'] = [];
    const nilDigest = (await openVariant(nilSlices)).definitionDigest;
    const emptyDigest = (await openVariant(emptySlices)).definitionDigest;
    expect(nilDigest).toBe(digestOf('public-optional-slices-omitted'));
    expect(emptyDigest).toBe(digestOf('public-optional-slices-empty'));
    expect(nilDigest).not.toBe(emptyDigest);
  });

  it('matches Core digest goldens for lone surrogates, valid pairs and U+FFFD', async () => {
    const goldens = readChallengeDigestGoldens();
    const digestOf = (id: string): string => {
      const entry = goldens.entries.find((candidate) => candidate.id === id);
      if (entry === undefined) throw new Error(`digest golden "${id}" is missing`);
      return entry.digest;
    };
    const publicFixtures = readPublicFixtures();
    const base = JSON.parse(DECODER.decode(readPublicManifestBytes())) as Record<
      string,
      unknown
    >;
    const openTitle = (title: string) => {
      const variant = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
      variant['title'] = title;
      return openChallengeBundle(encode(variant), publicFixtures);
    };

    const high = await openTitle('Surrogate \ud800 title');
    const low = await openTitle('Surrogate \udc00 title');
    const replacement = await openTitle('Surrogate \ufffd title');
    const pair = await openTitle('Surrogate \ud83d\ude00 title');

    expect(high.definitionDigest).toBe(digestOf('public-surrogate-high'));
    expect(low.definitionDigest).toBe(digestOf('public-surrogate-low'));
    expect(replacement.definitionDigest).toBe(
      digestOf('public-surrogate-replacement'),
    );
    // Go decodes a lone surrogate to the replacement scalar, so all three must
    // marshal identically; a valid pair stays one code point and differs.
    expect(low.definitionDigest).toBe(high.definitionDigest);
    expect(replacement.definitionDigest).toBe(high.definitionDigest);
    expect(pair.definitionDigest).toBe(digestOf('public-surrogate-pair'));
    expect(pair.definitionDigest).not.toBe(high.definitionDigest);
  });

  it('rejects duplicate normalized keys and column names like Core', () => {
    expect(
      refusal(() =>
        assertNoDuplicateJsonKeys('{"\\ud800":1,"\\ufffd":2}'),
      ).message,
    ).toContain('duplicate JSON key');

    const base = decode(readPublicManifestBytes()) as Record<string, unknown>;
    const tables = (base['visibleSchema'] as Record<string, unknown>)[
      'tables'
    ] as Record<string, unknown>[];
    const columns = tables[0]['columns'] as Record<string, unknown>[];
    columns[0]['name'] = 'column \ud800';
    columns[1]['name'] = 'column \ufffd';
    // Core decodes both names to the same U+FFFD string, so its visible-schema
    // validation refuses the duplicate; the browser must agree.
    expectRefusal(() => loadChallengeManifest(encode(base)), 'invalid_manifest');
  });

  it('deep-freezes the accepted manifest, parts, oracles and pins', async () => {
    const opened = await openChallengeBundle(
      readPublicManifestBytes(),
      readPublicFixtures(),
    );
    const manifest = opened.manifest;
    expect(Object.isFrozen(manifest)).toBe(true);
    expect(Object.isFrozen(manifest.parts)).toBe(true);
    expect(Object.isFrozen(manifest.parts[0])).toBe(true);
    expect(Object.isFrozen(manifest.fixtureSuite.fixtures[0])).toBe(true);
    expect(Object.isFrozen(manifest.fixtureSuite.fixtures)).toBe(true);
    const oracle = manifest.parts[0].sql?.cases[0].oracle;
    expect(Object.isFrozen(oracle)).toBe(true);
    if (oracle?.kind === 'final-state') {
      expect(Object.isFrozen(oracle.tables[0].rows[0][0])).toBe(true);
      expect(Object.isFrozen(oracle.invariants?.[0])).toBe(true);
    }
    expect(() => {
      (manifest as { revision: number }).revision = 99;
    }).toThrow(TypeError);
    expect(() => {
      (manifest.parts[0] as { title: string }).title = 'changed';
    }).toThrow(TypeError);
    expect(() => {
      (manifest.fixtureSuite.fixtures[0] as { sha256: string }).sha256 = '0'.repeat(64);
    }).toThrow(TypeError);
  });

  it('refuses a manifest object that disagrees with the definition bytes', async () => {
    const definition = readPublicManifestBytes();
    const fixtures = readPublicFixtures();
    const manifest = loadChallengeManifest(definition);
    await expect(
      openLoadedChallengeBundle(manifest, definition, fixtures),
    ).resolves.toMatchObject({
      definitionDigest: '1f13c11b2bb20a4c1024525236a86aa3c976f6e0994f151d12e0c22f421f5a51',
    });

    const different = JSON.parse(
      DECODER.decode(definition),
    ) as Record<string, unknown>;
    different['title'] = 'A different title';
    const loaded = loadChallengeManifest(encode(different));
    await expect(
      openLoadedChallengeBundle(loaded, definition, fixtures),
    ).rejects.toMatchObject({ code: 'definition_bytes_mismatch' });

    await expect(
      openLoadedChallengeBundle(
        loadChallengeManifest(readChallengeManifestBytes(DEDUPLICATE)),
        definition,
        fixtures,
      ),
    ).rejects.toMatchObject({ code: 'definition_bytes_mismatch' });
  });

  it('round-trips through its decoded wire form', () => {
    const manifest = loadChallengeManifest(
      readChallengeManifestBytes(DEDUPLICATE),
    );
    const decoded = loadChallengeManifest(encode(manifest));
    expect(decoded).toEqual(manifest);
  });

  it('rejects traversal and invalid revision paths', () => {
    expectRefusal(() => challengeAssetPath('../escape', 1), 'invalid_manifest');
    expectRefusal(() => challengeAssetPath('ok', 0), 'invalid_manifest');
    expectRefusal(
      () => challengeGuidedRouteSuffix('ok', 0),
      'invalid_manifest',
    );
    expectRefusal(
      () => challengeFixtureAssetPath('ok', '../escape'),
      'invalid_manifest',
    );
  });
});

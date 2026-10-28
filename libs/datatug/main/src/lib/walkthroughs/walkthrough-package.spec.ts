import { describe, expect, it } from 'vitest';
import {
  admitTrainingPackage,
  projectTrainingPackage,
  trustedNarrativeInventory,
  trustedPackageInventory,
  type WalkthroughTrainingPackageInput,
  type WalkthroughTrainingPackageResult,
} from './walkthrough-package';
import {
  embedsCredential,
  formatRfc3339Nano,
  parseRfc3339,
  validHydratedQuery,
  validParameterName,
  validQueryRef,
  validTypedValue,
  validTypedValueSet,
  type NativeTypedValue,
} from './walkthrough-package-native';
import { sha256Hex } from './walkthrough-digest';

const PROJECT = { ownerOpaque: 'project-alpha' };
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const DECLARATION = 'a'.repeat(64);
const NARRATIVE = 'b'.repeat(64);

interface SyntheticAsset {
  readonly id: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface SyntheticPackage {
  readonly index: Record<string, unknown>;
  readonly indexPath?: string;
  readonly assets: readonly SyntheticAsset[];
}

function baseIndex(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema: 'datatug-training-package/1',
    id: 'example-training',
    revision: 1,
    assets: [],
    fictionalActors: [],
    sources: [],
    cases: [],
    incidents: [],
    checks: [],
    queries: [],
    challenges: [],
    proposals: [],
    presentationTargets: [],
    ...overrides,
  };
}

function buildInput(
  pkg: SyntheticPackage,
  indexText?: string,
  referenceOverrides: { readonly revision?: string } = {},
): WalkthroughTrainingPackageInput {
  const indexPath = pkg.indexPath ?? 'training/package.json';
  const indexBytes = new TextEncoder().encode(
    indexText ?? JSON.stringify(pkg.index),
  );
  const digest = sha256Hex(indexBytes);
  const id = String(pkg.index['id'] ?? '');
  const revision = referenceOverrides.revision ?? String(pkg.index['revision'] ?? '');
  // Caller bytes are supplied once per canonical path; aliases resolve
  // against that one verified buffer.
  const supplies = new Map<string, Uint8Array>();
  for (const entry of pkg.assets) {
    if (!supplies.has(entry.path)) supplies.set(entry.path, entry.bytes);
  }
  return {
    reference: {
      id,
      revision,
      path: indexPath,
      sha256: digest,
      bytes: String(indexBytes.byteLength),
    },
    indexBytes,
    assets: [...supplies].map(([path, bytes]) => ({ path, bytes })),
    binding: {
      project: PROJECT,
      contentPin: { kind: 'git', commit: COMMIT },
      declarationSha256: DECLARATION,
      narrativeSha256: NARRATIVE,
      packageSha256: digest,
      scenarioId: id,
      scenarioRevision: revision,
    },
  };
}

function asset(
  id: string,
  kind: string,
  mediaType: string,
  path: string,
  content: string | Uint8Array,
): SyntheticAsset {
  return {
    id,
    kind,
    mediaType,
    path,
    bytes:
      typeof content === 'string' ? new TextEncoder().encode(content) : content,
  };
}

function assetEntry(entry: SyntheticAsset): Record<string, unknown> {
  return {
    id: entry.id,
    kind: entry.kind,
    mediaType: entry.mediaType,
    path: entry.path,
    sha256: sha256Hex(entry.bytes),
    bytes: entry.bytes.byteLength,
  };
}

function codes(result: WalkthroughTrainingPackageResult): readonly string[] {
  return result.issues.map((issue) => `${issue.code}@${issue.path}`);
}

function assertAdmitted(
  result: WalkthroughTrainingPackageResult,
): NonNullable<WalkthroughTrainingPackageResult['package']> {
  expect(codes(result)).toEqual([]);
  expect(result.admitted).toBe(true);
  const snapshot = result.package;
  if (snapshot === undefined) throw new Error('expected an admitted package');
  return snapshot;
}

describe('training package inventory stage', () => {
  it('keeps a revision beyond the safe-integer range lossless', () => {
    const revision = '9007199254740993';
    const text = JSON.stringify(baseIndex()).replace(
      '"revision":1',
      `"revision":${revision}`,
    );
    const input = buildInput({ index: baseIndex(), assets: [] }, text, {
      revision,
    });
    const snapshot = assertAdmitted(admitTrainingPackage(input));
    expect(snapshot.revision).toBe(revision);
    expect(snapshot.reference.revision).toBe(revision);
    expect(projectTrainingPackage(snapshot)['revision']).toBe(revision);
  });

  it('refuses a non-canonical revision lexeme instead of coercing it', () => {
    // `1.0` is valid JSON but not one canonical integer lexeme.
    const text = JSON.stringify(baseIndex()).replace(
      '"revision":1',
      '"revision":1.0',
    );
    const result = admitTrainingPackage(
      buildInput({ index: baseIndex(), assets: [] }, text, { revision: '1' }),
    );
    expect(result.admitted).toBe(false);
    expect(codes(result)).toContain('invalid_value@/revision');
  });

  it('treats a __proto__ member as an ordinary closed-object key', () => {
    const index = baseIndex();
    Object.defineProperty(index, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    const result = admitTrainingPackage(buildInput({ index, assets: [] }));
    expect(result.admitted).toBe(false);
    expect(codes(result)).toEqual(['unknown_field@/__proto__']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('refuses a duplicate root key before any field is interpreted', () => {
    const text =
      '{"schema":"datatug-training-package/1","id":"example-training",' +
      '"revision":"1","revision":"2","assets":[],"fictionalActors":[],' +
      '"sources":[],"cases":[],"incidents":[],"checks":[],"queries":[],' +
      '"challenges":[],"proposals":[],"presentationTargets":[]}';
    const result = admitTrainingPackage(
      buildInput({ index: baseIndex(), assets: [] }, text),
    );
    expect(result.admitted).toBe(false);
    expect(codes(result)).toEqual(['duplicate_key@/revision']);
  });

  it('counts one physical entry once per logical quota subset', () => {
    const bytes = new TextEncoder().encode('shared bytes');
    const shared = [
      assetEntry(asset('text-alias', 'evidence-text', 'text/plain', 'training/shared.bin', bytes)),
      assetEntry(
        asset(
          'fixture-alias',
          'challenge-fixture',
          'application/vnd.sqlite3',
          'training/shared.bin',
          bytes,
        ),
      ),
    ];
    const input = buildInput({
      index: baseIndex({
        assets: shared,
        fictionalActors: [{ id: 'narrator', name: 'Fictional narrator' }],
        cases: [
          {
            id: 'example-case',
            title: 'Example Case',
            status: 'active',
            context: {},
            incidentIds: [],
            evidenceIds: ['text-alias'],
            findings: [],
            timeline: [],
          },
        ],
      }),
      assets: [
        asset('text-alias', 'evidence-text', 'text/plain', 'training/shared.bin', bytes),
        asset(
          'fixture-alias',
          'challenge-fixture',
          'application/vnd.sqlite3',
          'training/shared.bin',
          bytes,
        ),
      ],
    });
    const snapshot = assertAdmitted(admitTrainingPackage(input));
    expect(snapshot.contributions).toHaveLength(1);
    const contribution = snapshot.contributions[0];
    expect(contribution?.class).toBe('text+binary');
    expect(contribution?.assetIds).toEqual(['text-alias', 'fixture-alias']);
    expect(contribution?.bytes).toBe(String(bytes.byteLength));
    // The same bytes are one physical copy that belongs to both logical
    // subsets, so each aggregate charges them once and neither double-counts.
    expect(snapshot.textBytes).toBe(String(bytes.byteLength));
    expect(snapshot.binaryBytes).toBe(String(bytes.byteLength));
    const fixture = snapshot.assets.find((item) => item.id === 'fixture-alias');
    expect(fixture?.binary).toBe(true);
    expect(fixture?.text).toBe('');
  });

  it('refuses conflicting pins at one canonical source+path', () => {
    const first = asset(
      'text-alias',
      'evidence-text',
      'text/plain',
      'training/shared.txt',
      'one',
    );
    const second = asset(
      'text-alias-2',
      'evidence-text',
      'text/plain',
      'training/shared.txt',
      'two',
    );
    const result = admitTrainingPackage(
      buildInput({
        index: baseIndex({ assets: [assetEntry(first), assetEntry(second)] }),
        assets: [first, second],
      }),
    );
    expect(result.admitted).toBe(false);
    expect(codes(result)).toEqual(['mismatch@/assets/1/sha256']);
  });

  it('reports a declared asset whose bytes were not supplied', () => {
    const declared = asset(
      'sample',
      'evidence-text',
      'text/plain',
      'training/notes.txt',
      'hello',
    );
    const result = admitTrainingPackage(
      buildInput({
        index: baseIndex({ assets: [assetEntry(declared)] }),
        assets: [],
      }),
    );
    expect(result.admitted).toBe(false);
    expect(codes(result)).toEqual(['missing_asset@/assets']);
  });

  it('does not retain caller buffers or alias a reused index buffer', () => {
    const shared = new TextEncoder().encode('notes');
    const declared = asset(
      'sample',
      'evidence-text',
      'text/plain',
      'training/notes.txt',
      shared,
    );
    const input = buildInput({
      index: baseIndex({
        assets: [assetEntry(declared)],
        fictionalActors: [{ id: 'narrator', name: 'Fictional narrator' }],
        cases: [
          {
            id: 'example-case',
            title: 'Example Case',
            status: 'active',
            context: {},
            incidentIds: [],
            evidenceIds: ['sample'],
            findings: [],
            timeline: [],
          },
        ],
      }),
      assets: [declared],
    });
    // The caller deliberately reuses one buffer for the index and the child.
    const snapshot = assertAdmitted(admitTrainingPackage(input));
    const before = projectTrainingPackage(snapshot);
    input.indexBytes.fill(0x21);
    shared.fill(0x22);
    expect(projectTrainingPackage(snapshot)).toEqual(before);
    const codec = (before['codecs'] as Record<string, unknown>[])[0];
    expect(codec?.['text']).toBe('notes');
  });

  it('reports multi-issue root refusals in Core evaluation order', () => {
    const declared = asset(
      'BAD_ID',
      'evidence-text',
      'text/plain',
      'training/notes.txt',
      'notes',
    );
    const input = buildInput({
      index: baseIndex({
        id: 'package-id',
        assets: [assetEntry(declared)],
      }),
      assets: [declared],
    });
    // The declaring reference and the admitted narrative identity each differ
    // from the index id, so three independent issues accumulate. Core reports
    // the root `id`/`revision` mismatches before the record arrays.
    (input.reference as { id: string }).id = 'declared-id';
    (input.binding as { scenarioId: string }).scenarioId = 'narrative-id';
    const result = admitTrainingPackage(input);
    expect(result.admitted).toBe(false);
    expect(codes(result)).toEqual([
      'mismatch@/id',
      'invalid_value@/assets/0/id',
      'mismatch@/binding/scenarioId',
    ]);
  });

  it('reports multi-issue check definitions in Core evaluation order', () => {
    const definition = asset(
      'definition',
      'check-definition',
      'application/json',
      'training/check.json',
      JSON.stringify({
        id: 7,
        title: 7,
        description: 7,
        version: '1.0',
        inputs: 7,
        steps: 7,
        updatedAt: 'nope',
        updatedBy: 7,
        createdAt: 7,
      }),
    );
    const result = admitTrainingPackage(
      buildInput({
        index: baseIndex({
          assets: [assetEntry(definition)],
          checks: [{ id: 'check-a', definitionAssetId: 'definition' }],
        }),
        assets: [definition],
      }),
    );
    expect(result.admitted).toBe(false);
    // Core reads id, title, updatedBy, description, version, createdAt,
    // updatedAt, inputs, steps; `issues[0]` is observable, so keep that order.
    expect(codes(result)).toEqual([
      'invalid_type@/assets/0/id',
      'invalid_type@/assets/0/title',
      'invalid_type@/assets/0/updatedBy',
      'invalid_type@/assets/0/description',
      'invalid_value@/assets/0/version',
      'invalid_type@/assets/0/createdAt',
      'invalid_value@/assets/0/updatedAt',
      'invalid_type@/assets/0/inputs',
      'invalid_type@/assets/0/steps',
      'invalid_value@/assets/0',
    ]);
  });

  it('does not alias the caller reference, content pin or project identity', () => {
    const declared = asset(
      'sample',
      'evidence-text',
      'text/plain',
      'training/notes.txt',
      'hello',
    );
    const input = buildInput({
      index: baseIndex({ assets: [assetEntry(declared)] }),
      assets: [declared],
    });
    const snapshot = assertAdmitted(admitTrainingPackage(input));
    const projectionBefore = projectTrainingPackage(snapshot);
    const inventoryBefore = trustedPackageInventory(snapshot);
    const narrativeBefore = trustedNarrativeInventory(snapshot);
    const mutableReference = input.reference as { id: string; sha256: string };
    mutableReference.id = 'mutated';
    mutableReference.sha256 = 'f'.repeat(64);
    const mutablePin = input.binding.contentPin as {
      kind: 'git';
      commit: string;
    };
    mutablePin.commit = 'f'.repeat(40);
    const mutableProject = input.binding.project as { ownerOpaque: unknown };
    mutableProject.ownerOpaque = 'mutated';
    expect(snapshot.reference.id).toBe('example-training');
    expect(snapshot.binding.contentPin).toEqual({
      kind: 'git',
      commit: COMMIT,
    });
    expect(snapshot.binding.project.ownerOpaque).toBe('project-alpha');
    expect(projectTrainingPackage(snapshot)).toEqual(projectionBefore);
    expect(trustedPackageInventory(snapshot)).toEqual(inventoryBefore);
    expect(trustedNarrativeInventory(snapshot)).toEqual(narrativeBefore);
  });

  it('exposes no executable capability in an admitted snapshot', () => {
    const declared = asset(
      'sample',
      'evidence-text',
      'text/plain',
      'training/notes.txt',
      'hello',
    );
    const snapshot = assertAdmitted(
      admitTrainingPackage(
        buildInput({
          index: baseIndex({ assets: [assetEntry(declared)] }),
          assets: [declared],
        }),
      ),
    );
    const walk = (value: unknown, path: string): void => {
      expect(typeof value, path).not.toBe('function');
      if (Array.isArray(value)) {
        value.forEach((item, index) => walk(item, `${path}/${index}`));
        return;
      }
      if (value instanceof Map) {
        for (const [key, item] of value) walk(item, `${path}/${String(key)}`);
        return;
      }
      if (value !== null && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
          walk(item, `${path}/${key}`);
        }
      }
    };
    walk(snapshot, '');
    walk(projectTrainingPackage(snapshot), '');
  });
});

describe('training package native parity helpers', () => {
  it('formats RFC3339Nano exactly like the native projection', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['2024-01-02T03:04:05Z', '2024-01-02T03:04:05Z'],
      ['2024-01-02T03:04:05.500000000Z', '2024-01-02T03:04:05.5Z'],
      ['2024-01-02T03:04:05.000Z', '2024-01-02T03:04:05Z'],
      ['2024-01-02T03:04:05.123456789Z', '2024-01-02T03:04:05.123456789Z'],
      ['2024-01-02T03:04:05+02:00', '2024-01-02T03:04:05+02:00'],
      ['2024-01-02T03:04:05-00:00', '2024-01-02T03:04:05Z'],
      ['2024-01-02T03:04:05,25Z', '2024-01-02T03:04:05.25Z'],
    ];
    for (const [text, expected] of cases) {
      const parsed = parseRfc3339(text);
      expect(parsed, text).toBeDefined();
      if (parsed === undefined) continue;
      expect(formatRfc3339Nano(parsed), text).toBe(expected);
    }
    expect(parseRfc3339('2024-02-30T00:00:00Z')).toBeUndefined();
    expect(parseRfc3339('2024-01-02T00:00:00')).toBeUndefined();
    expect(parseRfc3339('2024-01-02 00:00:00Z')).toBeUndefined();
  });

  it('screens every credential syntax and allows placeholders', () => {
    const refused: readonly string[] = [
      'postgres://user:secret@host/db',
      // An explicitly present empty password still counts as an embedded
      // credential, exactly as Core's `u.User.Password()` presence check does.
      'postgres://u:@h/db',
      'user:secret@tcp(host)/db',
      'Server=h;User Id=u;Password=secret;',
      'https://h/api?api_key=abc',
      '{"password": "secret"}',
      'Authorization: Bearer abc',
      'X-API-Key: abc',
      '-- password=hunter2',
    ];
    for (const probe of refused) {
      expect(embedsCredential(probe), probe).toBe(true);
    }
    const allowed: readonly string[] = [
      'postgres://user@host/db',
      'UPDATE users SET password = :new_password',
      'WHERE token = @token',
      'WHERE api_key = $1',
      'SELECT password_hash FROM users',
      'reset_password=true',
      'api_key={token}',
      'x = <password>',
      'Authorization: Bearer {token}',
      'https://h/api?page_token=abc',
      'ADR-12: a notes heading',
    ];
    for (const probe of allowed) {
      expect(embedsCredential(probe), probe).toBe(false);
    }
  });

  it('unwraps nested escaped JSON credentials like Core and keeps placeholders', () => {
    let credential = '{"password": "secret"}';
    let placeholder = '{"api_key": "{token}"}';
    for (let depth = 1; depth <= 4; depth += 1) {
      credential = JSON.stringify(credential);
      placeholder = JSON.stringify(placeholder);
      expect(embedsCredential(credential), `credential depth ${depth}`).toBe(
        true,
      );
      expect(embedsCredential(placeholder), `placeholder depth ${depth}`).toBe(
        false,
      );
    }
    // A two-backslash run before each quote is the case where Core's second
    // replacement also acts on the first replacement's output; both the
    // credential and the placeholder keep their Core verdict.
    expect(embedsCredential('\\\\"password\\\\": \\\\"secret\\\\"')).toBe(true);
    expect(embedsCredential('\\\\"api_key\\\\": \\\\"{token}\\\\"')).toBe(false);
  });

  it('rejects credential material in a hydrated query title and text', () => {
    const query = {
      id: 'queries/retry',
      title: 'Retry',
      text: 'select 1',
      connectionId: 'fixture-connection',
      parameters: [],
    };
    expect(validHydratedQuery(query)).toBe(true);
    expect(
      validHydratedQuery({ ...query, text: 'postgres://u:p@h/db' }),
    ).toBe(false);
    expect(
      validHydratedQuery({ ...query, text: 'postgres://u:@h/db' }),
    ).toBe(false);
    expect(
      validHydratedQuery({ ...query, title: 'password=secret' }),
    ).toBe(false);
    expect(
      validHydratedQuery({ ...query, connectionId: 'not a connection id' }),
    ).toBe(false);
    expect(
      validHydratedQuery({
        ...query,
        parameters: [
          {
            id: 'limit',
            type: 'integer',
            title: '',
            isRequired: false,
            defaultValue: { kind: 'integer', lexeme: '10' },
          },
        ],
      }),
    ).toBe(true);
  });

  it('keeps the native typed-value, set and identifier rules', () => {
    const value = (type: NativeTypedValue['type'], str = ''): NativeTypedValue => ({
      type,
      str,
      num: 0,
      bool: false,
    });
    expect(validTypedValue(value('integer', '01'))).toBe(false);
    expect(validTypedValue(value('integer', '-12'))).toBe(true);
    expect(validTypedValue(value('decimal', '1.50'))).toBe(true);
    expect(validTypedValue(value('decimal', '.5'))).toBe(false);
    expect(validTypedValue(value('date', '2024-02-29'))).toBe(true);
    expect(validTypedValue(value('date', '2023-02-29'))).toBe(false);
    expect(validTypedValue(value('datetime', '2024-01-01T00:00:00Z'))).toBe(true);
    expect(validTypedValue(value('datetime', '2024-01-01T00:00:00+01:00'))).toBe(
      false,
    );
    const sorted = [value('integer', '1'), value('integer', '2')];
    expect(validTypedValueSet(sorted)).toBe(true);
    expect(validTypedValueSet([...sorted].reverse())).toBe(false);
    expect(validTypedValueSet([value('integer', '1'), value('integer', '1')])).toBe(
      false,
    );
    expect(validTypedValueSet([value('null')])).toBe(false);
    expect(validTypedValueSet([value('integer', '1'), value('string', 'a')])).toBe(
      false,
    );
    expect(validParameterName('CustomerId')).toBe(true);
    expect(validParameterName('customer_id')).toBe(true);
    expect(validParameterName('1customer')).toBe(false);
    expect(validParameterName('bad name')).toBe(false);
    expect(validQueryRef('folder/retry')).toBe(true);
    expect(validQueryRef('../retry')).toBe(false);
    expect(validQueryRef('folder//retry')).toBe(false);
  });
});

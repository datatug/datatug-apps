import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ChallengeCheckDefinitionPart,
  ChallengeManifest,
  ChallengeStructuredPart,
} from './challenge-contract';
import {
  ChallengeExecutionService,
  type ChallengeAssetReader,
  type ChallengeCheckPartAnswer,
  type ChallengePartAnswer,
  type ChallengePartDetail,
  type ChallengeSqlPartAnswer,
  type ChallengeSubmissionResult,
} from './challenge-execution';
import { ChallengeRuntime } from './challenge-runtime';
import type { ChallengeSqlPartResult } from './challenge-grade';
import { loadChallengeManifest } from './challenge-manifest';
import {
  InProcessChallengeWorker,
  ScriptedChallengeWorker,
} from './challenge-runtime.spec-helper';
import {
  CHALLENGE_PARITY_CORE_COMMIT,
  CHALLENGE_PARITY_ROOT,
  CHALLENGE_PUBLIC_CHALLENGE_ID,
  CHALLENGE_PUBLIC_PROJECT_COMMIT,
  goldenAnswer,
  readChallengeFixtures,
  readChallengeGolden,
  readChallengeManifestBytes,
  readPublicFixtures,
  readPublicManifestBytes,
} from './challenge-parity.spec-helper';

const DEDUPLICATE = 'deduplicate-customers';
const RETRY = 'retry-evidence';
const PROJECT = `github.com/datatug/datatug-core@${CHALLENGE_PARITY_CORE_COMMIT}`;
const PROJECT_PIN = {
  kind: 'git-commit',
  commit: CHALLENGE_PARITY_CORE_COMMIT,
} as const;
const PIN_DEDUPLICATE = {
  projectId: PROJECT,
  projectPin: PROJECT_PIN,
  challengeId: DEDUPLICATE,
  revision: 1,
} as const;
const PIN_RETRY = {
  projectId: PROJECT,
  projectPin: PROJECT_PIN,
  challengeId: RETRY,
  revision: 1,
} as const;
const PUBLIC_PIN = {
  projectId: 'github.com/datatug/datatug-demo-project/demo-project-1',
  projectPin: {
    kind: 'git-commit',
    commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
  },
  challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
  revision: 1,
} as const;

function findPart(manifest: ChallengeManifest, id: string) {
  const part = manifest.parts.find((entry) => entry.id === id);
  if (part === undefined) throw new Error(`part "${id}" is missing`);
  return part;
}

function checkPart(manifest: ChallengeManifest): ChallengeCheckDefinitionPart {
  const part = findPart(manifest, 'prevention-check');
  if (part.checkDefinition === undefined) {
    throw new Error('prevention-check is not a Check definition part');
  }
  return part.checkDefinition;
}

function structuredPart(manifest: ChallengeManifest): ChallengeStructuredPart {
  const part = findPart(manifest, 'evidence-pairs');
  if (part.structured === undefined) {
    throw new Error('evidence-pairs is not a structured part');
  }
  return part.structured;
}

function fixtureSourcePath(assetPath: string): string {
  // The Core testdata keeps fixture bytes under
  // `fixtures/<challengeId>/<fixtureId>.db`, while the published asset
  // convention is `challenges/<challengeId>/fixtures/<fixtureId>.db`.
  const match = /^challenges\/([^/]+)\/fixtures\/([^/]+)\.db$/u.exec(assetPath);
  if (match !== null) {
    return join(
      CHALLENGE_PARITY_ROOT,
      'fixtures',
      match[1],
      `${match[2]}.db`,
    );
  }
  return join(CHALLENGE_PARITY_ROOT, assetPath);
}

function fileAssets(projectId: string = PROJECT): ChallengeAssetReader {
  return {
    async read(request) {
      expect(request.projectId).toBe(projectId);
      expect(request.projectPin).toEqual(PROJECT_PIN);
      expect(request.routePath).toBe(
        `challenge/${request.challengeId}/v/${String(request.revision)}`,
      );
      const expectedPath =
        request.kind === 'manifest'
          ? `challenges/${request.challengeId}/${String(request.revision)}.json`
          : `challenges/${request.challengeId}/fixtures/${String(request.fixtureId)}.db`;
      expect(request.assetPath).toBe(expectedPath);
      try {
        return new Uint8Array(
          readFileSync(fixtureSourcePath(request.assetPath)),
        );
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * Reads the actual nine-fixture public revision. It deliberately serves only
 * the Core `.db` convention and has no business-specific alias or fallback.
 */
function publicFileAssets(): ChallengeAssetReader {
  return {
    async read(request) {
      expect(request.projectId).toBe(PUBLIC_PIN.projectId);
      expect(request.projectPin).toEqual(PUBLIC_PIN.projectPin);
      expect(request.challengeId).toBe(CHALLENGE_PUBLIC_CHALLENGE_ID);
      expect(request.revision).toBe(1);
      expect(request.routePath).toBe(
        `challenge/${CHALLENGE_PUBLIC_CHALLENGE_ID}/v/1`,
      );
      if (request.kind === 'manifest') {
        expect(request.assetPath).toBe(
          `challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/1.json`,
        );
        return readPublicManifestBytes();
      }
      expect(request.assetPath).toBe(
        `challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/fixtures/${String(request.fixtureId)}.db`,
      );
      return readPublicFixtures()[String(request.fixtureId)];
    },
  };
}

function realRuntime(): ChallengeRuntime {
  return new ChallengeRuntime({
    createWorker: () => new InProcessChallengeWorker(),
  });
}

function serviceFor(
  runtime: ChallengeRuntime,
  checkSql: string | undefined,
): ChallengeExecutionService {
  return new ChallengeExecutionService({
    assets: fileAssets(),
    checkQueries: (queryId: string) =>
      checkSql !== undefined && queryId === 'queries/duplicate-emails'
        ? checkSql
        : undefined,
    runtime,
  });
}

function sqlAnswer(partId: string, sql: string): ChallengeSqlPartAnswer {
  return { partId, answerKind: 'sql', sql };
}

function checkAnswer(manifest: ChallengeManifest): ChallengeCheckPartAnswer {
  const part = checkPart(manifest);
  return {
    partId: 'prevention-check',
    answerKind: 'check-definition',
    queryId: part.queryIds[0],
    expectation: part.expectation,
  };
}

function correctStructured(
  manifest: ChallengeManifest,
): ChallengePartAnswer {
  return {
    partId: 'evidence-pairs',
    answerKind: 'structured',
    selections: structuredPart(manifest).expected.selections,
  };
}

function sqlDetail(
  result: ChallengeSubmissionResult,
  partId: string,
): ChallengeSqlPartResult {
  const detail = result.details.find(
    (
      entry,
    ): entry is Extract<
      ChallengePartDetail,
      { readonly answerKind: 'sql' }
    > => entry.partId === partId && entry.answerKind === 'sql',
  );
  if (detail === undefined) {
    throw new Error(`SQL detail for part "${partId}" is missing`);
  }
  return detail.result;
}

describe('challenge execution on real SQLite WASM', () => {
  const dedupGolden = readChallengeGolden(DEDUPLICATE);
  const retryGolden = readChallengeGolden(RETRY);
  const referenceSql = goldenAnswer(dedupGolden, 'reference').sql ?? '';
  const alternativeSql = goldenAnswer(dedupGolden, 'alternative').sql ?? '';
  const checkSql = goldenAnswer(dedupGolden, 'check-duplicate-groups').sql ?? '';

  it('passes two distinct correct deduplication formulations and the published Check', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);
    for (const sql of [referenceSql, alternativeSql]) {
      const result = await service.submit(opened, [
        sqlAnswer('delete-duplicates', sql),
        checkAnswer(opened.manifest),
      ]);
      expect(
        result.complete,
        JSON.stringify(result.errors),
      ).toBe(true);
      expect(result.parts.every((part) => part.outcome === 'pass')).toBe(true);
      expect(result.details).toHaveLength(2);
    }
  });

  it('grades the actual nine-fixture public revision through an injected reader', async () => {
    const service = new ChallengeExecutionService({
      assets: publicFileAssets(),
      runtime: realRuntime(),
    });
    const opened = await service.open(PUBLIC_PIN);
    expect(opened.definitionDigest).toBe(
      '1f13c11b2bb20a4c1024525236a86aa3c976f6e0994f151d12e0c22f421f5a51',
    );
    expect(opened.fixtureIDs()).toHaveLength(9);
    expect(opened.fixtureIDs()).toEqual(
      [
        'basic',
        'case-whitespace',
        'generated-variant-01',
        'generated-variant-02',
        'generated-variant-03',
        'multi-group',
        'no-duplicates',
        'nonsequential-created-at',
        'null-empty',
      ],
    );

    const manifest = loadChallengeManifest(readPublicManifestBytes());
    const reference =
      manifest.referenceSolutions[0]?.answer.sql ?? '';
    expect(reference).not.toBe('');

    const passed = await service.submit(opened, [
      sqlAnswer('delete-duplicates', reference),
    ]);
    expect(passed.complete, JSON.stringify(passed.errors)).toBe(true);
    const detail = sqlDetail(passed, 'delete-duplicates');
    expect(detail.cases).toHaveLength(9);
    expect(detail.cases.every((entry) => entry.outcome === 'pass')).toBe(true);

    // A row-count-preserving but wrong retention rule must fail on real WASM.
    const wrong = `DELETE FROM customers
WHERE id IN (SELECT MAX(id) FROM customers GROUP BY email)`;
    const failed = await service.submit(opened, [
      sqlAnswer('delete-duplicates', wrong),
    ]);
    expect(failed.complete).toBe(false);
    const failedDetail = sqlDetail(failed, 'delete-duplicates');
    expect(failedDetail.cases.some((entry) => entry.outcome === 'fail')).toBe(
      true,
    );
  });

  it('fails wrong row-count, earliest-created-at, case and NULL mutations on real WASM', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);

    const earliest = goldenAnswer(dedupGolden, 'wrong-earliest-created-at');
    const earliestResult = await service.submit(opened, [
      sqlAnswer('delete-duplicates', earliest.sql ?? ''),
      checkAnswer(opened.manifest),
    ]);
    expect(earliestResult.complete).toBe(false);
    const earliestDetail = sqlDetail(earliestResult, 'delete-duplicates');
    const nonsequential = earliestDetail.cases.find(
      (entry) => entry.fixture === 'nonsequential',
    );
    expect(nonsequential?.outcome).toBe('fail');
    expect(nonsequential?.problem).toBe('invariant');
    expect(nonsequential?.invariantId).toBe('keep-lowest-id');
    expect(nonsequential?.message).toContain('keep-lowest-id');

    const maxId = goldenAnswer(dedupGolden, 'wrong-max-id');
    expect(
      (
        await service.submit(opened, [
          sqlAnswer('delete-duplicates', maxId.sql ?? ''),
          checkAnswer(opened.manifest),
        ])
      ).complete,
    ).toBe(false);

    const nocase = goldenAnswer(dedupGolden, 'wrong-nocase');
    const nocaseResult = await service.submit(opened, [
      sqlAnswer('delete-duplicates', nocase.sql ?? ''),
      checkAnswer(opened.manifest),
    ]);
    expect(nocaseResult.complete).toBe(false);
    expect(
      sqlDetail(nocaseResult, 'delete-duplicates').cases.find(
        (entry) => entry.fixture === 'null-text',
      )?.outcome,
    ).toBe('fail');

    const hardcoded = goldenAnswer(dedupGolden, 'wrong-hardcoded');
    const hardcodedResult = await service.submit(opened, [
      sqlAnswer('delete-duplicates', hardcoded.sql ?? ''),
      checkAnswer(opened.manifest),
    ]);
    expect(hardcodedResult.complete).toBe(false);
    expect(
      sqlDetail(hardcodedResult, 'delete-duplicates').cases.find(
        (entry) => entry.fixture === 'nonsequential',
      )?.outcome,
    ).toBe('fail');
  });

  it('produces the documented wrong evidence on real WASM', async () => {
    const fixtures = readChallengeFixtures(DEDUPLICATE);
    const manifest = loadChallengeManifest(
      readChallengeManifestBytes(DEDUPLICATE),
    );
    const pinOf = (fixtureId: string) => {
      const pin = manifest.fixtureSuite.fixtures.find(
        (entry) => entry.id === fixtureId,
      );
      if (pin === undefined) throw new Error(`fixture pin "${fixtureId}"`);
      return { sha256: pin.sha256, bytes: pin.bytes };
    };
    const exploration = realRuntime().createExploration('write');
    try {
      await exploration.open(
        fixtures['nonsequential'],
        pinOf('nonsequential'),
      );
      const earliest = goldenAnswer(dedupGolden, 'wrong-earliest-created-at');
      await exploration.run(earliest.sql ?? '');
      await exploration.run(earliest.sql ?? '');
      const ids = (
        await exploration.run('SELECT id FROM customers ORDER BY id')
      ).rows.map((row) => row[0]);
      expect(ids).toContain(21n);
      expect(ids).not.toContain(20n);

      await exploration.reset(fixtures['null-text'], pinOf('null-text'));
      const nocase = goldenAnswer(dedupGolden, 'wrong-nocase');
      await exploration.run(nocase.sql ?? '');
      await exploration.run(nocase.sql ?? '');
      const nocaseIds = (
        await exploration.run('SELECT id FROM customers ORDER BY id')
      ).rows.map((row) => row[0]);
      expect(nocaseIds).toContain(5n);
      expect(nocaseIds).not.toContain(6n);
    } finally {
      exploration.dispose();
    }
  });

  it('fails an answer that only becomes correct after two runs', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);
    // The first run removes only the current highest duplicate per group; the
    // second run removes the next one and reaches the expected final state. The
    // once-state was not already correct, so the declared two-run idempotency
    // contract is violated even though the final state matches.
    const nonIdempotent = `DELETE FROM customers
WHERE id IN (
  SELECT MAX(id) FROM customers GROUP BY email
)
AND EXISTS (
  SELECT 1 FROM customers AS keep
  WHERE keep.email IS customers.email COLLATE BINARY
    AND keep.id < customers.id
)`;
    const result = await service.submit(opened, [
      sqlAnswer('delete-duplicates', nonIdempotent),
      checkAnswer(opened.manifest),
    ]);
    expect(result.complete).toBe(false);
    const detail = sqlDetail(result, 'delete-duplicates');
    const threeMember = detail.cases.find(
      (entry) => entry.fixture === 'three-member',
    );
    expect(threeMember?.outcome).toBe('fail');
    expect(threeMember?.problem).toBe('idempotency');
  });

  it('grades typed results and closed structured answers on real WASM', async () => {
    const service = serviceFor(realRuntime(), undefined);
    const opened = await service.open(PIN_RETRY);
    const reference = goldenAnswer(retryGolden, 'reference');
    const alternative = goldenAnswer(retryGolden, 'alternative');

    for (const sql of [reference.sql ?? '', alternative.sql ?? '']) {
      const result = await service.submit(opened, [
        sqlAnswer('requests', sql),
        correctStructured(opened.manifest),
      ]);
      expect(
        result.complete,
        JSON.stringify(result.errors),
      ).toBe(true);
    }

    const wrong = goldenAnswer(retryGolden, 'wrong-same-row-count');
    const wrongResult = await service.submit(opened, [
      sqlAnswer('requests', wrong.sql ?? ''),
      correctStructured(opened.manifest),
    ]);
    expect(wrongResult.complete).toBe(false);
    const wrongSql = sqlDetail(wrongResult, 'requests');
    expect(wrongSql.cases[0].problem).toBe('row-content');
    expect(
      wrongResult.parts.find((part) => part.partId === 'requests')?.outcome,
    ).toBe('fail');

    const wrongEvidence: ChallengePartAnswer = {
      partId: 'evidence-pairs',
      answerKind: 'structured',
      selections: {
        'evidence-pairs': ['r2-a2-a3-trace', 'r3-a4-a5-trace'],
      },
    };
    const wrongEvidenceResult = await service.submit(opened, [
      sqlAnswer('requests', reference.sql ?? ''),
      wrongEvidence,
    ]);
    expect(wrongEvidenceResult.complete).toBe(false);
    expect(
      wrongEvidenceResult.parts.find(
        (part) => part.partId === 'evidence-pairs',
      )?.problem,
    ).toBe('selection-mismatch');

    const unknownField: ChallengePartAnswer = {
      partId: 'evidence-pairs',
      answerKind: 'structured',
      selections: {
        'evidence-pairs': ['r2-a2-a3-trace', 'r4-a6-a7-trace'],
        'free-text': ['anything'],
      },
    };
    const unknownFieldResult = await service.submit(opened, [
      sqlAnswer('requests', reference.sql ?? ''),
      unknownField,
    ]);
    expect(unknownFieldResult.complete).toBe(false);
    expect(
      unknownFieldResult.parts.find(
        (part) => part.partId === 'evidence-pairs',
      )?.problem,
    ).toBe('unknown-field');
  });

  it('requires every required part and refuses missing or invalid answers', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);

    const wrongCheck = checkAnswer(opened.manifest);
    const result = await service.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
      { ...wrongCheck, expectation: { ...wrongCheck.expectation, expected: { type: 'integer', value: '100' } } },
    ]);
    expect(result.complete).toBe(false);
    expect(result.blockingParts).toEqual(['prevention-check']);

    const missing = await service.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
    ]);
    expect(missing.complete).toBe(false);
    expect(
      missing.parts.find((part) => part.partId === 'prevention-check')?.problem,
    ).toBe('missing-answer');

    const empty = await service.submit(opened, [
      sqlAnswer('delete-duplicates', ''),
      checkAnswer(opened.manifest),
    ]);
    expect(empty.complete).toBe(false);
    expect(
      empty.parts.find((part) => part.partId === 'delete-duplicates')?.problem,
    ).toBe('sql-empty');

    const unknownPart = await service.submit(opened, [
      sqlAnswer('not-a-part', 'SELECT 1'),
    ]);
    expect(unknownPart.complete).toBe(false);
    expect(unknownPart.errors[0]?.code).toBe('invalid_answer');
  });

  it('rejects an over-limit result instead of silently truncating it', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);
    const tooManyRows = `WITH RECURSIVE nums(x) AS (
  SELECT 1 UNION ALL SELECT x + 1 FROM nums WHERE x < 1001
) SELECT x FROM nums`;
    const result = await service.submit(opened, [
      sqlAnswer('delete-duplicates', tooManyRows),
      checkAnswer(opened.manifest),
    ]);
    expect(result.complete).toBe(false);
    const detail = sqlDetail(result, 'delete-duplicates');
    expect(detail.outcome).toBe('unknown');
    expect(detail.problem).toBe('execution-error');
    expect(detail.message).toContain('result_rows');

    const tooMuchSql = await service.submit(opened, [
      sqlAnswer('delete-duplicates', `SELECT 1 ${' '.repeat(64 * 1024)}`),
      checkAnswer(opened.manifest),
    ]);
    expect(tooMuchSql.complete).toBe(false);
    expect(
      tooMuchSql.parts.find((part) => part.partId === 'delete-duplicates')
        ?.problem,
    ).toBe('sql-bytes');
  });

  it('turns a failing Check query into an unknown part, never a pass', async () => {
    const service = serviceFor(realRuntime(), 'SELECT * FROM missing_table');
    const opened = await service.open(PIN_DEDUPLICATE);
    const result = await service.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
      checkAnswer(opened.manifest),
    ]);
    expect(result.complete).toBe(false);
    expect(
      result.parts.find((part) => part.partId === 'prevention-check')?.outcome,
    ).toBe('unknown');
    expect(
      result.parts.find((part) => part.partId === 'prevention-check')?.problem,
    ).toBe('execution-error');
  });

  it('cancels an in-flight submission and ignores late replies', async () => {
    const workers: ScriptedChallengeWorker[] = [];
    const runtime = new ChallengeRuntime({
      createWorker: () => {
        const worker = new ScriptedChallengeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const service = serviceFor(runtime, checkSql);
    const opened = await service.open(PIN_DEDUPLICATE);
    const submit = service.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
      checkAnswer(opened.manifest),
    ]);
    await vi.waitFor(() => expect(workers.length).toBeGreaterThan(0));
    const generation = workers[0].lastRequest().generation;
    service.cancel();
    const result = await submit;
    expect(result.complete).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.parts.every((part) => part.outcome === 'unknown')).toBe(true);

    workers[0].reply({
      generation,
      ok: true,
      result: {
        columns: ['x'],
        columnStorage: ['integer'],
        rows: [[1n]],
        changes: 0,
        memoryBytes: 8 * 1024 * 1024,
      },
    });
    await Promise.resolve();
    expect(result.complete).toBe(false);
  });

  it('rejects non-immutable or malformed project pins before reading any asset', async () => {
    let reads = 0;
    const service = new ChallengeExecutionService({
      assets: {
        read: async () => {
          reads += 1;
          return undefined;
        },
      },
      runtime: realRuntime(),
    });
    const badPins: readonly unknown[] = [
      undefined,
      'main',
      'latest',
      { kind: 'git-commit', commit: 'main' },
      { kind: 'git-commit', commit: 'latest' },
      { kind: 'git-commit', commit: 'abc1234' },
      { kind: 'git-commit', commit: CHALLENGE_PARITY_CORE_COMMIT.toUpperCase() },
      { kind: 'content-digest', digest: 'a'.repeat(63) },
      { kind: 'branch', name: 'main' },
      {
        kind: 'git-commit',
        commit: CHALLENGE_PARITY_CORE_COMMIT,
        extra: true,
      },
    ];
    for (const projectPin of badPins) {
      await expect(
        service.open({
          ...PIN_DEDUPLICATE,
          projectPin,
        } as unknown as typeof PIN_DEDUPLICATE),
      ).rejects.toMatchObject({ code: 'definition_pin_mismatch' });
    }
    expect(reads).toBe(0);
  });

  it('rejects writes on a read challenge at SQLite’s authorizer boundary', async () => {
    const original = JSON.parse(
      new TextDecoder().decode(readPublicManifestBytes()),
    ) as Record<string, unknown>;
    original['allowedOperation'] = 'read';
    const readDefinition = new TextEncoder().encode(JSON.stringify(original));
    const readAssets: ChallengeAssetReader = {
      read: async (request) =>
        request.kind === 'manifest'
          ? readDefinition
          : readPublicFixtures()[String(request.fixtureId)],
    };
    const service = new ChallengeExecutionService({
      assets: readAssets,
      runtime: realRuntime(),
    });
    const opened = await service.open(PUBLIC_PIN);
    expect(opened.manifest.allowedOperation).toBe('read');
    const reference = loadChallengeManifest(readPublicManifestBytes())
      .referenceSolutions[0]?.answer.sql ?? '';

    const result = await service.submit(opened, [
      sqlAnswer('delete-duplicates', reference),
    ]);
    expect(result.complete).toBe(false);
    const detail = sqlDetail(result, 'delete-duplicates');
    expect(detail.cases.every((entry) => entry.outcome === 'unknown')).toBe(
      true,
    );
    expect(
      detail.cases.every((entry) => entry.problem === 'execution-error'),
    ).toBe(true);
    expect(detail.cases[0]?.message).toContain('sql_forbidden');

    const exploration = realRuntime().createExploration();
    try {
      await exploration.open(readPublicFixtures()['basic']);
      await expect(exploration.run('DELETE FROM customers')).rejects.toMatchObject({
        code: 'sql_forbidden',
      });
      await expect(
        exploration.run('WITH doomed AS (SELECT 1) DELETE FROM customers'),
      ).rejects.toMatchObject({ code: 'sql_forbidden' });
      await expect(
        exploration.run('DELETE FROM customers; SELECT 1'),
      ).rejects.toMatchObject({ code: 'sql_forbidden' });
      await exploration.reset(readPublicFixtures()['basic']);
      await expect(exploration.run('DELETE FROM customers')).rejects.toMatchObject({
        code: 'sql_forbidden',
      });
    } finally {
      exploration.dispose();
    }
  });

  it('rejects unknown keys in SQL, structured and Check answer objects', async () => {
    const dedup = serviceFor(realRuntime(), checkSql);
    const opened = await dedup.open(PIN_DEDUPLICATE);
    const withUnknown = {
      ...sqlAnswer('delete-duplicates', referenceSql),
      extra: true,
    } as unknown as ChallengeSqlPartAnswer;
    const sqlResult = await dedup.submit(opened, [
      withUnknown,
      checkAnswer(opened.manifest),
    ]);
    expect(sqlResult.complete).toBe(false);
    expect(sqlResult.errors[0]?.code).toBe('invalid_answer');
    expect(sqlResult.errors[0]?.message).toContain('unknown field "extra"');

    const unknownCheck = {
      ...checkAnswer(opened.manifest),
      extra: true,
    } as unknown as ChallengeCheckPartAnswer;
    const checkResult = await dedup.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
      unknownCheck,
    ]);
    expect(checkResult.complete).toBe(false);
    expect(checkResult.errors[0]?.code).toBe('invalid_answer');

    const retry = serviceFor(realRuntime(), undefined);
    const retryOpened = await retry.open(PIN_RETRY);
    const reference = goldenAnswer(retryGolden, 'reference');
    const unknownStructured = {
      ...correctStructured(retryOpened.manifest),
      extra: true,
    } as unknown as ChallengePartAnswer;
    const structuredResult = await retry.submit(retryOpened, [
      sqlAnswer('requests', reference.sql ?? ''),
      unknownStructured,
    ]);
    expect(structuredResult.complete).toBe(false);
    expect(structuredResult.errors[0]?.code).toBe('invalid_answer');
    expect(structuredResult.errors[0]?.message).toContain('unknown field "extra"');
  });

  it('counts saved-query resolution in the shared 60 second submission budget', async () => {
    vi.useFakeTimers();
    try {
      const workers: ScriptedChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: () => {
          const worker = new ScriptedChallengeWorker();
          workers.push(worker);
          return worker;
        },
      });
      let resolveLate: ((sql: string) => void) | undefined;
      const service = new ChallengeExecutionService({
        assets: fileAssets(),
        checkQueries: () =>
          new Promise<string>((resolve) => {
            resolveLate = resolve;
          }),
        runtime,
      });
      const opened = await service.open(PIN_DEDUPLICATE);

      const submission = service.submit(opened, [
        sqlAnswer('delete-duplicates', referenceSql),
        checkAnswer(opened.manifest),
      ]);
      await vi.advanceTimersByTimeAsync(60_000);
      const result = await submission;

      expect(result.complete).toBe(false);
      expect(result.cancelled).toBe(false);
      expect(result.errors.some((error) => error.code === 'submission_deadline')).toBe(
        true,
      );
      expect(workers).toHaveLength(0);

      // A late reply after the budget must not start a worker or complete.
      resolveLate?.('SELECT 1');
      await Promise.resolve();
      await Promise.resolve();
      expect(workers).toHaveLength(0);
      expect(result.complete).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels during saved-query resolution without starting a worker', async () => {
    const workers: ScriptedChallengeWorker[] = [];
    const runtime = new ChallengeRuntime({
      createWorker: () => {
        const worker = new ScriptedChallengeWorker();
        workers.push(worker);
        return worker;
      },
    });
    let resolveLate: ((sql: string) => void) | undefined;
    const service = new ChallengeExecutionService({
      assets: fileAssets(),
      checkQueries: () =>
        new Promise<string>((resolve) => {
          resolveLate = resolve;
        }),
      runtime,
    });
    const opened = await service.open(PIN_DEDUPLICATE);
    const submission = service.submit(opened, [
      sqlAnswer('delete-duplicates', referenceSql),
      checkAnswer(opened.manifest),
    ]);
    await vi.waitFor(() => expect(resolveLate).toBeDefined());
    service.cancel();
    const result = await submission;
    expect(result.complete).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.errors[0]?.code).toBe('cancelled');
    expect(workers).toHaveLength(0);

    resolveLate?.('SELECT 1');
    await Promise.resolve();
    await Promise.resolve();
    expect(workers).toHaveLength(0);
    expect(result.complete).toBe(false);
  });

  it('passes the remaining submission budget into later fixture grading', async () => {
    vi.useFakeTimers();
    try {
      const workers: ScriptedChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: () => {
          const worker = new ScriptedChallengeWorker();
          workers.push(worker);
          return worker;
        },
      });
      const service = new ChallengeExecutionService({
        assets: fileAssets(),
        checkQueries: () =>
          new Promise<string>((resolve) => {
            setTimeout(() => resolve('SELECT 1'), 59_500);
          }),
        runtime,
      });
      const opened = await service.open(PIN_DEDUPLICATE);
      const submission = service.submit(opened, [
        sqlAnswer('delete-duplicates', referenceSql),
        checkAnswer(opened.manifest),
      ]);
      await vi.advanceTimersByTimeAsync(60_000);
      const result = await submission;
      expect(result.complete).toBe(false);
      expect(result.errors.some((error) => error.code === 'submission_deadline')).toBe(
        true,
      );
      expect(workers).toHaveLength(1);
      expect(workers[0].terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('validates the exact definition pin and resolves only generated asset paths', async () => {
    const service = serviceFor(realRuntime(), checkSql);
    await expect(
      service.open({ ...PIN_DEDUPLICATE, projectId: ' pinned ' }),
    ).rejects.toMatchObject({ code: 'definition_pin_mismatch' });

    const mismatched: ChallengeAssetReader = {
      read: async (request) =>
        request.kind === 'manifest'
          ? readChallengeManifestBytes(RETRY)
          : undefined,
    };
    const mismatchedService = new ChallengeExecutionService({
      assets: mismatched,
      runtime: realRuntime(),
    });
    await expect(mismatchedService.open(PIN_DEDUPLICATE)).rejects.toMatchObject({
      code: 'definition_pin_mismatch',
    });

    const missingManifest = new ChallengeExecutionService({
      assets: { read: async () => undefined },
      runtime: realRuntime(),
    });
    await expect(missingManifest.open(PIN_DEDUPLICATE)).rejects.toMatchObject({
      code: 'asset_unavailable',
    });

    const missingFixture = new ChallengeExecutionService({
      assets: {
        read: async (request) =>
          request.kind === 'manifest'
            ? readChallengeManifestBytes(DEDUPLICATE)
            : undefined,
      },
      runtime: realRuntime(),
    });
    await expect(missingFixture.open(PIN_DEDUPLICATE)).rejects.toMatchObject({
      code: 'fixture_missing',
    });

    const tamperedFixture = new ChallengeExecutionService({
      assets: {
        read: async (request) => {
          const bytes = await fileAssets().read(request);
          if (
            request.kind === 'fixture' &&
            request.fixtureId === 'nonsequential' &&
            bytes !== undefined
          ) {
            bytes[0] ^= 0xff;
          }
          return bytes;
        },
      },
      runtime: realRuntime(),
    });
    await expect(tamperedFixture.open(PIN_DEDUPLICATE)).rejects.toMatchObject({
      code: 'fixture_hash',
    });
  });
});

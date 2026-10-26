import { expect, test } from '../helpers/demodb-guard';
import {
  attachJson,
  continueUntimed,
  deliverControlledReply,
  editorOf,
  execRequestKeys,
  execRequestState,
  findChallengeWorkerScriptUrl,
  gridDataCells,
  gridRows,
  installChallengeWorkerMemoryObserver,
  installTransportAudit,
  installWorkerProbe,
  openChallenge,
  readEditorText,
  runErrorText,
  runExploration,
  screenshot,
  setSql,
  sqlSha256,
  submit,
  waitForNewLiveExec,
  workerActivity,
  workerObservations,
  workerRecords,
} from './challenge-page';
import { DEDUP_SQL, publicChallengeHref } from './challenges-constants';

// CPU-bound and memory-flat: 1000^4 aggregate iterations cannot finish inside the 10-second budget,
// and unlike unbounded recursion it does not grow the WASM heap while it spins.
const HEAVY =
  'WITH RECURSIVE c(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM c WHERE x < 1000) ' +
  'SELECT count(*) FROM c AS a, c AS b, c AS c2, c AS d;';
const MIB = 1024 * 1024;
/** The exact engine cap: 2048 pages of 65536 bytes. An equal check fails a 96 MiB or 256 MiB cap. */
const ENGINE_PAGE_BYTES = 65_536;
const ENGINE_MAXIMUM_PAGES = 2048;
const ENGINE_CEILING = ENGINE_MAXIMUM_PAGES * ENGINE_PAGE_BYTES;
const SENTINEL = 'STALE-CONTROLLED-REPLY';
/**
 * The lane's largest authored input: about 120 KB, well over the 64 KiB SQL cap. It is a single
 * statement whose string literal keeps two consecutive spaces, so a whitespace-normalizing proof
 * cannot pass it.
 */
const LARGE_SQL = `--${' x'.repeat(60_000)}\nSELECT 'kept  spaces' AS value;`;
const SMALL_SQL = "SELECT 'first  value' AS value;";

async function expectRunError(page: Parameters<typeof editorOf>[0], pattern: RegExp): Promise<void> {
  const error = page.locator('.author-results ion-card[color="danger"]');
  await expect(error).toBeVisible({ timeout: 30_000 });
  await expect(error).toContainText(pattern);
}

test.describe('limits and cancellation', () => {
  test.beforeEach(async ({ context }) => {
    await installWorkerProbe(context);
  });

  test('expensive exploration SQL can be cancelled while keeping the edit, then recover', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);
    await setSql(page, HEAVY);
    await page.getByTestId('workspace-run').click();
    await expect(page.getByTestId('challenge-cancel')).toBeVisible();
    await page.getByTestId('challenge-cancel').click();
    await expect(page.getByTestId('challenge-notice')).toContainText(
      'exploration copy was disposed',
    );
    await expect
      .poll(async () => (await readEditorText(page)).includes('WITH RECURSIVE'))
      .toBe(true);
    // The disposed copy is replaced on the next Run.
    await setSql(page, 'SELECT 1 AS value');
    const recovered = await runExploration(page, {
      columns: ['value'],
      firstRow: ['1'],
    });
    expect(recovered.kind).toBe('reply');
    await expect(gridRows(page)).toHaveCount(2); // header + the single value
    await expect(gridDataCells(page, 1).first()).toContainText('1');
    expect(audit.unexpected).toEqual([]);
  });

  test('the real 10-second exploration deadline terminates the worker and a new attempt recovers', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);
    await setSql(page, HEAVY);
    const started = Date.now();
    const deadline = await runExploration(page, {
      error: /10 second challenge limit|deadline/i,
    });
    const elapsed = Date.now() - started;
    expect(
      deadline.kind,
      'the deadline must retire the correlated exec request without a reply',
    ).toBe('retired-exec');
    expect(deadline.requestSeq).toBeDefined();
    await expectRunError(page, /10 second challenge limit|deadline/i);
    // A synthetic, immediate deadline cannot pass: the real recursive query must run for the declared
    // ten-second fixture budget before the runtime refuses it.
    expect(elapsed, 'the deadline must elapse in real time').toBeGreaterThanOrEqual(9_000);
    expect(elapsed, 'the deadline must not hang far beyond the declared budget').toBeLessThan(25_000);
    await expect(page.getByTestId('challenge-notice')).toContainText(
      'exploration copy was disposed',
    );
    const activity = await workerActivity(page);
    expect(activity.terminated, 'the deadline must terminate the real worker').toBeGreaterThan(0);
    attachJson(testInfo, 'deadline', {
      declaredFixtureTimeMs: 10_000,
      elapsedMs: elapsed,
      // Real execution evidence: the observer ordinal of the exec request that was retired.
      realExecution: {
        workerIndex: deadline.workerIndex,
        requestSeq: deadline.requestSeq,
        generation: deadline.generation,
      },
      terminatedWorkers: activity.terminated,
      error: await runErrorText(page),
    });
    await screenshot(
      testInfo,
      page,
      '14-exploration-deadline-terminated',
      'An unbounded recursive query reaches the 10-second fixture deadline, the worker is terminated and the UI reports the limit.',
      `The correlated exec request (worker ${String(deadline.workerIndex)}, observer request ${String(deadline.requestSeq)}) was retired after ${String(elapsed)} ms with no reply; the error names the 10-second limit; the disposed notice is visible.`,
    );
    // Recovery: a fresh worker and a harmless query.
    await setSql(page, 'SELECT 1 AS value');
    const recovered = await runExploration(page, {
      columns: ['value'],
      firstRow: ['1'],
    });
    expect(recovered.kind).toBe('reply');
    await expect(gridDataCells(page, 1).first()).toContainText('1');
    expect(audit.unexpected).toEqual([]);
  });

  test('the bundled engine instantiates its declared 128 MiB WASM memory (instrumented observation), refuses growth beyond it and recovers', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);

    // Observation only: intercept the exact challenge worker script this build references (no worker
    // exists yet), prefix a transparent WebAssembly.Memory/instantiate observer, and execute the real
    // bundled worker and SQLite bytes unchanged.
    const workerScriptUrl = await findChallengeWorkerScriptUrl(page);
    const instrumentation = await installChallengeWorkerMemoryObserver(
      context,
      workerScriptUrl,
    );

    // Prove the engine really grows toward its ceiling: an 80 MiB random blob is materialized in the
    // WASM heap (unlike a logical zeroblob) and the worker's own reply reports that linear memory.
    await setSql(page, `SELECT length(randomblob(80 * ${String(MIB)})) AS payload;`);
    const grown = await runExploration(page, {
      columns: ['payload'],
      firstRow: ['83886080'],
    });
    const nearCeiling = await workerActivity(page);
    const observedMax = Math.max(...nearCeiling.memoryBytes);
    expect(observedMax, 'the real engine must grow beyond a 64 MiB memory').toBeGreaterThan(64 * MIB);
    expect(grown.memoryBytes, 'the correlated 80 MiB reply reports its own heap').toBeGreaterThan(
      64 * MIB,
    );
    expect(observedMax, 'no worker reply may exceed the declared 128 MiB maximum').toBeLessThanOrEqual(
      ENGINE_CEILING,
    );
    const successfulMax = observedMax;

    const memories = (await workerObservations(page)).filter(
      (observation) => observation['observer'] === 'memory',
    );
    const instantiations = (await workerObservations(page)).filter(
      (observation) => observation['observer'] === 'instantiate',
    );
    const installErrors = (await workerObservations(page)).filter(
      (observation) => observation['observer'] === 'install-error',
    );
    expect(
      installErrors,
      'the observer must install in the real challenge worker without changing execution',
    ).toEqual([]);
    expect(instrumentation.requests, 'the exact bundled worker script was fetched').toBeGreaterThan(0);
    expect(instrumentation.modified, 'only the actual challenge worker script was instrumented').toBe(1);
    expect(instrumentation.originalSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(memories.length, 'the engine must construct its WebAssembly memory').toBeGreaterThan(0);
    expect(
      instantiations.length,
      'a successful native instantiation must be observed after it fulfils',
    ).toBeGreaterThan(0);
    expect(
      instantiations.every(
        (observation) => observation['instantiated'] === true,
      ),
      'linkage may only be reported after a fulfilled native instantiation',
    ).toBe(true);
    for (const memory of memories) {
      expect(memory['native'], 'the constructor proxy must return a native WebAssembly.Memory').toBe(
        true,
      );
      expect(memory['initialPages']).toBe(128);
      // Exact equality: this fails a 96 MiB (1536-page) or 256 MiB (4096-page) cap.
      expect(memory['maximumPages']).toBe(ENGINE_MAXIMUM_PAGES);
      expect(memory['pageBytes']).toBe(ENGINE_PAGE_BYTES);
      expect(memory['maximumBytes']).toBe(ENGINE_CEILING);
      const index = memory['index'];
      const linkedByDeclaredImport = instantiations.some((observation) => {
        if (observation['instantiated'] !== true) return false;
        // When the module exports memory, that export must be the same imported object.
        if (observation['exportedMemoryIsLinked'] === false) return false;
        const declaredMemoryImports = Array.isArray(
          observation['declaredMemoryImports'],
        )
          ? (observation[
              'declaredMemoryImports'
            ] as readonly Record<string, unknown>[])
          : [];
        const linkedMemoryImports = Array.isArray(
          observation['linkedMemoryImports'],
        )
          ? (observation[
              'linkedMemoryImports'
            ] as readonly Record<string, unknown>[])
          : [];
        return (
          declaredMemoryImports.some(
            (entry) =>
              entry['module'] === 'env' &&
              entry['name'] === 'memory' &&
              entry['kind'] === 'memory',
          ) &&
          linkedMemoryImports.some(
            (entry) =>
              entry['module'] === 'env' &&
              entry['name'] === 'memory' &&
              entry['kind'] === 'memory' &&
              entry['index'] === index &&
              entry['native'] === true &&
              entry['bytes'] === memory['initialBytes'] &&
              entry['maximumBytes'] === ENGINE_CEILING,
          )
        );
      });
      expect(
        linkedByDeclaredImport,
        `the fulfilled native instantiation must declare env.memory and actually import the observed 128 MiB memory object; observations: ${JSON.stringify(
          instantiations,
        )}`,
      ).toBe(true);
    }

    // The same worker now needs a second, larger allocation (hex doubles its 60 MiB source). The
    // WebAssembly maximum is what fails: growth cannot cross 128 MiB, and the worker is terminated.
    await setSql(page, `SELECT hex(zeroblob(60 * ${String(MIB)})) AS payload;`);
    const refused = await runExploration(page, {
      error: /128 MiB challenge memory limit|memory/i,
    });
    expect(refused.kind, 'the engine must return its own memory error reply').toBe('reply');
    expect(refused.errorText).toMatch(/128 MiB challenge memory limit|memory/i);
    await expectRunError(page, /128 MiB challenge memory limit|memory/i);
    const failed = await workerActivity(page);
    const failureMax = Math.max(...failed.memoryBytes);
    expect(failed.terminated, 'the memory limit must terminate the real worker').toBeGreaterThan(0);
    expect(failureMax, 'a failed reply still reports at most the 128 MiB maximum').toBeLessThanOrEqual(
      ENGINE_CEILING,
    );
    expect(Math.max(successfulMax, failureMax)).toBeLessThanOrEqual(ENGINE_CEILING);
    attachJson(testInfo, 'memory-ceiling', {
      evidenceKind:
        'instrumented observation of the actual bundled worker script; normal browser execution and every other test are unmodified',
      workerScript: {
        url: instrumentation.url,
        originalSha256: instrumentation.originalSha256,
        originalBytes: instrumentation.originalBytes,
        instrumentedBytes: instrumentation.instrumentedBytes,
        requests: instrumentation.requests,
        modified: instrumentation.modified,
      },
      configuredMaximumBytes: ENGINE_CEILING,
      observedMaximumPages: memories.map((memory) => memory['maximumPages']),
      observedPageBytes: memories.map((memory) => memory['pageBytes']),
      observedInitialPages: memories.map((memory) => memory['initialPages']),
      instantiationImportsObservedMemory: instantiations.map((observation) => ({
        api: observation['api'],
        instantiated: observation['instantiated'],
        declaredMemoryImports: observation['declaredMemoryImports'],
        linkedMemoryImports: observation['linkedMemoryImports'],
        linkedMemoryIndex: observation['linkedMemoryIndex'],
        linkedMemoryBytes: observation['linkedMemoryBytes'],
        envHasMemory: observation['envHasMemory'],
        hasExportedMemory: observation['hasExportedMemory'],
        exportedMemoryIsLinked: observation['exportedMemoryIsLinked'],
      })),
      nearCeilingSuccessBytes: successfulMax,
      correlatedSuccessReplyBytes: grown.memoryBytes,
      failureReplyBytes: failureMax,
      allReplyBytes: failed.memoryBytes,
      terminatedWorkers: failed.terminated,
      error: await runErrorText(page),
    });
    await screenshot(
      testInfo,
      page,
      '15-memory-ceiling',
      'The bundled engine is observed constructing and importing a 2048-page × 65536-byte WebAssembly memory (128 MiB), grows to a real 80 MiB allocation, then fails only when growth would cross that maximum; the worker is terminated.',
      `Instrumented observation of the actual worker script (SHA-256 ${String(instrumentation.originalSha256).slice(0, 12)}…): constructor maximum ${String(ENGINE_MAXIMUM_PAGES)} pages × ${String(ENGINE_PAGE_BYTES)} bytes = ${String(ENGINE_CEILING)} bytes, imported by the SQLite instantiation; the successful 80 MiB allocation reported ${String(successfulMax)} bytes of linear memory and the failing reply reported ${String(failureMax)} bytes; the error names the 128 MiB challenge memory limit.`,
    );
    await setSql(page, 'SELECT 1 AS value');
    const recovered = await runExploration(page, {
      columns: ['value'],
      firstRow: ['1'],
    });
    expect(recovered.kind).toBe('reply');
    await expect(gridDataCells(page, 1).first()).toContainText('1');
    expect(audit.unexpected).toEqual([]);
  });

  test('SQL bytes, statement count, column/row/byte result limits fail explicitly', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);

    // Replace a nonempty draft with the lane's largest authored input. setSql proves the retained
    // draft is the FULL raw 120 KB SQL by SHA-256, so a stale small draft, an append, a prefix or a
    // whitespace-normalized variant cannot pass. The double space inside the literal is meaningful.
    expect(SMALL_SQL.length).toBeLessThan(64 * 1024);
    expect(LARGE_SQL.length).toBeGreaterThan(64 * 1024);
    await setSql(page, SMALL_SQL);
    await setSql(page, LARGE_SQL);
    attachJson(testInfo, 'sql-bytes-replacement', {
      evidenceKind:
        'real keyboard.insertText into the existing CodeMirror editor; the retained draft is compared byte-for-byte by SHA-256',
      smallSql: { bytes: Buffer.byteLength(SMALL_SQL, 'utf8'), sha256: sqlSha256(SMALL_SQL) },
      largeSql: { bytes: Buffer.byteLength(LARGE_SQL, 'utf8'), sha256: sqlSha256(LARGE_SQL) },
    });

    // Local refusal: no worker exec request exists for the 120 KB SQL statement.
    const local = await runExploration(page, {
      error: /64 KiB challenge limit|sql_bytes/i,
    });
    expect(local.kind).toBe('local-error');
    await expectRunError(page, /64 KiB challenge limit|sql_bytes/i);

    await setSql(page, 'SELECT 1; SELECT 2;');
    await runExploration(page, { error: /exactly one SQL statement|sql_multiple/i });
    await expectRunError(page, /exactly one SQL statement|sql_multiple/i);

    await setSql(
      page,
      `SELECT ${Array.from({ length: 41 }, (_, index) => `1 AS c${String(index)}`).join(', ')};`,
    );
    await runExploration(page, { error: /40 columns|result_columns/i });
    await expectRunError(page, /40 columns|result_columns/i);

    await setSql(
      page,
      'WITH RECURSIVE c(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM c WHERE x < 1001) SELECT x FROM c;',
    );
    await runExploration(page, { error: /1,000-row|1000-row|result_rows/i });
    await expectRunError(page, /1,000-row|1000-row|result_rows/i);

    await setSql(page, 'SELECT hex(randomblob(600000)) AS payload;');
    await runExploration(page, { error: /1 MiB displayed-result|result_bytes/i });
    await expectRunError(page, /1 MiB displayed-result|result_bytes/i);
    expect(audit.unexpected).toEqual([]);
  });

  test('cancelling a grading run keeps the modified exploration database and a later pass completes', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);

    // Establish a distinguishable, learner-modified exploration copy: the pristine fixture has five
    // customers, this one has four. Both values come from the correlated exec replies themselves.
    await setSql(page, 'DELETE FROM customers WHERE id = 2 RETURNING id;');
    const deleted = await runExploration(page, { columns: ['id'], firstRow: ['2'] });
    expect(deleted.rowCount).toBe(1);
    await setSql(page, 'SELECT COUNT(*) AS remaining FROM customers;');
    const beforeGradingEvidence = await runExploration(page, {
      columns: ['remaining'],
      firstRow: ['4'],
    });
    expect(beforeGradingEvidence.rows[0]?.[0]).toBe('4');
    await expect(gridDataCells(page, 1).first()).toContainText('4');
    const beforeGrading = await gridDataCells(page, 1).first().textContent();
    expect(beforeGrading?.trim()).toBe('4');

    await setSql(page, HEAVY);
    await page.getByTestId('challenge-submit').click();
    await expect(page.getByTestId('challenge-cancel')).toBeVisible();
    await page.getByTestId('challenge-cancel').click();
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(page.getByTestId('challenge-feedback')).toContainText(/cancelled/i);
    await expect
      .poll(async () => (await readEditorText(page)).includes('WITH RECURSIVE'))
      .toBe(true);
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);

    // The modified exploration database survived grading cancellation: still four customers, not the
    // pristine five. The correlated reply (not a stale grid) must report 4.
    await setSql(page, 'SELECT COUNT(*) AS remaining FROM customers;');
    const afterGradingEvidence = await runExploration(page, {
      columns: ['remaining'],
      firstRow: ['4'],
    });
    expect(afterGradingEvidence.rows[0]?.[0]).toBe('4');
    await expect(gridDataCells(page, 1).first()).toContainText('4');
    const afterGrading = (await gridDataCells(page, 1).first().textContent())?.trim();
    expect(afterGrading).toBe('4');
    await screenshot(
      testInfo,
      page,
      '16-grading-cancelled-edit-and-exploration-preserved',
      'Cancelling grading terminates the attempt workers, reports incomplete/cancelled, and leaves both the learner SQL and the modified exploration database untouched.',
      `Feedback says Attempt incomplete · cancelled; the editor still holds the recursive statement; the correlated exploration reply still reports ${String(afterGrading)} of the five pristine customers.`,
    );
    await setSql(page, DEDUP_SQL.lowestIdExists);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    expect(audit.unexpected).toEqual([]);
  });

  test('a controlled wrong-generation reply cannot settle the exact pending real exec, and authority invalidation retires a newly proven live exec', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);

    // Hold a genuine request pending: the recursive query has been sent to the exact live worker and
    // no reply can arrive before the 10-second deadline. Initialization can never satisfy this.
    const beforePending = await workerRecords(page);
    await setSql(page, HEAVY);
    await page.getByTestId('workspace-run').click();
    const pending = await waitForNewLiveExec(page, beforePending);
    const pendingKeys = new Set(execRequestKeys(beforePending));
    expect(pendingKeys.has(`${String(pending.workerIndex)}:${String(pending.request.seq)}`)).toBe(
      false,
    );
    expect(pending.request.op).toBe('exec');
    expect(Number.isSafeInteger(pending.generation)).toBe(true);
    expect(pending.generation).toBeGreaterThan(0);
    // One generation per worker: every request this worker received carries the same generation.
    expect(
      pending.worker.requests.every(
        (request) => request.generation === pending.generation,
      ),
    ).toBe(true);

    // Controlled-message evidence (never execution evidence): an otherwise valid result whose only
    // defect is a generation this session never issued, delivered through this worker's own handler.
    const injectedGeneration = -999_999_999;
    expect(injectedGeneration).not.toBe(pending.generation);
    await deliverControlledReply(page, pending.workerIndex, {
      generation: injectedGeneration,
      ok: true,
      result: {
        columns: ['value'],
        columnStorage: ['string'],
        rows: [[SENTINEL]],
        changes: 0,
        memoryBytes: 1,
      },
    });
    // The same real exec remains outstanding: no matching reply, no sentinel render, still running.
    const afterInjection = await execRequestState(page, {
      workerIndex: pending.workerIndex,
      seq: pending.request.seq,
    });
    expect(afterInjection.found).toBe(true);
    expect(afterInjection.request?.retired).toBe(false);
    expect(afterInjection.reply).toBeUndefined();
    expect(await page.getByRole('grid').count(), 'the controlled reply must not render').toBe(0);
    expect(await runErrorText(page)).not.toContain(SENTINEL);
    await expect(
      page.getByTestId('challenge-cancel'),
      'the real exec must still be running after the ignored controlled reply',
    ).toBeVisible();

    // The real operation is still the one that settles: cancel retires its exact request.
    await page.getByTestId('challenge-cancel').click();
    await expect(page.getByTestId('challenge-notice')).toContainText(
      'exploration copy was disposed',
    );
    await expect(page.getByRole('grid')).toHaveCount(0);
    const afterCancel = await execRequestState(page, {
      workerIndex: pending.workerIndex,
      seq: pending.request.seq,
    });
    expect(afterCancel.found).toBe(true);
    expect(afterCancel.request?.retired).toBe(true);
    expect(afterCancel.reply, 'the controlled reply was never a worker reply').toBeUndefined();
    expect(afterCancel.workerTerminated).toBe(true);
    await setSql(page, 'SELECT 1 AS value');
    const recovered = await runExploration(page, {
      columns: ['value'],
      firstRow: ['1'],
    });
    expect(recovered.kind).toBe('reply');
    await expect(gridDataCells(page, 1).first()).toContainText('1');
    expect(await page.getByRole('grid').innerText()).not.toContain(SENTINEL);

    // Authority invalidation while a NEWLY proven live exec is pending advances the generation and
    // terminates that exact worker, so no old-authority reply can reach the next surface.
    const beforeInvalidation = await workerRecords(page);
    await setSql(page, HEAVY);
    await page.getByTestId('workspace-run').click();
    const live = await waitForNewLiveExec(page, beforeInvalidation);
    expect(
      execRequestKeys(beforeInvalidation).includes(
        `${String(live.workerIndex)}:${String(live.request.seq)}`,
      ),
    ).toBe(false);
    const liveState = await execRequestState(page, {
      workerIndex: live.workerIndex,
      seq: live.request.seq,
    });
    expect(liveState.request?.retired).toBe(false);
    expect(liveState.reply).toBeUndefined();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('datatug:github-authority-changed')),
    );
    await expect(page.getByTestId('challenge-notice')).toContainText(
      'GitHub connection changed',
    );
    // The public revision is timing=optional, so the fresh post-invalidation attempt is unstarted:
    // its editor is correctly unmounted until Continue untimed. No old SQL/results may remain.
    await expect(page.getByTestId('challenge-masked')).toContainText(
      'Start a timed attempt or continue untimed',
    );
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    const invalidated = await execRequestState(page, {
      workerIndex: live.workerIndex,
      seq: live.request.seq,
    });
    expect(invalidated.found).toBe(true);
    expect(invalidated.request?.retired).toBe(true);
    expect(invalidated.reply).toBeUndefined();
    expect(invalidated.workerTerminated).toBe(true);
    const cleared = await workerActivity(page);
    expect(cleared.terminated, 'authority invalidation must terminate the running worker').toBeGreaterThan(0);
    await continueUntimed(page);
    await expect(editorOf(page)).toHaveText('');
    attachJson(testInfo, 'stale-generation', {
      controlledMessage: {
        evidenceKind: 'controlled message delivered to the actual handler; never SQL execution',
        workerIndex: pending.workerIndex,
        realGeneration: pending.generation,
        injectedGeneration,
        sentinel: SENTINEL,
        rendered: false,
      },
      realExecution: {
        evidenceKind: 'observed worker protocol requests; not aggregate send/reply counts',
        firstPendingExec: {
          workerIndex: pending.workerIndex,
          requestSeq: pending.request.seq,
          generation: pending.generation,
          retiredAfterCancel: afterCancel.request?.retired,
          workerTerminatedAfterCancel: afterCancel.workerTerminated,
        },
        newlyProvenPendingExec: {
          workerIndex: live.workerIndex,
          requestSeq: live.request.seq,
          generation: live.generation,
          retiredAfterInvalidation: invalidated.request?.retired,
          workerTerminatedAfterInvalidation: invalidated.workerTerminated,
        },
        terminatedAfterInvalidation: cleared.terminated,
      },
    });
    await screenshot(
      testInfo,
      page,
      '17-stale-generation-pending',
      'A controlled wrong-generation reply cannot settle a pending real request; authority invalidation then terminates the running worker and clears the surface.',
      `The exact live exec (worker ${String(pending.workerIndex)} request ${String(pending.request.seq)}, generation ${String(pending.generation)}) stayed unresolved with no sentinel rendered; a newly proven live exec (worker ${String(live.workerIndex)} request ${String(live.request.seq)}) was then retired by the real credential event, ${String(cleared.terminated)} worker(s) were terminated, and the fresh optional-timing attempt required Continue and showed an empty editor. Controlled-message evidence is kept distinct from real execution.`,
    );
    expect(audit.unexpected).toEqual([]);
  });
});

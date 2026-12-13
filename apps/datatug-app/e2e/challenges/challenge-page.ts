import { expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Shared browser driving for the Challenge Execution Task 4 lane. Every helper works on the real page:
 * the existing CodeMirror editor, the existing Run button/results grid and the guided panel's own controls.
 */

export const editorOf = (page: Page): Locator =>
  page.locator('[data-testid="query-body-text"]:visible').locator('.cm-content');

/** The exact owned preview origin. The audit refuses every other loopback port/path. */
export const APP_ORIGIN = `http://127.0.0.1:${process.env['DATATUG_CHALLENGE_E2E_PORT'] ?? '19377'}`;

/** The CodeMirror document as authored (line divs joined with newlines). */
export async function readEditorText(page: Page): Promise<string> {
  return (await editorOf(page).locator('.cm-line').allTextContents()).join('\n');
}

export const normalizeSql = (sql: string): string =>
  sql.replace(/\s+/gu, ' ').trim();

export const gridRows = (page: Page): Locator =>
  page.getByRole('grid').locator('[role="row"]:not(.ag-header-row-filter)');

export const gridDataCells = (page: Page, rowIndex: number): Locator =>
  gridRows(page).nth(rowIndex).locator('[role="gridcell"][col-id^="result_"]');

export const runError = (page: Page): Locator =>
  page.getByTestId('author-run-error');

export async function runErrorText(page: Page): Promise<string> {
  // allTextContents() never waits for a detached element: the coordinator clears the run error at
  // the start of the next Run, so count()-then-textContent() could wait on a disappearing locator.
  const texts = await runError(page).allTextContents();
  return (texts[0] ?? '').trim();
}

/** Installs the exact-origin preview + pinned-GitHub read policy for one context. */
export interface TransportAudit {
  readonly origin: string;
  readonly requests: string[];
  /**
   * Every request outside the owned app origin, the pinned demo-project asset endpoints and the
   * separately recorded Firebase auth bootstrap. The bootstrap is an attempt, not an allowed request.
   */
  readonly unexpected: string[];
  /** Production telemetry attempts (Sentry): always aborted locally, never sent; recorded separately. */
  readonly blockedTelemetry: { readonly url: string; readonly bytes: number }[];
  /**
   * The Firebase Auth SDK's static gapi bootstrap (`https://apis.google.com/js/api.js?onload=…`).
   * The production bundle may attempt it during auth initialization; every matching request is
   * aborted locally and recorded here. It is never allowed, never completed and never a
   * provider/Save call, so it is not evidence of a hosted-auth exchange.
   */
  readonly blockedAuthBootstrap: BlockedAuthBootstrap[];
}

export interface BlockedAuthBootstrap {
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  readonly callback: string;
  /** The local abort that refused the request; no remote response was read. */
  readonly disposition: 'aborted-blockedbyclient';
}

const TELEMETRY = /(^|\.)sentry\.io$/;
/**
 * The exact static auth bootstrap the production Firebase Auth SDK builds (`loadJS` in the built
 * `@firebase/auth` chunk): `gapiScript` is `https://apis.google.com/js/api.js` and the SDK appends
 * `?onload=__iframefcb<Math.floor(Math.random() * 1e6)>`, i.e. 1–6 decimal digits. Only that exact
 * origin, path, GET, script request with exactly one well-formed `onload` parameter is recognised;
 * every other apis.google.com request stays unexpected.
 */
const AUTH_BOOTSTRAP_ORIGIN = 'https://apis.google.com';
const AUTH_BOOTSTRAP_PATH = '/js/api.js';
const AUTH_BOOTSTRAP_CALLBACK = /^__iframefcb[0-9]{1,6}$/u;
/** A static asset of the built preview; a backend call never ends in one of these. */
const STATIC_ASSET =
  /\.(?:js|mjs|css|wasm|json|svg|png|webp|ico|gif|woff2?|ttf|html|map)$/iu;
/** Backend/provider/save look-alikes are refused even on the owned loopback origin. */
const BACKEND_PATH = /(?:^|\/)(?:v0|v1|api|backend|connector|save|grading|queries\/save)(?:\/|$)/iu;

function isExpectedAppRequest(request: {
  readonly method: () => string;
  readonly resourceType: () => string;
}, url: URL): 'allow' | 'backend' | 'mutation' {
  if (request.method() !== 'GET' && request.method() !== 'HEAD') return 'mutation';
  if (BACKEND_PATH.test(url.pathname)) return 'backend';
  // A cold SPA route is the document; it may not carry a backend-looking path.
  if (request.resourceType() === 'document') {
    return STATIC_ASSET.test(url.pathname) ? 'backend' : 'allow';
  }
  // Scripts, styles, fonts, images, the worker script and the WASM binary are the app's own bytes.
  return STATIC_ASSET.test(url.pathname) ? 'allow' : 'backend';
}

function isPinnedGithubAsset(url: URL): boolean {
  if (url.hostname === 'api.github.com')
    return /^\/repos\/datatug\/datatug-demo-project(?:\/|$)/u.test(url.pathname);
  if (url.hostname === 'raw.githubusercontent.com')
    return /^\/datatug\/datatug-demo-project(?:\/|$)/u.test(url.pathname);
  if (url.hostname === 'cdn.jsdelivr.net')
    return /^\/gh\/datatug\/datatug-demo-project(?:@|\/|$)/u.test(url.pathname);
  return false;
}

/**
 * Returns the observed callback only for the exact Firebase auth bootstrap; `undefined` for every
 * other apis.google.com request, including a duplicate/extra/malformed query or a non-script load.
 */
function authBootstrapCallback(
  request: {
    readonly method: () => string;
    readonly resourceType: () => string;
  },
  url: URL,
): string | undefined {
  if (url.origin !== AUTH_BOOTSTRAP_ORIGIN) return undefined;
  if (request.method() !== 'GET') return undefined;
  if (request.resourceType() !== 'script') return undefined;
  if (url.pathname !== AUTH_BOOTSTRAP_PATH) return undefined;
  if (url.username !== '' || url.password !== '' || url.hash !== '') return undefined;
  const parameters = [...url.searchParams.entries()];
  if (parameters.length !== 1) return undefined;
  const [name, callback] = parameters[0];
  if (name !== 'onload') return undefined;
  return AUTH_BOOTSTRAP_CALLBACK.test(callback) ? callback : undefined;
}

export async function installTransportAudit(
  context: BrowserContext,
): Promise<TransportAudit> {
  const requests: string[] = [];
  const unexpected: string[] = [];
  const blockedTelemetry: { url: string; bytes: number }[] = [];
  const blockedAuthBootstrap: BlockedAuthBootstrap[] = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      await route.fallback();
      return;
    }
    requests.push(`${request.method()} ${url.href}`);
    if (url.origin === APP_ORIGIN) {
      const verdict = isExpectedAppRequest(request, url);
      if (verdict === 'allow') {
        await route.fallback();
        return;
      }
      unexpected.push(
        `${verdict === 'mutation' ? 'MUTATION' : 'BACKEND'} ${request.method()} ${url.href}`,
      );
      await route.abort('blockedbyclient');
      return;
    }
    if (url.origin === AUTH_BOOTSTRAP_ORIGIN) {
      const callback = authBootstrapCallback(request, url);
      if (callback !== undefined) {
        // Attempted-but-blocked, never allowed or completed: record the exact attempt, then abort.
        blockedAuthBootstrap.push({
          url: url.href,
          method: request.method(),
          resourceType: request.resourceType(),
          callback,
          disposition: 'aborted-blockedbyclient',
        });
        await route.abort('blockedbyclient');
        return;
      }
      // A path/method/resourceType/query shape the SDK never builds is an unknown provider request.
      unexpected.push(`AUTH ${request.method()} ${url.href}`);
      await route.abort('blockedbyclient');
      return;
    }
    if (/^(api\.github\.com|raw\.githubusercontent\.com|cdn\.jsdelivr\.net)$/u.test(url.hostname)) {
      if (request.method() !== 'GET' && request.method() !== 'HEAD' && request.method() !== 'OPTIONS') {
        unexpected.push(`MUTATION ${request.method()} ${url.href}`);
        await route.abort('blockedbyclient');
        return;
      }
      if (isPinnedGithubAsset(url)) {
        await route.fallback();
        return;
      }
      unexpected.push(`PROVIDER ${request.method()} ${url.href}`);
      await route.abort('blockedbyclient');
      return;
    }
    if (TELEMETRY.test(url.hostname)) {
      blockedTelemetry.push({
        url: url.origin + url.pathname,
        bytes: request.postDataBuffer()?.byteLength ?? 0,
      });
      await route.abort('blockedbyclient');
      return;
    }
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
    unexpected.push(
      `${mutating ? 'MUTATION' : 'HOST'} ${request.method()} ${url.href}`,
    );
    await route.abort('blockedbyclient');
  });
  return {
    origin: APP_ORIGIN,
    requests,
    unexpected,
    blockedTelemetry,
    blockedAuthBootstrap,
  };
}

/** Counts real challenge workers and whether the main thread terminated them (a controlled observation). */
export async function installWorkerProbe(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const scope = window as unknown as {
      Worker: typeof Worker;
      __challengeWorkers?: {
        url: string;
        terminated: boolean;
        replies: number;
        sends: number;
        memoryBytes: number[];
        requests: WorkerRequestRecord[];
        replyRecords: WorkerReplyRecord[];
        observations: Record<string, unknown>[];
      }[];
      __challengeWorkerObjects?: Worker[];
    };
    if (scope.__challengeWorkers !== undefined) return;
    scope.__challengeWorkers = [];
    scope.__challengeWorkerObjects = [];
    const display = (value: unknown): string => {
      if (value === null || value === undefined) return '';
      if (typeof value === 'bigint') return value.toString();
      if (typeof value === 'string')
        return value.length <= 96 ? value : `${value.slice(0, 96)}…`;
      return String(value);
    };
    // The reply's own native cell type, observed before the display conversion: only a cell the worker
    // really returned as a number/bigint may have the grid's thousands separators normalized away.
    const nativeCellType = (value: unknown): string =>
      value === null ? 'null' : typeof value;
    const Original = scope.Worker;
    scope.Worker = class TrackedWorker extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const record = {
          url: String(url),
          terminated: false,
          replies: 0,
          sends: 0,
          memoryBytes: [] as number[],
          requests: [] as WorkerRequestRecord[],
          replyRecords: [] as WorkerReplyRecord[],
          observations: [] as Record<string, unknown>[],
        };
        scope.__challengeWorkers?.push(record);
        scope.__challengeWorkerObjects?.push(this);
        this.addEventListener('message', (event: MessageEvent) => {
          const data = event.data as Record<string, unknown> | null;
          // The memory-cap observer emits out-of-protocol messages with no generation/ok; the runtime
          // ignores them, and they are never counted as a worker reply.
          if (data !== null && data['__challengeObserver'] === true) {
            record.observations.push(data);
            return;
          }
          if (data === null || typeof data !== 'object') return;
          record.replies += 1;
          const memory = data['memoryBytes'];
          if (typeof memory === 'number') record.memoryBytes.push(memory);
          const result = data['result'] as
            | { columns?: unknown; rows?: unknown; changes?: unknown }
            | undefined;
          const error = data['error'] as
            | { code?: unknown; message?: unknown }
            | undefined;
          const generation =
            typeof data['generation'] === 'number'
              ? data['generation']
              : Number.NaN;
          const reply: WorkerReplyRecord = {
            seq: record.replyRecords.length + 1,
            generation,
            ok: data['ok'] === true,
            columns: Array.isArray(result?.columns)
              ? result.columns.slice(0, 40).map((column) => String(column))
              : [],
            rows: Array.isArray(result?.rows)
              ? result.rows.slice(0, 3).map((row) =>
                  Array.isArray(row) ? row.slice(0, 40).map(display) : [],
                )
              : [],
            rowCellTypes: Array.isArray(result?.rows)
              ? result.rows.slice(0, 3).map((row) =>
                  Array.isArray(row)
                    ? row.slice(0, 40).map(nativeCellType)
                    : [],
                )
              : [],
            rowCount: Array.isArray(result?.rows) ? result.rows.length : 0,
            ...(typeof result?.changes === 'number'
              ? { changes: result.changes }
              : {}),
            ...(typeof memory === 'number' ? { memoryBytes: memory } : {}),
            ...(typeof error?.code === 'string'
              ? { errorCode: error.code }
              : {}),
            ...(typeof error?.message === 'string'
              ? { errorMessage: error.message }
              : {}),
          };
          // One pending request per worker: the reply belongs to the oldest outstanding request with
          // this generation. The observer ordinal + worker id + op + generation is the correlation.
          const pending = record.requests.find(
            (request) =>
              !request.replied &&
              !request.retired &&
              request.generation === generation,
          );
          if (pending !== undefined) pending.replied = true;
          record.replyRecords.push(
            pending === undefined ? reply : { ...reply, requestSeq: pending.seq },
          );
        });
      }
      override postMessage(
        message: unknown,
        transferOrOptions?: Transferable[] | StructuredSerializeOptions,
      ): void {
        const index = scope.__challengeWorkerObjects?.indexOf(this) ?? -1;
        const record = scope.__challengeWorkers?.[index];
        if (record !== undefined) {
          record.sends += 1;
          const request = message as
            | { generation?: unknown; op?: unknown }
            | null;
          if (
            request !== null &&
            typeof request === 'object' &&
            typeof request.op === 'string'
          ) {
            record.requests.push({
              seq: record.requests.length + 1,
              op: request.op,
              generation:
                typeof request.generation === 'number'
                  ? request.generation
                  : Number.NaN,
              retired: false,
              replied: false,
            });
          }
        }
        (
          super.postMessage as (
            payload: unknown,
            options?: Transferable[] | StructuredSerializeOptions,
          ) => void
        ).call(this, message, transferOrOptions);
      }
      override terminate(): void {
        const index = scope.__challengeWorkerObjects?.indexOf(this) ?? -1;
        if (index >= 0) {
          const record = scope.__challengeWorkers?.[index];
          if (record !== undefined) {
            record.terminated = true;
            // Termination retires every request that will never receive a reply.
            for (const request of record.requests) {
              if (!request.replied) request.retired = true;
            }
          }
        }
        super.terminate();
      }
    } as typeof Worker;
  });
}

export interface WorkerRequestRecord {
  readonly seq: number;
  readonly op: string;
  readonly generation: number;
  /** Set when the worker was terminated before this request could be answered. */
  retired: boolean;
  replied: boolean;
}

export interface WorkerReplyRecord {
  /** Observer-assigned ordinal within this worker. */
  readonly seq: number;
  /** The observer ordinal of the request this reply answers, when one was outstanding. */
  readonly requestSeq?: number;
  readonly generation: number;
  readonly ok: boolean;
  readonly columns: readonly string[];
  /** At most the first three rows, each cell a bounded display string. */
  readonly rows: readonly (readonly string[])[];
  /** At most the first three rows' native reply cell types (`typeof`, a NULL kept as `null`). */
  readonly rowCellTypes: readonly (readonly string[])[];
  readonly rowCount: number;
  readonly changes?: number;
  readonly memoryBytes?: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface WorkerRecord {
  readonly url: string;
  readonly terminated: boolean;
  /** Protocol messages sent to the worker (a controlled count, never completion evidence). */
  readonly sends: number;
  /** Protocol replies received from the worker (never completion evidence). */
  readonly replies: number;
  readonly memoryBytes: readonly number[];
  readonly requests: readonly WorkerRequestRecord[];
  readonly replyRecords: readonly WorkerReplyRecord[];
  /** Out-of-protocol worker observations: the memory-cap instrument and nothing else. */
  readonly observations: readonly Record<string, unknown>[];
}

export const workerRecords = (page: Page): Promise<WorkerRecord[]> =>
  page.evaluate(
    () =>
      (
        window as unknown as { __challengeWorkers?: WorkerRecord[] }
      ).__challengeWorkers ?? [],
  );

export interface WorkerActivity {
  readonly workers: number;
  readonly replies: number;
  readonly sends: number;
  readonly terminated: number;
  /** Every observed WASM linear-memory size, in bytes, from real worker replies. */
  readonly memoryBytes: readonly number[];
}

export const workerActivity = async (page: Page): Promise<WorkerActivity> => {
  const records = await workerRecords(page);
  return {
    workers: records.length,
    replies: records.reduce((sum, worker) => sum + worker.replies, 0),
    sends: records.reduce((sum, worker) => sum + worker.sends, 0),
    terminated: records.filter((worker) => worker.terminated).length,
    memoryBytes: records.flatMap((worker) => [...worker.memoryBytes]),
  };
};

/** One real exec request, identified by observer ordinal + worker id/op/generation. */
export interface WorkerExecRequest {
  readonly workerIndex: number;
  readonly worker: WorkerRecord;
  readonly request: WorkerRequestRecord;
  readonly generation: number;
}

const execKey = (workerIndex: number, seq: number): string =>
  `${String(workerIndex)}:${String(seq)}`;

export function collectExecRequests(
  records: readonly WorkerRecord[],
): WorkerExecRequest[] {
  const found: WorkerExecRequest[] = [];
  records.forEach((worker, workerIndex) => {
    for (const request of worker.requests) {
      if (request.op === 'exec')
        found.push({
          workerIndex,
          worker,
          request,
          generation: request.generation,
        });
    }
  });
  return found;
}

const matchingReply = (
  worker: WorkerRecord,
  request: WorkerRequestRecord,
): WorkerReplyRecord | undefined =>
  worker.replyRecords.find((reply) => reply.requestSeq === request.seq);

export const execRequestKeys = (
  records: readonly WorkerRecord[],
): readonly string[] =>
  collectExecRequests(records).map((entry) =>
    execKey(entry.workerIndex, entry.request.seq),
  );

export interface ExecRequestObservation {
  readonly baseline: readonly string[];
  readonly execRequests: readonly {
    readonly workerIndex: number;
    readonly seq: number;
    readonly op: string;
    readonly generation: number;
    readonly retired: boolean;
    readonly replied: boolean;
    readonly terminated: boolean;
  }[];
}

function execObservation(
  baseline: readonly string[],
  records: readonly WorkerRecord[],
): ExecRequestObservation {
  return {
    baseline,
    execRequests: collectExecRequests(records).map((entry) => ({
      workerIndex: entry.workerIndex,
      seq: entry.request.seq,
      op: entry.request.op,
      generation: entry.request.generation,
      retired: entry.request.retired,
      replied: matchingReply(entry.worker, entry.request) !== undefined,
      terminated: entry.worker.terminated,
    })),
  };
}

/**
 * Waits for the exact live worker's real `exec` request. This never uses aggregate send/reply
 * counts: initialization, a dead worker or a grading worker cannot satisfy it.
 */
export async function waitForNewLiveExec(
  page: Page,
  before: readonly WorkerRecord[],
): Promise<WorkerExecRequest> {
  const baseline = execRequestKeys(before);
  const baselineKeys = new Set(baseline);
  let observation: ExecRequestObservation = { baseline, execRequests: [] };
  try {
    await expect
      .poll(
        async () => {
          const records = await workerRecords(page);
          observation = execObservation(baseline, records);
          const live = collectExecRequests(records).filter(
            (entry) =>
              !baselineKeys.has(execKey(entry.workerIndex, entry.request.seq)) &&
              !entry.request.retired &&
              !entry.request.replied &&
              !entry.worker.terminated &&
              matchingReply(entry.worker, entry.request) === undefined,
          );
          return live.length > 0 ? 'live' : 'waiting';
        },
        {
          timeout: 20_000,
          message: 'the exact live worker must have a real pending exec request',
        },
      )
      .toBe('live');
  } catch (error) {
    throw new Error(
      `${(error as Error).message}\nlast observation: ${JSON.stringify(observation)}`,
      { cause: error },
    );
  }
  const records = await workerRecords(page);
  const live = collectExecRequests(records).filter(
    (entry) =>
      !baselineKeys.has(execKey(entry.workerIndex, entry.request.seq)) &&
      !entry.request.retired &&
      !entry.request.replied &&
      !entry.worker.terminated,
  );
  const newest = live.at(-1);
  if (newest === undefined)
    throw new Error('the live exec request disappeared before it could be used');
  return newest;
}

/** Looks up one exact exec request and whether it still has no matching reply. */
export async function execRequestState(
  page: Page,
  expected: { readonly workerIndex: number; readonly seq: number },
): Promise<{
  readonly found: boolean;
  readonly request?: WorkerRequestRecord;
  readonly workerTerminated?: boolean;
  readonly reply?: WorkerReplyRecord;
}> {
  const records = await workerRecords(page);
  const worker = records[expected.workerIndex];
  const request = worker?.requests.find((item) => item.seq === expected.seq);
  if (worker === undefined || request === undefined) return { found: false };
  const reply = matchingReply(worker, request);
  return {
    found: true,
    request,
    workerTerminated: worker.terminated,
    ...(reply === undefined ? {} : { reply }),
  };
}

/**
 * Delivers one controlled worker reply through the exact live worker's actual handler. This is
 * controlled-message evidence: it never comes from SQL execution and is labelled as such.
 */
export async function deliverControlledReply(
  page: Page,
  workerIndex: number,
  reply: {
    readonly generation: number;
    readonly ok: boolean;
    readonly result?: unknown;
    readonly error?: unknown;
    readonly memoryBytes?: number;
  },
): Promise<void> {
  await page.evaluate(
    ({ workerIndex, reply }) => {
      const scope = window as unknown as {
        __challengeWorkerObjects?: Worker[];
      };
      const worker = scope.__challengeWorkerObjects?.[workerIndex];
      if (worker === undefined)
        throw new Error(`no challenge worker at index ${String(workerIndex)}`);
      const handler = worker.onmessage;
      if (handler === null) throw new Error('challenge worker has no handler');
      handler.call(worker, {
        data: {
          generation: reply.generation,
          ok: reply.ok,
          ...(reply.result === undefined ? {} : { result: reply.result }),
          ...(reply.error === undefined ? {} : { error: reply.error }),
          ...(reply.memoryBytes === undefined
            ? {}
            : { memoryBytes: reply.memoryBytes }),
        },
      } as unknown as MessageEvent);
    },
    { workerIndex, reply },
  );
}

/** The exact live worker whose real heavy `exec` is still pending (no matching reply). */
export async function pendingLiveExec(
  page: Page,
  before: readonly WorkerRecord[],
): Promise<WorkerExecRequest> {
  return waitForNewLiveExec(page, before);
}

export interface ChallengeView {
  readonly panel: Locator;
  readonly editor: Locator;
}

/**
 * The one active challenge panel. Ionic caches previously routed query pages in the DOM and
 * hides them with `.ion-page-hidden` (`display:none`), so an unscoped test-id lookup can match a
 * previous challenge page's panel and its old draft, feedback or outcomes. Every challenge-owned
 * lookup goes through this locator, which resolves only the visible active panel. The walkthrough
 * shell and dialogue stay page-global: they persist across the chapter route.
 */
export const challengePanel = (page: Page): Locator =>
  page.locator('[data-testid="challenge-guided-panel"]:visible');

/** One challenge-owned control inside the one active visible panel. */
export const challengeControl = (page: Page, id: string): Locator =>
  challengePanel(page).getByTestId(id);

/** Waits for the real ready panel after a client-side re-entry (never navigates). */
export async function waitChallengeReady(page: Page): Promise<ChallengeView> {
  const panel = challengePanel(page);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const error = challengeControl(page, 'challenge-error');
  const readiness = challengeControl(page, 'challenge-readiness');
  await expect
    .poll(
      async () => ((await error.isVisible()) || (await readiness.isVisible()) ? 'settled' : 'loading'),
      { timeout: 45_000, message: 'challenge never settled' },
    )
    .toBe('settled');
  if (await error.isVisible()) {
    throw new Error(
      `challenge failed to open: ${((await error.textContent()) ?? '').trim()}`,
    );
  }
  await expect(readiness).toBeVisible();
  return { panel, editor: editorOf(page) };
}

/** Cold-opens the exact pinned URL and waits for the real ready panel (never a mocked manifest). */
export async function openChallenge(page: Page, href: string): Promise<ChallengeView> {
  await page.goto(href);
  return waitChallengeReady(page);
}

/** SHA-256 of the exact UTF-8 bytes; the lane's authored SQL uses LF line endings. */
export const sqlSha256 = (sql: string): string =>
  createHash('sha256').update(sql, 'utf8').digest('hex');

export async function setSql(page: Page, sql: string): Promise<void> {
  const editor = editorOf(page);
  await expect(editor).toBeVisible();
  await editor.click();
  await editor.press('ControlOrMeta+A');
  // A synthetic ClipboardEvent cannot carry text in Firefox: `new ClipboardEvent('paste', {
  // clipboardData })` exposes no types and an empty `getData('text/plain')`, so CodeMirror's paste
  // handler inserts nothing and the coordinator never retains a draft. Playwright's real keyboard
  // text input reaches CodeMirror as trusted beforeinput/input in Chromium, Firefox and WebKit and
  // delivers this lane's largest authored input (about 120 KB) in one call in all three. Whether it
  // actually replaced the selected document is proved below from the retained draft, not assumed.
  await page.keyboard.insertText(sql);
  // The retained draft is the text the challenge grades; CodeMirror may render only a window of a
  // very long line in the DOM. Compare the SHA-256 of the FULL raw draft with the FULL authored SQL,
  // so every byte counts: no whitespace collapsing, no prefix/suffix sample and no length shortcut.
  const expected = sqlSha256(sql);
  await expect
    .poll(
      async () => {
        // Only the active panel owns the current draft: a cached previous query page keeps its
        // own stale draft and must never satisfy this typed input.
        const draft = challengeControl(page, 'challenge-sql-draft');
        if ((await draft.count()) === 0) return 'missing';
        const text = (await draft.textContent()) ?? '';
        // Replacing a very long virtualized document can leave CodeMirror's
        // generated terminal line after trusted keyboard input.
        if (text === `${sql}\n`) await page.keyboard.press('Delete');
        const retained = (await draft.textContent()) ?? '';
        return sqlSha256(retained);
      },
      {
        message:
          'the coordinator must retain the complete authored SQL byte-for-byte (SHA-256)',
      },
    )
    .toBe(expected);
}

export interface ExplorationExpectation {
  /** Exact result columns the correlated exec reply must report. */
  readonly columns?: readonly string[];
  /** Expected display values for the first reply row; `null`/`undefined` skip a cell. */
  readonly firstRow?: readonly (string | null | undefined)[];
  /** The correlated execution (reply error, retired exec or local refusal) must match. */
  readonly error?: RegExp;
}

export interface ExplorationEvidence {
  readonly kind: 'reply' | 'retired-exec' | 'local-error';
  readonly workerIndex?: number;
  readonly generation?: number;
  readonly requestSeq?: number;
  readonly columns: readonly string[];
  /** At most the first three reply rows as bounded display strings. */
  readonly rows: readonly (readonly string[])[];
  readonly rowCount: number;
  readonly changes?: number;
  readonly memoryBytes?: number;
  readonly errorText: string;
}

const normalizeRendered = (text: string): string =>
  text.replace(/\s+/gu, ' ').trim();

/** A grid cell's text as rendered, with only surrounding layout whitespace dropped. */
const renderedCellText = (text: string): string => text.trim();

const isNumericReplyCellType = (cellType: string): boolean =>
  cellType === 'number' || cellType === 'bigint';

/**
 * Compares one rendered grid cell with the correlated reply's own cell. Text and NULL cells are
 * compared as exact text: a comma is content, so `a,b` never matches `ab`. The grid's thousands
 * separators are normalized away only when the worker itself returned that cell as a number or a
 * bigint — never from a guess based on the rendered string. Never a prefix: an expected `1` must not
 * match a rendered `10`.
 *
 * Exported only for the challenge harness's pure regression matrix; this is e2e code, never a
 * product API.
 */
export function renderedCellMatchesReply(
  rendered: string,
  expected: string,
  observedCellType: string,
): boolean {
  if (observedCellType === 'null') return expected === '' && rendered === 'null';
  if (!isNumericReplyCellType(observedCellType)) return rendered === expected;
  if (rendered === expected) return true;
  if (!/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u.test(rendered))
    return false;
  return rendered.replace(/,/gu, '') === expected;
}

/** Waits for the reply that answers this exact exec request, or its termination. */
async function waitForExecOutcome(
  page: Page,
  exec: WorkerExecRequest,
): Promise<
  | { readonly kind: 'reply'; readonly reply: WorkerReplyRecord }
  | { readonly kind: 'retired'; readonly errorText: string }
> {
  let outcome:
    | { readonly kind: 'reply'; readonly reply: WorkerReplyRecord }
    | { readonly kind: 'retired'; readonly errorText: string }
    | undefined;
  let last = '';
  try {
    await expect
      .poll(
        async () => {
          const records = await workerRecords(page);
          const worker = records[exec.workerIndex];
          const request = worker?.requests.find(
            (item) => item.seq === exec.request.seq,
          );
          if (worker === undefined || request === undefined) {
            last = 'the correlated worker/request disappeared';
            return 'waiting';
          }
          const reply = matchingReply(worker, request);
          if (reply !== undefined) {
            outcome = { kind: 'reply', reply };
            return 'settled';
          }
          if (request.retired || worker.terminated) {
            const error = await runErrorText(page);
            last = JSON.stringify({
              workerIndex: exec.workerIndex,
              seq: exec.request.seq,
              retired: request.retired,
              terminated: worker.terminated,
              error: error.slice(0, 120),
            });
            if (error !== '') {
              outcome = { kind: 'retired', errorText: error };
              return 'settled';
            }
          }
          return 'waiting';
        },
        {
          timeout: 35_000,
          message:
            'the exact exec request must settle with its own reply or be retired by termination',
        },
      )
      .toBe('settled');
  } catch (error) {
    throw new Error(
      `${(error as Error).message}\nlast observation: ${last}`,
      { cause: error },
    );
  }
  if (outcome === undefined)
    throw new Error(
      `the exec request never settled\nlast observation: ${last}`,
    );
  return outcome;
}

/** Proves the rendered grid or error came from this exact exec reply, not an earlier surface. */
async function assertReplyRendered(
  page: Page,
  reply: WorkerReplyRecord,
): Promise<void> {
  if (!reply.ok) {
    const expected = normalizeRendered(reply.errorMessage ?? '');
    await expect
      .poll(
        async () => {
          const rendered = normalizeRendered(await runErrorText(page));
          return expected === '' || rendered.includes(expected.slice(0, 120))
            ? 'rendered'
            : `rendered "${rendered.slice(0, 160)}" does not name the reply error`;
        },
        {
          timeout: 20_000,
          message: 'the error card must carry this execution reply’s own error',
        },
      )
      .toBe('rendered');
    return;
  }
  // A statement with no result columns shows nothing to compare; every suite call that asserts
  // rows has columns, and the rendering check below is then mandatory.
  if (reply.columns.length === 0) return;
  await expect
    .poll(
      async () => {
        if ((await page.getByRole('grid').count()) === 0) return 'no-grid';
        for (let rowIndex = 0; rowIndex < reply.rows.length; rowIndex += 1) {
          const row = reply.rows[rowIndex];
          const cellTypes = reply.rowCellTypes[rowIndex] ?? [];
          const rendered = (
            await gridDataCells(page, rowIndex + 1).allTextContents()
          ).map(renderedCellText);
          for (let cellIndex = 0; cellIndex < row.length; cellIndex += 1) {
            const expected = row[cellIndex];
            const observed = rendered[cellIndex] ?? '';
            if (
              !renderedCellMatchesReply(
                observed,
                expected,
                cellTypes[cellIndex] ?? 'unknown',
              )
            )
              return `row ${String(rowIndex)} cell ${String(cellIndex)} rendered "${observed}" but the correlated reply holds "${expected}" (native ${cellTypes[cellIndex] ?? 'unknown'})`;
          }
        }
        return 'rendered';
      },
      {
        timeout: 20_000,
        message: 'the visible grid must match the correlated exec reply',
      },
    )
    .toBe('rendered');
}

function assertExpectation(
  evidence: ExplorationEvidence,
  expectation: ExplorationExpectation,
): void {
  if (expectation.error !== undefined) {
    expect(
      evidence.errorText,
      'the correlated execution must fail with the intended error',
    ).toMatch(expectation.error);
  }
  if (expectation.columns !== undefined) {
    expect(evidence.kind, 'columns require an exec reply').toBe('reply');
    expect(evidence.columns).toEqual(expectation.columns);
  }
  if (expectation.firstRow !== undefined) {
    expect(evidence.kind, 'row values require an exec reply').toBe('reply');
    const row = evidence.rows[0] ?? [];
    expectation.firstRow.forEach((value, index) => {
      if (value === null || value === undefined) return;
      expect(
        row[index],
        `the correlated reply's row 0 cell ${String(index)} must be ${value}`,
      ).toBe(value);
    });
  }
}

/**
 * Runs exploration SQL and accepts only this Run's own execution: the observer must see a new
 * `exec` request on a real worker and the grid/error must match that request's own reply. A new
 * worker or an aggregate send/reply count is never completion evidence. A genuinely local refusal
 * (before any exec) is accepted only when it follows this Run's own fresh start.
 */
export async function runExploration(
  page: Page,
  expectation: ExplorationExpectation = {},
): Promise<ExplorationEvidence> {
  const before = await workerRecords(page);
  const baselineExec = new Set(execRequestKeys(before));
  const baselineRequests = new Set(
    before.flatMap((worker, index) =>
      worker.requests.map(
        (request) => `${String(index)}:${String(request.seq)}`,
      ),
    ),
  );
  const beforeError = await runErrorText(page);
  await page.getByTestId('workspace-run').click();
  let outcome:
    | { readonly kind: 'exec'; readonly exec: WorkerExecRequest }
    | { readonly kind: 'local-error'; readonly errorText: string }
    | undefined;
  let last = '';
  try {
    await expect
      .poll(
        async () => {
          const records = await workerRecords(page);
          const fresh = collectExecRequests(records).filter(
            (entry) =>
              !baselineExec.has(
                execKey(entry.workerIndex, entry.request.seq),
              ),
          );
          if (fresh.length > 0) {
            outcome = { kind: 'exec', exec: fresh.at(-1) as WorkerExecRequest };
            return 'exec';
          }
          const error = await runErrorText(page);
          const newOpen = records.some((worker, index) =>
            worker.requests.some(
              (request) =>
                request.op === 'open' &&
                !baselineRequests.has(
                  `${String(index)}:${String(request.seq)}`,
                ),
            ),
          );
          last = JSON.stringify({
            execRequests: fresh.length,
            newOpen,
            workers: records.length - before.length,
            error: error.slice(0, 120),
          });
          // A local refusal is accepted only when it is a NEW message: a newly opened exploration or
          // a stale deadline error must never satisfy this Run.
          if (error !== '' && error !== beforeError && fresh.length === 0) {
            outcome = { kind: 'local-error', errorText: error };
            return 'local-error';
          }
          return 'waiting';
        },
        {
          timeout: 20_000,
          message:
            'Run must start a real exec request or produce a fresh local validation error',
        },
      )
      .not.toBe('waiting');
  } catch (error) {
    throw new Error(
      `${(error as Error).message}\nlast observation: ${last}`,
      { cause: error },
    );
  }
  if (outcome === undefined)
    throw new Error(`Run produced no attributable outcome\nlast observation: ${last}`);
  if (outcome.kind === 'local-error') {
    const evidence: ExplorationEvidence = {
      kind: 'local-error',
      columns: [],
      rows: [],
      rowCount: 0,
      errorText: outcome.errorText,
    };
    assertExpectation(evidence, expectation);
    return evidence;
  }
  const exec = outcome.exec;
  const settled = await waitForExecOutcome(page, exec);
  if (settled.kind === 'retired') {
    const evidence: ExplorationEvidence = {
      kind: 'retired-exec',
      workerIndex: exec.workerIndex,
      generation: exec.generation,
      requestSeq: exec.request.seq,
      columns: [],
      rows: [],
      rowCount: 0,
      errorText: settled.errorText,
    };
    assertExpectation(evidence, expectation);
    return evidence;
  }
  const reply = settled.reply;
  await assertReplyRendered(page, reply);
  const evidence: ExplorationEvidence = {
    kind: 'reply',
    workerIndex: exec.workerIndex,
    generation: exec.generation,
    requestSeq: exec.request.seq,
    columns: reply.columns,
    rows: reply.rows,
    rowCount: reply.rowCount,
    ...(reply.changes === undefined ? {} : { changes: reply.changes }),
    ...(reply.memoryBytes === undefined
      ? {}
      : { memoryBytes: reply.memoryBytes }),
    errorText: reply.errorMessage ?? '',
  };
  assertExpectation(evidence, expectation);
  return evidence;
}

/**
 * A transparent, observation-only instrument for the one test that verifies the real bundled
 * worker's WebAssembly memory maximum. It is prefixed to the actual challenge worker script
 * response: nothing is mocked, forced or replaced, and every out-of-protocol observer message
 * (no `generation`/`ok`) is ignored by the runtime. This instrumented path is this test only:
 * the normal browser execution used by every other test and by users is unmodified.
 */
const MEMORY_OBSERVER_PREFIX = String.raw`
(() => {
  const observe = (message) => {
    try {
      globalThis.postMessage(Object.assign({ __challengeObserver: true }, message));
    } catch (_) {}
  };
  try {
    const NativeMemory = WebAssembly.Memory;
    const memories = [];
    const memoryDescriptors = [];
    const MemoryProxy = new Proxy(NativeMemory, {
      construct(target, args) {
        const memory = Reflect.construct(target, args, target);
        const descriptor = args[0] || {};
        const initialPages = Number(descriptor.initial);
        const maximumPages = descriptor.maximum === undefined ? NaN : Number(descriptor.maximum);
        const pageBytes = initialPages > 0 ? memory.buffer.byteLength / initialPages : NaN;
        const index = memories.length;
        memories.push(memory);
        const observed = {
          initialPages,
          maximumPages,
          pageBytes,
          initialBytes: memory.buffer.byteLength,
          maximumBytes:
            Number.isFinite(maximumPages) && Number.isFinite(pageBytes)
              ? maximumPages * pageBytes
              : NaN,
        };
        memoryDescriptors.push(observed);
        observe({
          observer: 'memory',
          index,
          ...observed,
          native: memory instanceof NativeMemory,
        });
        return memory;
      },
    });
    Object.defineProperty(WebAssembly, 'Memory', {
      ...Object.getOwnPropertyDescriptor(WebAssembly, 'Memory'),
      value: MemoryProxy,
    });
    const NativeModule = WebAssembly.Module;
    // Resolve the actual compiled module and instance from the native API's own result shape:
    // BufferSource/streaming resolve to { module, instance }, a Module input resolves to an Instance
    // whose Module is the argument. Nothing here replaces or wraps the returned value.
    const resolveInstantiation = (source, settled) => {
      if (
        settled &&
        typeof settled === 'object' &&
        settled.module instanceof NativeModule &&
        settled.instance
      )
        return { module: settled.module, instance: settled.instance };
      if (source instanceof NativeModule)
        return { module: source, instance: settled };
      return undefined;
    };
    const observeSuccessfulInstantiation = (api, source, imports, settled) => {
      try {
        const resolved = resolveInstantiation(source, settled);
        if (!resolved || !resolved.instance || !resolved.instance.exports) return;
        const declared = WebAssembly.Module.imports(resolved.module);
        const declaredMemoryImports = declared.filter(
          (entry) => entry.kind === 'memory',
        );
        const linked = [];
        const linkedValues = [];
        for (const entry of declaredMemoryImports) {
          const namespace = imports ? imports[entry.module] : undefined;
          const value = namespace ? namespace[entry.name] : undefined;
          const memoryIndex = memories.indexOf(value);
          const descriptor =
            memoryIndex >= 0 ? memoryDescriptors[memoryIndex] : undefined;
          linked.push({
            module: entry.module,
            name: entry.name,
            kind: entry.kind,
            index: memoryIndex,
            native: value instanceof NativeMemory,
            bytes: value && value.buffer ? value.buffer.byteLength : null,
            maximumPages: descriptor ? descriptor.maximumPages : null,
            maximumBytes: descriptor ? descriptor.maximumBytes : null,
          });
          linkedValues.push(value);
        }
        const matches = linked
          .map((entry, index) => ({ entry, value: linkedValues[index] }))
          .filter((match) => match.entry.index >= 0);
        const exportedMemory = resolved.instance.exports.memory;
        const hasExportedMemory = exportedMemory instanceof NativeMemory;
        observe({
          observer: 'instantiate',
          api,
          // Emitted only from a fulfilled native instantiation, never before it.
          instantiated: true,
          declaredMemoryImports,
          linkedMemoryImports: linked,
          linkedMemoryIndex: matches.length > 0 ? matches[0].entry.index : -1,
          linkedMemoryBytes:
            matches.length > 0 ? matches[0].entry.bytes : null,
          // Descriptive only: an unused extra import property must never be accepted as linkage.
          envHasMemory:
            !!(imports && imports.env && imports.env.memory instanceof NativeMemory),
          memoryIndex:
            imports && imports.env ? memories.indexOf(imports.env.memory) : -1,
          hasExportedMemory,
          // null when the module exports no memory, otherwise whether that export is exactly the
          // declared-import memory object.
          exportedMemoryIsLinked: hasExportedMemory
            ? matches.some((match) => match.value === exportedMemory)
            : null,
          importKeys: imports ? Object.keys(imports).slice(0, 8) : [],
        });
      } catch (_) {}
    };
    // Observe a successful native instantiation through a side effect only. The native result or
    // Promise is returned unchanged, and the rejection handler contains the observer's own derived
    // Promise so observing can never turn a successful or failed native call into an unhandled one.
    const observeInstantiation = (api, source, imports, result) => {
      if (result && typeof result.then === 'function') {
        result.then(
          (settled) => observeSuccessfulInstantiation(api, source, imports, settled),
          () => {},
        );
        return;
      }
      observeSuccessfulInstantiation(api, source, imports, result);
    };
    const nativeInstantiate = WebAssembly.instantiate;
    WebAssembly.instantiate = function (source, imports) {
      const result = nativeInstantiate.apply(this, arguments);
      observeInstantiation('instantiate', source, imports, result);
      return result;
    };
    const nativeStreaming = WebAssembly.instantiateStreaming;
    if (typeof nativeStreaming === 'function') {
      WebAssembly.instantiateStreaming = function (source, imports) {
        const result = nativeStreaming.apply(this, arguments);
        observeInstantiation('instantiateStreaming', source, imports, result);
        return result;
      };
    }
  } catch (error) {
    observe({
      observer: 'install-error',
      message: String(error && error.message ? error.message : error),
    });
  }
})();
`;

/** A unique marker of the bundled challenge worker entry (the SQLite engine's own message). */
const CHALLENGE_WORKER_MARKER =
  'The query exceeded the 128 MiB challenge memory limit.';

export interface WorkerScriptObservation {
  readonly url: string;
  /** This script response is instrumented for observation; execution is the real bundled worker. */
  readonly observationOnly: true;
  requests: number;
  modified: number;
  originalSha256?: string;
  originalBytes?: number;
  instrumentedBytes?: number;
}

/**
 * Finds the exact challenge worker script URL referenced by a loaded app script (the worker does
 * not exist until the first Run/Submit, so this runs before any worker starts).
 */
export async function findChallengeWorkerScriptUrl(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const loaded = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter(
        (name) =>
          /\.js(?:\?|$)/u.test(name) &&
          new URL(name).origin === location.origin,
      );
    for (const href of loaded) {
      let text: string;
      try {
        text = await (await fetch(href, { cache: 'force-cache' })).text();
      } catch {
        continue;
      }
      if (!text.includes('datatug-challenge-runtime')) continue;
      const reference =
        /new Worker\(new URL\(\s*["'`](worker-[^"'`]+\.js)["'`]/u.exec(text);
      if (reference !== null) return new URL(reference[1], href).href;
    }
    throw new Error(
      `the challenge worker script was not referenced by any of ${String(loaded.length)} loaded scripts`,
    );
  });
}

/**
 * Intercepts only the given challenge worker script response and prefixes the transparent memory
 * observer. The original bytes and their SHA-256 are recorded as provenance.
 */
export async function installChallengeWorkerMemoryObserver(
  context: BrowserContext,
  url: string,
): Promise<WorkerScriptObservation> {
  const receipt: WorkerScriptObservation = {
    url,
    observationOnly: true,
    requests: 0,
    modified: 0,
  };
  await context.route(
    (candidate) => candidate.href === url,
    async (route) => {
      receipt.requests += 1;
      const response = await route.fetch();
      const body = await response.body();
      const text = body.toString('utf8');
      receipt.originalSha256 = createHash('sha256').update(body).digest('hex');
      receipt.originalBytes = body.byteLength;
      if (!text.includes(CHALLENGE_WORKER_MARKER)) {
        // Never modify a script that is not the actual challenge worker.
        await route.fulfill({ response, body });
        return;
      }
      const instrumented = Buffer.from(
        `${MEMORY_OBSERVER_PREFIX}\n${text}`,
        'utf8',
      );
      receipt.modified += 1;
      receipt.instrumentedBytes = instrumented.byteLength;
      const headers = { ...response.headers() };
      delete headers['content-length'];
      delete headers['content-encoding'];
      delete headers['transfer-encoding'];
      await route.fulfill({
        status: response.status(),
        headers,
        body: instrumented,
      });
    },
  );
  return receipt;
}

/** Every out-of-protocol observation emitted by the instrumented challenge worker(s). */
export const workerObservations = async (
  page: Page,
): Promise<readonly Record<string, unknown>[]> =>
  (await workerRecords(page)).flatMap((worker) => [...worker.observations]);

/**
 * Submits for grading and requires a fresh grading worker when prior feedback already exists, so a
 * second submission can never pass on the first submission's still-visible feedback.
 */
export async function submit(page: Page): Promise<void> {
  // Feedback, submission state and the announcement all belong to the active panel: a cached
  // previous query page's feedback must never count as this submission's outcome.
  const feedback = challengeControl(page, 'challenge-feedback');
  const feedbackBefore = (await feedback.count()) > 0;
  const before = await workerActivity(page);
  await challengeControl(page, 'challenge-submit').click();
  await expect(feedback).toBeVisible({ timeout: 60_000 });
  await expect(challengeControl(page, 'challenge-announcement')).not.toHaveText(
    'Grading the attempt…',
    { timeout: 60_000 },
  );
  if (feedbackBefore) {
    // A repeated submission's fresh grading worker can be registered just after its feedback
    // becomes visible; wait for it within the grading budget instead of sampling once.
    await expect
      .poll(async () => (await workerActivity(page)).workers, {
        timeout: 20_000,
        message:
          'a repeated submission must start fresh grading workers, never reuse stale feedback',
      })
      .toBeGreaterThan(before.workers);
  }
  // Async feedback: the outcome divider is rendered without a further click or reload.
  await expect(feedback).toContainText(/Attempt (complete|incomplete)/);
}

export const outcome = (page: Page, partId: string): Locator =>
  challengeControl(page, `challenge-outcome-${partId}`);

export const cases = (page: Page): Locator =>
  challengeControl(page, 'challenge-case');

/**
 * Every store-owned attempt record in this tab, keyed by its own session key.
 * A tab can retain more than one key (an earlier challenge/pin), so a Reset must
 * be correlated with the key that actually advanced, never with "the first key".
 */
export async function attemptIdsByKey(
  page: Page,
): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const ids: Record<string, string> = {};
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index) ?? '';
      if (!key.startsWith('datatug.challenge.attempt.v1/')) continue;
      const raw = sessionStorage.getItem(key) ?? '';
      try {
        const parsed = JSON.parse(raw || '{}') as {
          readonly activeAttemptId?: unknown;
        };
        ids[key] =
          typeof parsed.activeAttemptId === 'string'
            ? parsed.activeAttemptId
            : '';
      } catch {
        ids[key] = '';
      }
    }
    return ids;
  });
}

export async function confirmReset(
  page: Page,
  accept: boolean,
): Promise<void> {
  // The success notice is identical on every Reset, so its presence proves
  // nothing about THIS transaction: a prior Reset may have left it on screen.
  // Capture every store-owned attempt id before the click and wait for exactly
  // the current challenge key to advance.
  const before = accept ? await attemptIdsByKey(page) : {};
  // The timing policy is stable before the click and decides what a new attempt
  // shows: timing=off starts immediately with the editor mounted; optional and
  // required await the learner's Start/Continue choice and leave it unmounted.
  const untimedOff = !!(await challengeControl(page, 'challenge-timing')
    .getByText('Untimed attempt · no solve time is recorded.', { exact: true })
    .count());
  const dialogPromise = page.waitForEvent('dialog');
  const clickPromise = challengeControl(page, 'challenge-reset').click();
  const prompt = await dialogPromise;
  expect(prompt.type()).toBe('confirm');
  expect(prompt.message()).toContain('Reset this challenge attempt?');
  if (accept) await prompt.accept();
  else await prompt.dismiss();
  await clickPromise;
  // The handler settles either way: the notice only appears on a confirmed reset.
  if (accept) {
    await expect
      .poll(
        async () => {
          const after = await attemptIdsByKey(page);
          return Object.keys(after).filter(
            (key) =>
              after[key] !== '' && after[key] !== (before[key] ?? ''),
          );
        },
        {
          message:
            'a confirmed Reset must advance the active attempt of exactly the current store key',
        },
      )
      .toHaveLength(1);
    await expect(challengeControl(page, 'challenge-notice')).toContainText(
      'Reset restored the pinned fixture',
    );
    if (untimedOff) {
      // timing=off advances into a started untimed attempt: the editor stays
      // mounted, so it must be visibly empty before the next typed input. The
      // coordinator clears it after the store write; CodeMirror may reconcile a
      // frame later, so wait for the rendered empty document.
      await expect(editorOf(page)).toBeVisible();
      await expect
        .poll(async () => normalizeSql(await readEditorText(page)), {
          message:
            'a confirmed Reset must finish clearing the rendered editor before the next input',
        })
        .toBe('');
    } else {
      // timing=optional/required resets `started` to false, so the template
      // unmounts the editor and shows the mask with the Start control. The
      // caller chooses the mode next; this helper must not choose one for it
      // or sleep/retry waiting for an editor the policy intentionally removed.
      await expect(challengeControl(page, 'challenge-masked')).toBeVisible();
      await expect(challengeControl(page, 'challenge-start-timed')).toBeVisible();
      await expect(editorOf(page)).toHaveCount(0);
    }
  }
}

export async function startTimed(page: Page): Promise<void> {
  await challengeControl(page, 'challenge-start-timed').click();
  await expect(challengeControl(page, 'challenge-timer')).toBeVisible();
}

/** Matches the lane's 20-second expect budget so a missing click target fails promptly. */
export const UI_ACTION_TIMEOUT = 20_000;

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * The visible IonSelect host containing the genuinely labelled accessible trigger. The relative
 * role lookup carries no ancestor scope, so it remains valid when resolved beneath each host.
 * The name prefix stays valid when Ionic appends `, <selected text>` after a selection.
 */
export function labelledSelect(page: Page, label: string): Locator {
  return page.locator('ion-select:visible').filter({
    has: page.getByRole('button', {
      name: new RegExp(`^${escapeRegExp(label)}(?:,|$)`, 'u'),
    }),
  });
}

/** Opens a real IonSelect through its accessible trigger and returns the presented popover. */
export async function openSelect(
  page: Page,
  host: Locator,
): Promise<Locator> {
  await expect(host, 'the real IonSelect host must be visible').toBeVisible();
  // Keyboard activation does not scroll an offscreen host into view. Ionic positions its popover
  // from this host, while its clipped native button need not intersect the viewport.
  await host.scrollIntoViewIfNeeded({ timeout: UI_ACTION_TIMEOUT });
  await expect(host, 'the IonSelect host must be in the viewport').toBeInViewport();
  const trigger = host.getByRole('button');
  await expect(trigger, 'the real IonSelect trigger must be visible').toBeVisible();
  // Ionic's trigger is a clipped native button covered by its own visual wrapper, so pointer
  // hit-testing resolves to that wrapper rather than the button. Activate the accessible button by
  // keyboard (Enter), exactly as an assistive-technology user operates it.
  await trigger.press('Enter', { timeout: UI_ACTION_TIMEOUT });
  const popover = page.locator('ion-popover').filter({ visible: true }).last();
  await expect(popover).toBeVisible();
  return popover;
}

/** Clicks one real Ionic single-select radio; Ionic commits the value and closes the popover. */
export async function chooseSelect(
  page: Page,
  host: Locator,
  option: string,
): Promise<void> {
  const popover = await openSelect(page, host);
  const choice = popover.getByText(option, { exact: true }).first();
  await expect(choice).toBeVisible();
  await choice.click({ timeout: UI_ACTION_TIMEOUT });
  await expect(popover).toBeHidden();
}

/**
 * Clicks several options in a real Ionic multi-select popover. A popover multi-select commits each
 * checkbox immediately and has no OK button; the widget itself closes on Escape (or its backdrop),
 * so dismiss it exactly as a user would after choosing.
 */
export async function chooseMultiSelect(
  page: Page,
  host: Locator,
  options: readonly string[],
): Promise<void> {
  const popover = await openSelect(page, host);
  for (const option of options) {
    const choice = popover.getByText(option, { exact: true }).first();
    await expect(choice).toBeVisible();
    await choice.click({ timeout: UI_ACTION_TIMEOUT });
  }
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
}

export async function continueUntimed(page: Page): Promise<void> {
  await challengeControl(page, 'challenge-continue-untimed').click();
  await expect(challengeControl(page, 'challenge-timer')).toContainText('Untimed');
}

/** A screenshot whose attachment states what was expected and what the pixels observed. */
export async function screenshot(
  testInfo: TestInfo,
  page: Page,
  name: string,
  expected: string,
  observed: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, {
    path,
    contentType: 'image/png',
  });
  // Playwright 1.64 does not accept an attachment description, so the expected-versus-observed
  // sentence is its own attached text next to the screenshot.
  const descriptionPath = testInfo.outputPath(`${name}.expected-observed.txt`);
  writeFileSync(
    descriptionPath,
    `Expected: ${expected}\nObserved: ${observed}\n`,
  );
  await testInfo.attach(`${name}-expected-observed`, {
    path: descriptionPath,
    contentType: 'text/plain',
  });
}

/** Persists an evidence JSON next to the test's attachments (exact commands/pins are added by the run receipt). */
export function attachJson(
  testInfo: TestInfo,
  name: string,
  value: unknown,
): void {
  const path = join(testInfo.outputPath(), `${name}.json`);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  testInfo.attach(name, { path, contentType: 'application/json' });
}

/** Reads the pinned public manifest (2367ff8) from the lane's checkout, for expected labels/cases. */
export function readPublicManifest(): {
  readonly fixtureSuite: {
    readonly fixtures: { readonly id: string; readonly label: string }[];
  };
  readonly parts: readonly { readonly id: string; readonly title: string }[];
} {
  const dir = process.env['DATATUG_E2E_GITHUB_FAKE'];
  if (!dir) throw new Error('DATATUG_E2E_GITHUB_FAKE is not set by globalSetup');
  // The QA checkout contains the same reviewed public revision; globalSetup verified the public pin separately.
  const path = join(
    dir,
    'demo-project-1/challenges/delete-duplicates/1.json',
  );
  return JSON.parse(readFileSync(path, 'utf8')) as never;
}

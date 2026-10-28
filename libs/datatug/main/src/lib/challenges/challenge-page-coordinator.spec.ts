import { createHash } from 'node:crypto';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PopoverController } from '@ionic/angular';
import { provideIonicAngular } from '@ionic/angular/provide';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_RUNTIME,
  ChallengePageCoordinator,
  challengePartAnswers,
  challengePartFeedback,
  challengeResultAsFederated,
  emptyExpectation,
  parseChallengeRoute,
  type ChallengeNativeAttemptContext,
  type ChallengeNativeValidation,
  type ChallengeQueryHost,
} from './challenge-page-coordinator';
import { ChallengeGuidedPanelComponent } from './challenge-guided-panel.component';
import { ChallengeRuntime, type ChallengeWorkerLike } from './challenge-runtime';
import {
  CHALLENGE_ATTEMPT_MEMORY_WARNING,
  ChallengeAttemptStore,
} from './challenge-attempt-store';
import {
  DelayedReplyChallengeWorker,
  InProcessChallengeWorker,
} from './challenge-runtime.spec-helper';
import { ChallengeRuntimeError } from './challenge-errors';
import type { ChallengeDeclaredAssets } from './challenge-execution';
import { sha256Hex } from './challenge-fixture-pin';
import { GithubProjectBinaryReaderService } from '../services/repo/github/github-project-binary-reader.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import {
  GITHUB_TOKEN_OWNER_STORAGE_KEY,
  GITHUB_TOKEN_STORAGE_KEY,
  forgetGithubUserToken,
  rejectGithubUserToken,
  rememberGithubUserToken,
  resetGithubTokenRejection,
} from '../services/repo/github/github-user-token';
import {
  CHALLENGE_PUBLIC_CHALLENGE_ID,
  CHALLENGE_PUBLIC_PROJECT_COMMIT,
  readPublicFixtures,
  readPublicManifestBytes,
} from './challenge-parity.spec-helper';

const PROJECT_ID =
  'datatug-demo-project@datatug@demo-project-1';
const PROJECT_REF = {
  storeId: 'github.com',
  projectId: PROJECT_ID,
  branch: 'main',
};

/**
 * A real in-process engine whose replies land after `delayMs`, so a grading
 * reply can be interleaved with an editor write that runs while it is pending.
 */
class DelayedEngineChallengeWorker implements ChallengeWorkerLike {
  public onmessage: ChallengeWorkerLike['onmessage'] = null;
  public onerror: ChallengeWorkerLike['onerror'] = null;
  readonly #inner = new InProcessChallengeWorker();
  public constructor(private readonly delayMs: number) {
    this.#inner.onmessage = (event) => {
      setTimeout(() => this.onmessage?.(event), this.delayMs);
    };
    this.#inner.onerror = (event) => this.onerror?.(event);
  }
  public postMessage(message: unknown): void {
    this.#inner.postMessage(message);
  }
  public terminate(): void {
    this.#inner.terminate();
  }
}

class ControlledStorage implements Storage {
  public denyRemove = false;
  public onGet?: (key: string) => void;
  public readonly values = new Map<string, string>();
  public get length(): number {
    return this.values.size;
  }
  public clear(): void {
    this.values.clear();
  }
  public getItem(key: string): string | null {
    this.onGet?.(key);
    return this.values.get(key) ?? null;
  }
  public key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  public removeItem(key: string): void {
    if (this.denyRemove) throw new Error('denied');
    this.values.delete(key);
  }
  public setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class FakeHost implements ChallengeQueryHost {
  public sql = '';
  public result: unknown;
  public error?: string;
  public running = false;
  public confirm = true;
  public relinquished = false;
  public readonly edits: string[] = [];
  public readonly attemptContexts: Array<
    ChallengeNativeAttemptContext | undefined
  > = [];
  public readonly validations: ChallengeNativeValidation[] = [];
  public declaredAssets?: ChallengeDeclaredAssets;
  public declaredAssetsDeferred?: Promise<
    ChallengeDeclaredAssets | undefined
  >;
  public onAttemptContext(context: ChallengeNativeAttemptContext | undefined): void {
    this.attemptContexts.push(context);
  }
  public onValidatedAttempt(validation: ChallengeNativeValidation): void {
    this.validations.push(validation);
  }
  public declaredChallengeAssets():
    | ChallengeDeclaredAssets
    | undefined
    | Promise<ChallengeDeclaredAssets | undefined> {
    return this.declaredAssetsDeferred ?? this.declaredAssets;
  }
  public setEditorSql(sql: string): void {
    this.sql = sql;
    this.edits.push(sql);
  }
  public readEditorSql(): string {
    return this.sql;
  }
  public showResult(result: unknown): void {
    this.result = result;
  }
  public clearResult(): void {
    this.result = undefined;
  }
  public setRunError(message: string | undefined): void {
    this.error = message;
  }
  public setRunning(running: boolean): void {
    this.running = running;
  }
  public confirmReset(): boolean {
    return this.confirm;
  }
  public relinquishEditor(): void {
    this.relinquished = true;
  }
}

function manifestBytes(timing?: 'off' | 'optional' | 'required'): Uint8Array {
  const bytes = readPublicManifestBytes();
  if (timing === undefined) return bytes;
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as Record<
    string,
    unknown
  >;
  manifest['timing'] = timing;
  return new TextEncoder().encode(JSON.stringify(manifest));
}

function binaryReader(
  timing?: 'off' | 'optional' | 'required',
  manifestOverride?: Uint8Array,
) {
  const fixtures = readPublicFixtures();
  const manifest = manifestOverride ?? manifestBytes(timing);
  return {
    read: vi.fn(async (request: { readonly path: string }) => {
      if (request.path === `challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/1.json`)
        return {
          bytes: manifest.slice(),
          source: {
            host: 'raw.githubusercontent.com',
            identity: 'anonymous',
            org: 'datatug',
            repo: 'datatug-demo-project',
            folder: 'demo-project-1',
            path: request.path,
            repositoryPath: `demo-project-1/${request.path}`,
            commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
            bytes: manifest.byteLength,
            fromMirror: false,
          },
        };
      const match =
        /^challenges\/[^/]+\/fixtures\/([^/]+)\.db$/u.exec(request.path);
      const fixture = match ? fixtures[match[1]] : undefined;
      if (fixture === undefined) throw new Error('fixture unavailable');
      return {
        bytes: fixture.slice(),
        source: {
          host: 'raw.githubusercontent.com',
          identity: 'anonymous',
          org: 'datatug',
          repo: 'datatug-demo-project',
          folder: 'demo-project-1',
          path: request.path,
          repositoryPath: `demo-project-1/${request.path}`,
          commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
          bytes: fixture.byteLength,
          fromMirror: false,
        },
      };
    }),
  };
}

function binaryAsset(bytes: Uint8Array, path: string) {
  return {
    bytes: bytes.slice(),
    source: {
      host: 'raw.githubusercontent.com',
      identity: 'anonymous',
      org: 'datatug',
      repo: 'datatug-demo-project',
      folder: 'demo-project-1',
      path,
      repositoryPath: `demo-project-1/${path}`,
      commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
      bytes: bytes.byteLength,
      fromMirror: false,
    },
  };
}

const AUTHORED_CHECK_EXPECTATION = {
  id: 'no-duplicates',
  scope: 'set',
  kind: 'row-count',
  severity: 'critical',
  expected: { type: 'integer', value: '0' },
} as const;
const AUTHORED_CHECK_QUERY_ID = 'queries/prevention';
const AUTHORED_CHECK_SQL =
  'SELECT email FROM customers GROUP BY email HAVING COUNT(*) > 1;';

/**
 * The public delete-duplicates manifest with one Check-definition part whose
 * cases use three of its already-pinned fixtures: `basic` and `multi-group`
 * really contain duplicate groups (expected fail) and `no-duplicates` does not
 * (expected pass). No fixture byte or pin changes.
 */
function checkManifestBytes(): Uint8Array {
  const manifest = JSON.parse(
    new TextDecoder().decode(readPublicManifestBytes()),
  ) as Record<string, unknown>;
  manifest['allowedOperation'] = 'read';
  manifest['parts'] = [
    {
      id: 'check',
      title: 'Duplicate-charge Check',
      required: true,
      answerKind: 'check-definition',
      checkDefinition: {
        queryIds: [AUTHORED_CHECK_QUERY_ID],
        expectation: AUTHORED_CHECK_EXPECTATION,
        cases: [
          { fixture: 'basic', expectedOutcome: 'fail' },
          { fixture: 'multi-group', expectedOutcome: 'fail' },
          { fixture: 'no-duplicates', expectedOutcome: 'pass' },
        ],
      },
    },
  ];
  manifest['referenceSolutions'] = [
    {
      partId: 'check',
      answer: {
        checkDefinition: {
          queryId: AUTHORED_CHECK_QUERY_ID,
          expectation: AUTHORED_CHECK_EXPECTATION,
        },
      },
    },
  ];
  return new TextEncoder().encode(JSON.stringify(manifest));
}

/** A native training owner's declared bytes for {@link checkManifestBytes}. */
async function declaredCheckAssets(
  manifest: Uint8Array = checkManifestBytes(),
): Promise<{
  readonly assets: ChallengeDeclaredAssets;
  readonly reader: ReturnType<typeof binaryReader>;
}> {
  const fixtures = readPublicFixtures();
  const assets: ChallengeDeclaredAssets = {
    manifest: {
      path: 'training/check-challenge.json',
      sha256: await sha256Hex(manifest),
      bytes: manifest.byteLength,
    },
    fixtures: await Promise.all(
      Object.entries(fixtures).map(async ([fixtureId, bytes]) => ({
        fixtureId,
        asset: {
          path: `training/fixtures/${fixtureId}.db`,
          sha256: await sha256Hex(bytes),
          bytes: bytes.byteLength,
        },
      })),
    ),
  };
  const reader = {
    read: vi.fn(async (request: { readonly path: string }) => {
      if (request.path === assets.manifest.path) {
        return binaryAsset(manifest, request.path);
      }
      const match = /^training\/fixtures\/([^/]+)\.db$/u.exec(request.path);
      const bytes = match === null ? undefined : fixtures[match[1]];
      if (bytes === undefined) throw new Error(`undeclared path ${request.path}`);
      return binaryAsset(bytes, request.path);
    }),
  };
  return { assets, reader };
}

function configure(
  timing?: 'off' | 'optional' | 'required',
  commit = CHALLENGE_PUBLIC_PROJECT_COMMIT,
  runtime = new ChallengeRuntime({
    createWorker: () => new InProcessChallengeWorker(),
  }),
  options: {
    readonly keepStorage?: boolean;
    readonly reader?: ReturnType<typeof binaryReader>;
    /** Mounts the real guided panel in this TestBed so a test can render it. */
    readonly panel?: boolean;
    /** A native training owner's package-declared challenge bytes. */
    readonly declaredAssets?: ChallengeDeclaredAssets;
    /** A cold training owner answer that settles only after its admission. */
    readonly declaredAssetsDeferred?: Promise<
      ChallengeDeclaredAssets | undefined
    >;
    /** The saved-query reader's answer for an ordinary (non-training) Check. */
    readonly getQuery?: () => unknown;
  } = {},
): {
  readonly coordinator: ChallengePageCoordinator;
  readonly host: FakeHost;
  readonly reader: ReturnType<typeof binaryReader>;
} {
  if (!options.keepStorage) sessionStorage.clear();
  const reader = options.reader ?? binaryReader(timing);
  const route = {
    snapshot: {
      data: { challenge: true },
      paramMap: convertToParamMap({
        challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
        revision: '1',
      }),
      queryParamMap: convertToParamMap({ commit }),
    },
  };
  TestBed.configureTestingModule({
    ...(options.panel === true
      ? { imports: [ChallengeGuidedPanelComponent] }
      : {}),
    providers: [
      ...(options.panel === true
        ? [
            provideZonelessChangeDetection(),
            provideIonicAngular(),
            {
              provide: PopoverController,
              useValue: { dismiss: vi.fn(async () => true) },
            },
          ]
        : []),
      ChallengePageCoordinator,
      { provide: ActivatedRoute, useValue: route },
      { provide: GithubProjectBinaryReaderService, useValue: reader },
      {
        provide: GithubProjectReaderService,
        useValue: { getQuery: options.getQuery ?? vi.fn() },
      },
      {
        provide: CHALLENGE_RUNTIME,
        useValue: runtime,
      },
    ],
  });
  const coordinator = TestBed.inject(ChallengePageCoordinator);
  const host = new FakeHost();
  host.declaredAssets = options.declaredAssets;
  host.declaredAssetsDeferred = options.declaredAssetsDeferred;
  expect(coordinator.establish()).toBe(true);
  coordinator.attachHost(host);
  coordinator.setIdentity('anonymous');
  coordinator.setProject(PROJECT_REF);
  return { coordinator, host, reader };
}

async function opened(
  timing?: 'off' | 'optional' | 'required',
): Promise<ReturnType<typeof configure>> {
  const context = configure(timing);
  await context.coordinator.ensureOpen();
  expect(context.coordinator.phase()).toBe('ready');
  return context;
}

/**
 * Renders the real guided panel against the coordinator this TestBed injected.
 * The test module must have been built with `{ panel: true }`.
 */
async function renderPanel(): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ChallengeGuidedPanelComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

/** Drives the real store past its tab-wide 20-attempt bound and returns its notice. */
async function evictRetainedAttempts(
  coordinator: ChallengePageCoordinator,
): Promise<string> {
  for (let index = 0; index < 20; index += 1) {
    expect(await coordinator.reset(true)).toBe(true);
  }
  expect(coordinator.attemptsHistory().length).toBeLessThanOrEqual(20);
  const notice = coordinator.evictionNotice();
  expect(notice).toContain('20 most recent attempts');
  return notice as string;
}

describe('challenge route parsing', () => {
  it('refuses a missing or mutable commit before any asset is read', () => {
    expect(
      parseChallengeRoute(
        { challenge: true },
        convertToParamMap({
          challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
          revision: '1',
        }),
        convertToParamMap({ commit: 'main' }),
      ),
    ).toMatchObject({ active: true, error: expect.stringContaining('pinned') });
  });

  it('reads an exact immutable pin from explicit route data and params', () => {
    expect(
      parseChallengeRoute(
        { challenge: true },
        convertToParamMap({
          challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
          revision: '1',
        }),
        convertToParamMap({ commit: CHALLENGE_PUBLIC_PROJECT_COMMIT }),
      ),
    ).toEqual({
      active: true,
      pin: {
        challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
        revision: 1,
        commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
      },
    });
  });

  it('leaves ordinary query routes inactive', () => {
    expect(
      parseChallengeRoute(
        {},
        convertToParamMap({}),
        convertToParamMap({}),
      ),
    ).toEqual({ active: false });
  });
});

describe('ChallengePageCoordinator', () => {
  it('coalesces a second same-context open onto the one in-flight load', async () => {
    const gates: Array<() => void> = [];
    let manifestReads = 0;
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (!request.path.endsWith('/1.json')) return inner(request);
      manifestReads += 1;
      await new Promise<void>((resolve) => gates.push(resolve));
      return inner(request);
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    // configure's setProject already started the one admitted context's load.
    // A page re-entry, or an explicit caller retrying the SAME context, must
    // join that operation instead of aborting and restarting its asset read.
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    let settled = false;
    const shared = coordinator.ensureOpen().finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      manifestReads,
      'the same context must not start a second manifest read',
    ).toBe(1);
    expect(settled, 'the caller awaits the actual shared open').toBe(false);
    while (gates.length > 0) gates.shift()?.();
    await shared;
    expect(coordinator.phase()).toBe('ready');
  });

  it('waits for the native owner declared bytes and never reads a canonical challenge folder first', async () => {
    const manifestBytes = readPublicManifestBytes();
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as {
      fixtureSuite: { fixtures: readonly { id: string }[] };
    };
    const fixtureBytes = readPublicFixtures();
    const sha256 = (bytes: Uint8Array): string =>
      createHash('sha256').update(bytes).digest('hex');
    const declared: ChallengeDeclaredAssets = {
      manifest: {
        path: 'training/challenge.json',
        sha256: sha256(manifestBytes),
        bytes: manifestBytes.byteLength,
      },
      fixtures: manifest.fixtureSuite.fixtures.map((fixture) => {
        const bytes = fixtureBytes[fixture.id];
        if (bytes === undefined)
          throw new Error(`fixture ${fixture.id} is missing`);
        return {
          fixtureId: fixture.id,
          asset: {
            path: `training/${fixture.id}.db`,
            sha256: sha256(bytes),
            bytes: bytes.byteLength,
          },
        };
      }),
    };
    const declaredFiles = new Map<string, Uint8Array>([
      [declared.manifest.path, manifestBytes],
      ...declared.fixtures.map(
        (fixture) =>
          [fixture.asset.path, fixtureBytes[fixture.fixtureId] as Uint8Array] as const,
      ),
    ]);
    const reader = binaryReader('off');
    reader.read.mockImplementation(async (request: { readonly path: string }) => {
      const bytes = declaredFiles.get(request.path);
      if (bytes === undefined)
        throw new Error(`unexpected challenge asset read: ${request.path}`);
      return {
        bytes: bytes.slice(),
        source: {
          host: 'raw.githubusercontent.com',
          identity: 'anonymous',
          org: 'datatug',
          repo: 'datatug-demo-project',
          folder: 'demo-project-1',
          path: request.path,
          repositoryPath: `demo-project-1/${request.path}`,
          commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
          bytes: bytes.byteLength,
          fromMirror: false,
        },
      };
    });

    let admit!: (assets: ChallengeDeclaredAssets) => void;
    const admitted = new Promise<ChallengeDeclaredAssets>((resolve) => {
      admit = resolve;
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({
        createWorker: () => new InProcessChallengeWorker(),
      }),
      { reader, declaredAssetsDeferred: admitted },
    );
    // configure already asked for the admitted context; the cold training
    // owner's answer is still pending, so no pinned byte may be read yet.
    expect(coordinator.phase()).toBe('loading');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reader.read).not.toHaveBeenCalled();

    admit(declared);
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'), {
      timeout: 5_000,
    });
    const paths = reader.read.mock.calls.map(([request]) => request.path);
    expect(paths).toContain(declared.manifest.path);
    expect(
      paths.some((path) =>
        path.startsWith(
          `challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/`,
        ),
      ),
    ).toBe(false);
  });

  it('opens afresh after a genuine identity invalidation, fencing the old read', async () => {
    const gates: Array<() => void> = [];
    let manifestReads = 0;
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (!request.path.endsWith('/1.json')) return inner(request);
      manifestReads += 1;
      await new Promise<void>((resolve) => gates.push(resolve));
      return inner(request);
    });
    const { coordinator, host } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    // A real authority change is NOT the same admitted context: it must abort
    // and open again rather than join the old authority's read.
    coordinator.setIdentity('user:alpha');
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(manifestReads).toBe(2);
    expect(coordinator.identity()).toBe('user:alpha');
    // Release the old read first: it is fenced and must not restore anything.
    gates.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(coordinator.phase()).toBe('loading');
    // A repeated ensureOpen after the old read settled still belongs to the
    // replacement's admitted context: it must join that operation, not start a
    // third read. This fails if the old finalizer wrongly clears the new slot.
    let joinedSettled = false;
    const joined = coordinator.ensureOpen().finally(() => {
      joinedSettled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      manifestReads,
      'the repeated open must join the gated replacement, not read again',
    ).toBe(2);
    expect(
      joinedSettled,
      'the repeated caller stays pending until the replacement releases',
    ).toBe(false);
    while (gates.length > 0) gates.shift()?.();
    await joined;
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.identity()).toBe('user:alpha');
    expect(host.sql).toBe('');
  });

  it('retries a recoverable open error instead of reusing the settled attempt', async () => {
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    let failed = false;
    reader.read.mockImplementation(async (request) => {
      if (!failed && request.path.endsWith('/1.json')) {
        failed = true;
        throw new Error('network unavailable');
      }
      return inner(request);
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    await vi.waitFor(() => expect(coordinator.phase()).toBe('error'));
    expect(coordinator.error()).toContain('network unavailable');
    // The failed operation is settled, not stuck: an explicit retry starts a
    // real new read and can reach ready.
    await coordinator.ensureOpen();
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.manifest()).toBeDefined();
  });

  it('keeps the first entry error without re-reading when the page enters', async () => {
    let manifestReads = 0;
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (!request.path.endsWith('/1.json')) return inner(request);
      manifestReads += 1;
      throw new Error('pinned manifest unavailable');
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    await vi.waitFor(() => expect(coordinator.phase()).toBe('error'));
    expect(manifestReads, 'one failed initial read only').toBe(1);
    const displayed = coordinator.error();
    expect(displayed).toContain('pinned manifest unavailable');
    // ionViewWillEnter also runs on the very first entry. The initial open has
    // already settled its error, so this entry must not repeat the same admitted
    // pinned read or replace the exact error the person is reading. Only an
    // explicit Retry (or a genuine context change) may reopen it.
    coordinator.reenter();
    expect(
      manifestReads,
      'initial entry after a settled failure must not read again',
    ).toBe(1);
    expect(coordinator.phase()).toBe('error');
    expect(coordinator.error()).toBe(displayed);
  });

  it('reopens on an explicit retry after the initial entry error', async () => {
    let manifestReads = 0;
    let refuse = true;
    const gates: Array<() => void> = [];
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (!request.path.endsWith('/1.json')) return inner(request);
      manifestReads += 1;
      if (refuse) throw new Error('temporary pinned read failure');
      await new Promise<void>((resolve) => gates.push(resolve));
      return inner(request);
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    await vi.waitFor(() => expect(coordinator.phase()).toBe('error'));
    coordinator.reenter();
    expect(
      manifestReads,
      'the failed initial entry is not retried implicitly',
    ).toBe(1);
    refuse = false;
    // The explicit Retry remains recoverable: it starts a real read, and its
    // caller awaits that operation rather than a settled placeholder.
    let settled = false;
    const retry = coordinator.ensureOpen().finally(() => {
      settled = true;
    });
    expect(coordinator.phase()).toBe('loading');
    expect(manifestReads, 'Retry reads the pinned manifest afresh').toBe(2);
    expect(settled, 'the retry caller awaits the real open').toBe(false);
    gates.shift()?.();
    await retry;
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.manifest()).toBeDefined();
    expect(manifestReads).toBe(2);
  });

  it('opens a fresh admitted load after a genuine leave and re-enter', async () => {
    let manifestReads = 0;
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (request.path.endsWith('/1.json')) manifestReads += 1;
      return inner(request);
    });
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(manifestReads).toBe(1);
    coordinator.leave();
    expect(coordinator.phase()).toBe('idle');
    // This is a real leave/return, not the page's first entry: the cached page
    // opens its own fresh admitted load.
    coordinator.reenter();
    expect(coordinator.phase()).toBe('loading');
    expect(
      manifestReads,
      'a genuine return opens a fresh pinned read',
    ).toBe(2);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(manifestReads).toBe(2);
  });

  it('opens a cold pinned route with a verified manifest and fresh fixtures', async () => {
    const { coordinator, host, reader } = await opened('off');
    expect(coordinator.manifest()?.challengeId).toBe(
      CHALLENGE_PUBLIC_CHALLENGE_ID,
    );
    expect(coordinator.manifest()?.fixtureSuite.fixtures).toHaveLength(9);
    expect(host.sql).toBe('');
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.definitionDigest()).toMatch(/^[a-f0-9]{64}$/u);
    expect(reader.read).toHaveBeenCalledWith(
      expect.objectContaining({ commit: CHALLENGE_PUBLIC_PROJECT_COMMIT }),
    );
  });

  it('reads only the package-declared manifest and fixture paths from the training owner', async () => {
    const manifest = readPublicManifestBytes();
    const fixtures = readPublicFixtures();
    const declared: ChallengeDeclaredAssets = {
      manifest: {
        path: 'training/actual-challenge.json',
        sha256: await sha256Hex(manifest),
        bytes: manifest.byteLength,
      },
      fixtures: await Promise.all(
        Object.entries(fixtures).map(async ([fixtureId, bytes]) => ({
          fixtureId,
          asset: {
            path: `training/fixtures/${fixtureId}.db`,
            sha256: await sha256Hex(bytes),
            bytes: bytes.byteLength,
          },
        })),
      ),
    };
    const declaredReader = {
      read: vi.fn(async (request: { readonly path: string }) => {
        if (request.path === declared.manifest.path) {
          return binaryAsset(manifest, request.path);
        }
        const match = /^training\/fixtures\/([^/]+)\.db$/u.exec(request.path);
        const bytes = match === null ? undefined : fixtures[match[1]];
        if (bytes === undefined)
          throw new Error(`undeclared path ${request.path}`);
        return binaryAsset(bytes, request.path);
      }),
    };
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declaredReader, declaredAssets: declared },
    );
    await coordinator.ensureOpen();
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.manifest()?.fixtureSuite.fixtures).toHaveLength(9);
    const paths = declaredReader.read.mock.calls.map(([request]) => request.path);
    expect(paths).toHaveLength(10);
    expect(new Set(paths)).toEqual(
      new Set([
        declared.manifest.path,
        ...declared.fixtures.map((fixture) => fixture.asset.path),
      ]),
    );
    expect(paths).not.toContain(
      `challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/1.json`,
    );
    expect(
      paths.some((path) =>
        path.startsWith(`challenges/${CHALLENGE_PUBLIC_CHALLENGE_ID}/fixtures/`),
      ),
    ).toBe(false);
  });

  it('grades the /2 Check from the learner draft, never the pinned saved body', async () => {
    const manifest = checkManifestBytes();
    const declared = await declaredCheckAssets(manifest);
    const getQuery = vi.fn(() =>
      of({
        id: AUTHORED_CHECK_QUERY_ID,
        type: 'SQL',
        text: AUTHORED_CHECK_SQL,
      }),
    );
    const context = configure(
      undefined,
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declared.reader, declaredAssets: declared.assets, getQuery },
    );
    await context.coordinator.ensureOpen();
    expect(context.coordinator.phase()).toBe('ready');
    expect(context.coordinator.trainingAuthoredCheck()).toBe(true);
    context.coordinator.continueUntimed();
    context.coordinator.setCheckExpectation(
      'check',
      AUTHORED_CHECK_EXPECTATION,
    );

    const checkOutcome = () =>
      context.coordinator
        .submission()
        ?.parts.find((part) => part.partId === 'check');

    // The saved reference body is correct, but with no authored draft the Check
    // has no SQL. It must not read that saved body and must not pass.
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(false);
    expect(checkOutcome()?.outcome).not.toBe('pass');
    expect(checkOutcome()?.problem).toBe('observation-missing');
    expect(getQuery).not.toHaveBeenCalled();

    // A wrong authored draft fails even while the saved body stays correct.
    context.coordinator.selectCheckPart('check');
    context.coordinator.updateEditorSql('SELECT email FROM customers WHERE 1=0;');
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(false);
    expect(checkOutcome()?.outcome).toBe('fail');
    expect(getQuery).not.toHaveBeenCalled();

    // An oversize draft is refused by the existing SQL guard and never passes.
    context.coordinator.updateEditorSql('x'.repeat(64 * 1024 + 1));
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(false);
    expect(checkOutcome()?.outcome).not.toBe('pass');
    expect(checkOutcome()?.message).toContain('exceeds the SQL limit');

    // The saved body is now wrong; only the correct authored draft can pass.
    getQuery.mockReturnValue(
      of({
        id: AUTHORED_CHECK_QUERY_ID,
        type: 'SQL',
        text: 'SELECT email FROM customers WHERE 1=0;',
      }),
    );
    context.coordinator.updateEditorSql(AUTHORED_CHECK_SQL);
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(true);
    expect(checkOutcome()?.outcome).toBe('pass');
    expect(getQuery).not.toHaveBeenCalled();

    // The retained draft survives a reload with compatible store validation.
    TestBed.resetTestingModule();
    const second = configure(
      undefined,
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      {
        keepStorage: true,
        reader: declared.reader,
        declaredAssets: declared.assets,
        getQuery,
      },
    );
    await second.coordinator.ensureOpen();
    expect(second.coordinator.trainingAuthoredCheck()).toBe(true);
    expect(second.coordinator.sqlDrafts()['check']).toBe(AUTHORED_CHECK_SQL);
    expect(second.host.sql).toBe(AUTHORED_CHECK_SQL);
  });

  it('submits the exact editor snapshot, not a later edit', async () => {
    const declared = await declaredCheckAssets();
    const context = configure(
      undefined,
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declared.reader, declaredAssets: declared.assets },
    );
    await context.coordinator.ensureOpen();
    context.coordinator.continueUntimed();
    context.coordinator.setCheckExpectation(
      'check',
      AUTHORED_CHECK_EXPECTATION,
    );
    context.coordinator.selectCheckPart('check');
    context.coordinator.updateEditorSql(AUTHORED_CHECK_SQL);
    const pending = context.coordinator.submit();
    context.coordinator.updateEditorSql('SELECT email FROM customers WHERE 1=0;');
    await pending;
    expect(context.coordinator.completed()).toBe(true);
    expect(
      context.coordinator
        .submission()
        ?.parts.find((part) => part.partId === 'check')?.outcome,
    ).toBe('pass');
    expect(context.coordinator.sqlDrafts()['check']).toBe(
      'SELECT email FROM customers WHERE 1=0;',
    );
  });

  it('keeps ordinary saved-query Check grading outside a /2 training session', async () => {
    const manifest = checkManifestBytes();
    const getQuery = vi.fn(() =>
      of({
        id: AUTHORED_CHECK_QUERY_ID,
        type: 'SQL',
        text: AUTHORED_CHECK_SQL,
      }),
    );
    const context = configure(
      undefined,
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: binaryReader(undefined, manifest), getQuery },
    );
    await context.coordinator.ensureOpen();
    expect(context.coordinator.trainingAuthoredCheck()).toBe(false);
    context.coordinator.continueUntimed();
    context.coordinator.setCheckQuery('check', AUTHORED_CHECK_QUERY_ID);
    context.coordinator.setCheckExpectation(
      'check',
      AUTHORED_CHECK_EXPECTATION,
    );
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(true);
    expect(
      context.coordinator
        .submission()
        ?.parts.find((part) => part.partId === 'check')?.outcome,
    ).toBe('pass');
    expect(getQuery).toHaveBeenCalledWith(
      expect.any(String),
      AUTHORED_CHECK_QUERY_ID,
    );
  });

  it('retains independent SQL and Check drafts in the one editor', async () => {
    const manifest = JSON.parse(
      new TextDecoder().decode(readPublicManifestBytes()),
    ) as Record<string, unknown>;
    manifest['parts'] = [
      ...(manifest['parts'] as readonly unknown[]),
      {
        id: 'check',
        title: 'Duplicate-charge Check',
        required: false,
        answerKind: 'check-definition',
        checkDefinition: {
          queryIds: [AUTHORED_CHECK_QUERY_ID],
          expectation: AUTHORED_CHECK_EXPECTATION,
          cases: [{ fixture: 'basic', expectedOutcome: 'fail' }],
        },
      },
    ];
    const bytes = new TextEncoder().encode(JSON.stringify(manifest));
    const declared = await declaredCheckAssets(bytes);
    const context = configure(
      undefined,
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declared.reader, declaredAssets: declared.assets },
    );
    await context.coordinator.ensureOpen();
    context.coordinator.continueUntimed();

    context.coordinator.selectCheckPart('check');
    context.host.sql = 'SELECT email FROM customers;';
    context.coordinator.updateEditorSql(context.host.sql);
    context.coordinator.selectSqlPart('delete-duplicates');
    context.host.sql = 'DELETE FROM customers;';
    context.coordinator.updateEditorSql(context.host.sql);
    expect(context.coordinator.sqlDrafts()['delete-duplicates']).toBe(
      'DELETE FROM customers;',
    );
    context.coordinator.selectCheckPart('check');
    expect(context.coordinator.trainingAuthoredCheck()).toBe(true);
    expect(context.host.sql).toBe('SELECT email FROM customers;');
    expect(context.coordinator.sqlDrafts()).toMatchObject({
      check: 'SELECT email FROM customers;',
      'delete-duplicates': 'DELETE FROM customers;',
    });
  });

  it('migrates a legacy single-editor draft to the first SQL part, never a Check part', async () => {
    const base = JSON.parse(
      new TextDecoder().decode(readPublicManifestBytes()),
    ) as Record<string, unknown>;
    const checkPart = {
      id: 'check',
      title: 'Duplicate-charge Check',
      required: false,
      answerKind: 'check-definition',
      checkDefinition: {
        queryIds: [AUTHORED_CHECK_QUERY_ID],
        expectation: AUTHORED_CHECK_EXPECTATION,
        cases: [{ fixture: 'basic', expectedOutcome: 'fail' }],
      },
    };
    base['allowedOperation'] = 'read';
    // The Check is declared before any SQL part: a legacy editor text must not
    // migrate into it just because it is first in the extended list.
    base['parts'] = [checkPart, ...((base['parts'] as readonly unknown[]) ?? [])];
    base['referenceSolutions'] = [
      ...((base['referenceSolutions'] as readonly unknown[]) ?? []),
      {
        partId: 'check',
        answer: {
          checkDefinition: {
            queryId: AUTHORED_CHECK_QUERY_ID,
            expectation: AUTHORED_CHECK_EXPECTATION,
          },
        },
      },
    ];
    const manifest = new TextEncoder().encode(JSON.stringify(base));
    const declared = await declaredCheckAssets(manifest);
    const first = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declared.reader, declaredAssets: declared.assets },
    );
    await first.coordinator.ensureOpen();
    expect(first.coordinator.trainingAuthoredCheck()).toBe(true);
    const pins = {
      projectId: PROJECT_ID,
      projectPin: {
        kind: 'git-commit' as const,
        commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
      },
      challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
      revision: 1,
      definitionDigest: first.coordinator.definitionDigest() ?? '',
    };
    const store = new ChallengeAttemptStore(sessionStorage);
    const now = Date.now();
    const legacyEditorSql = 'SELECT email FROM customers WHERE 1=0;';
    const legacy = {
      attemptId: 'attempt-legacy-check-first',
      mode: 'untimed' as const,
      started: true,
      timingResumed: false,
      editorSql: legacyEditorSql,
      // No sqlDrafts: this is the exact legacy single-editor shape.
      hintsRevealed: 0,
      revealed: false,
      retries: 0,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    expect(
      store.startAttempt(
        'anonymous',
        pins,
        store.open('anonymous', pins).lease,
        legacy,
      ).applied,
    ).toBe(true);

    TestBed.resetTestingModule();
    const second = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      {
        keepStorage: true,
        reader: declared.reader,
        declaredAssets: declared.assets,
      },
    );
    await second.coordinator.ensureOpen();
    expect(second.coordinator.phase()).toBe('ready');
    expect(second.coordinator.sqlDrafts()['check']).toBeUndefined();
    expect(second.coordinator.sqlDrafts()['delete-duplicates']).toBe(
      legacyEditorSql,
    );
    expect(second.coordinator.selectedSqlPartId()).toBe('delete-duplicates');
    expect(second.host.sql).toBe(legacyEditorSql);
    expect(second.coordinator.sqlDrafts()).toEqual({
      'delete-duplicates': legacyEditorSql,
    });
  });

  it('refuses declared bytes that do not match the owner pin', async () => {
    const manifest = readPublicManifestBytes();
    const fixtures = readPublicFixtures();
    const declared: ChallengeDeclaredAssets = {
      manifest: {
        path: 'training/actual-challenge.json',
        sha256: 'a'.repeat(64),
        bytes: manifest.byteLength,
      },
      fixtures: Object.entries(fixtures).map(([fixtureId, bytes]) => ({
        fixtureId,
        asset: {
          path: `training/fixtures/${fixtureId}.db`,
          sha256: 'b'.repeat(64),
          bytes: bytes.byteLength,
        },
      })),
    };
    const declaredReader = {
      read: vi.fn(async (request: { readonly path: string }) => {
        if (request.path === declared.manifest.path) {
          return binaryAsset(manifest, request.path);
        }
        const match = /^training\/fixtures\/([^/]+)\.db$/u.exec(request.path);
        const bytes = match === null ? undefined : fixtures[match[1]];
        if (bytes === undefined)
          throw new Error(`undeclared path ${request.path}`);
        return binaryAsset(bytes, request.path);
      }),
    };
    const { coordinator } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader: declaredReader, declaredAssets: declared },
    );
    await coordinator.ensureOpen();
    expect(coordinator.phase()).toBe('error');
    expect(coordinator.error()).toMatch(/SHA-256|length/iu);
  });

  it('recovers a revoked empty-key pending lease with a fresh open and keeps the draft', async () => {
    const storage = new ControlledStorage();
    let purge: ChallengeAttemptStore | undefined;
    let attemptReads = 0;
    storage.onGet = (key) => {
      if (!key.startsWith('datatug.challenge.attempt.v1/')) return;
      attemptReads += 1;
      if (attemptReads !== 2) return;
      // An unrelated identity purge advances the shared structural epoch
      // between this page's empty-key open and its first write.
      purge ??= new ChallengeAttemptStore(storage);
      purge.clearIdentity('anonymous');
    };
    vi.stubGlobal('sessionStorage', storage);
    try {
      const { coordinator } = await opened('off');
      expect(coordinator.phase()).toBe('ready');
      // The page asked for a fresh lease instead of dropping the attempt.
      expect(coordinator.attemptsHistory()).toHaveLength(1);
      expect(attemptReads).toBeGreaterThanOrEqual(4);
      expect(coordinator.storageWarning()).toBeUndefined();
      coordinator.updateEditorSql('SELECT 42;');
      expect(coordinator.storageWarning()).toBeUndefined();
      expect([...storage.values.values()]).toContainEqual(
        expect.stringContaining('SELECT 42;'),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the visible non-persistence warning in a poisoned page realm', async () => {
    const storage = new ControlledStorage();
    vi.stubGlobal('sessionStorage', storage);
    const runtime = new ChallengeRuntime({
      createWorker: () => new InProcessChallengeWorker(),
    });
    try {
      const first = configure('off', CHALLENGE_PUBLIC_PROJECT_COMMIT, runtime);
      await first.coordinator.ensureOpen();
      first.coordinator.updateEditorSql('SELECT kept;');
      storage.denyRemove = true;
      const poisoner = new ChallengeAttemptStore(storage);
      for (let index = 0; index < 4_097; index += 1) {
        poisoner.clear('anonymous', {
          projectId: PROJECT_ID,
          projectPin: {
            kind: 'git-commit',
            commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
          },
          challengeId: `purged-${String(index)}`,
          revision: 1,
          definitionDigest: 'a'.repeat(64),
        });
      }
      storage.denyRemove = false;
      TestBed.resetTestingModule();
      const second = configure(
        'off',
        CHALLENGE_PUBLIC_PROJECT_COMMIT,
        runtime,
        { keepStorage: true },
      );
      await second.coordinator.ensureOpen();
      expect(second.coordinator.phase()).toBe('ready');
      expect(second.coordinator.storageWarning()).toBe(
        CHALLENGE_ATTEMPT_MEMORY_WARNING,
      );
      expect(second.host.sql).toBe('SELECT kept;');
      second.coordinator.updateEditorSql('SELECT kept further;');
      expect(second.coordinator.storageWarning()).toBe(
        CHALLENGE_ATTEMPT_MEMORY_WARNING,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails recoverably on a cloud/local project without inventing a latest revision', async () => {
    const context = configure();
    context.coordinator.setProject({
      storeId: 'local',
      projectId: 'local-project',
      projectApi: 'local',
    });
    await context.coordinator.ensureOpen();
    expect(context.coordinator.phase()).toBe('error');
    expect(context.coordinator.error()).toContain('only GitHub projects');
  });

  it('opens timing=off ready with no recorded solve time', async () => {
    const { coordinator } = await opened('off');
    expect(coordinator.timing()).toBe('off');
    expect(coordinator.started()).toBe(true);
    expect(coordinator.mode()).toBe('untimed');
    expect(coordinator.editorLocked()).toBe(false);
    expect(coordinator.elapsedMillis()).toBe(0);
  });

  it('requires an explicit mode for optional timing and keeps it immutable', async () => {
    const { coordinator } = await opened('optional');
    expect(coordinator.editorLocked()).toBe(true);
    coordinator.startTimed();
    expect(coordinator.mode()).toBe('timed');
    expect(coordinator.editorLocked()).toBe(false);
    coordinator.continueUntimed();
    expect(coordinator.mode()).toBe('timed');
  });

  it('masks the editor for required timing until Start timed', async () => {
    const { coordinator } = await opened('required');
    expect(coordinator.editorLocked()).toBe(true);
    coordinator.continueUntimed();
    expect(coordinator.mode()).toBeUndefined();
    coordinator.startTimed();
    expect(coordinator.mode()).toBe('timed');
    expect(coordinator.editorLocked()).toBe(false);
  });

  it('masks the editor and solving controls while paused, excluding pause reasons as a set', async () => {
    const { coordinator } = await opened('optional');
    coordinator.startTimed();
    coordinator.pauseTimed();
    expect(coordinator.editorLocked()).toBe(true);
    expect(coordinator.pauseReasons()).toContain('manual');
    coordinator.requestHint();
    expect(coordinator.hintsRevealed()).toBe(0);
    coordinator.setStructuredSelection('p', 'f', ['x']);
    expect(coordinator.structuredSelections()).toEqual({});
    coordinator.resumeTimed();
    expect(coordinator.editorLocked()).toBe(false);
    coordinator.requestHint();
    expect(coordinator.hintsRevealed()).toBe(1);
  });

  it('runs exploration without awarding completion and shows rows through the host', async () => {
    const { coordinator, host } = await opened('off');
    coordinator.runExploration('SELECT * FROM customers;');
    await vi.waitFor(() => expect(host.result).toBeDefined());
    expect(coordinator.completed()).toBe(false);
    expect(coordinator.submission()).toBeUndefined();
    const result = host.result as {
      readonly recordset: { readonly rows: readonly unknown[] };
    };
    expect(result.recordset.rows.length).toBeGreaterThan(0);
  });

  it('grades a wrong answer per part with fixture and invariant feedback', async () => {
    const { coordinator } = await opened('off');
    coordinator.updateEditorSql('DELETE FROM customers;');
    await coordinator.submit();
    expect(coordinator.completed()).toBe(false);
    const submission = coordinator.submission();
    expect(submission?.complete).toBe(false);
    expect(submission?.cancelled).toBe(false);
    const feedback = coordinator.feedback()[0];
    expect(feedback.cases.length).toBeGreaterThan(0);
    expect(feedback.cases.some((item) => item.outcome !== 'pass')).toBe(true);
    expect(feedback.cases.some((item) => item.label.length > 0)).toBe(true);
    expect(
      feedback.cases.some((item) => item.invariantId !== undefined),
    ).toBe(true);
  });

  it('publishes only the native attempt identity and real whole-attempt results', async () => {
    const { coordinator, host } = await opened('off');
    await vi.waitFor(() => expect(host.attemptContexts.length).toBeGreaterThan(0));
    const context = host.attemptContexts.at(-1);
    expect(context).toBeDefined();
    if (context === undefined) return;
    expect(context.challengeId).toBe(CHALLENGE_PUBLIC_CHALLENGE_ID);
    expect(context.attemptId.length).toBeGreaterThan(0);
    expect(context.nextSubmissionGeneration).toBe(1);

    coordinator.updateEditorSql('DELETE FROM customers;');
    await coordinator.submit();
    const failed = host.validations.at(-1);
    expect(failed).toMatchObject({
      outcome: 'failed',
      complete: false,
      submissionGeneration: 1,
      attemptId: context.attemptId,
    });

    // Assistance is orthogonal: a hinted, genuinely complete pass still
    // publishes the native whole-attempt verdict.
    coordinator.requestHint();
    const reference = coordinator.referenceFor(
      coordinator.manifest()?.parts[0] as never,
    );
    expect(reference).toBeTruthy();
    coordinator.updateEditorSql(reference ?? '');
    host.sql = reference ?? '';
    await coordinator.submit();
    const passed = host.validations.at(-1);
    expect(passed).toMatchObject({
      outcome: 'passed',
      complete: true,
      assisted: true,
      submissionGeneration: 2,
      attemptId: context.attemptId,
    });
    expect(passed?.definitionDigest).toBe(coordinator.definitionDigest());
  });

  it('never publishes a stale grading against the store-owned attempt adopted on a dead lease', async () => {
    const context = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({
        createWorker: () => new DelayedReplyChallengeWorker(60),
      }),
    );
    await context.coordinator.ensureOpen();
    expect(context.coordinator.phase()).toBe('ready');
    expect(context.coordinator.attemptsHistory().length).toBeGreaterThan(0);
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    expect(reference).toBeTruthy();
    context.coordinator.updateEditorSql(reference ?? '');
    context.host.sql = reference ?? '';
    const validationsBefore = context.host.validations.length;

    const submitted = context.coordinator.submit();
    await vi.waitFor(() => expect(context.coordinator.submitting()).toBe(true));
    // A second cached page replaces the active attempt while grading runs. The
    // first page's lease is now dead and its store write cannot apply.
    const pins = {
      projectId: PROJECT_ID,
      projectPin: {
        kind: 'git-commit' as const,
        commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
      },
      challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
      revision: 1,
      definitionDigest: context.coordinator.definitionDigest() ?? '',
    };
    const store = new ChallengeAttemptStore(sessionStorage);
    const read = store.open('anonymous', pins);
    const now = Date.now();
    const replacement = {
      attemptId: 'attempt-replacement',
      mode: 'untimed' as const,
      started: true,
      timingResumed: false,
      editorSql: '',
      hintsRevealed: 0,
      revealed: false,
      retries: 0,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    expect(
      store.startAttempt('anonymous', pins, read.lease, replacement).applied,
    ).toBe(true);
    await submitted;

    expect(
      context.host.validations.length,
      'a grading that could not be recorded must not be published at all',
    ).toBe(validationsBefore);
    expect(
      context.host.validations.some(
        (validation) => validation.attemptId === replacement.attemptId,
      ),
    ).toBe(false);
    expect(
      context.coordinator
        .attemptsHistory()
        .some((attempt) => attempt.attemptId === replacement.attemptId),
    ).toBe(true);
    expect(context.coordinator.notice()).toContain('attempt changed while grading');
  });

  it('never records a stale grading into an attempt adopted by a mid-grading editor write', async () => {
    const context = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({
        createWorker: () => new DelayedEngineChallengeWorker(60),
      }),
    );
    await context.coordinator.ensureOpen();
    expect(context.coordinator.phase()).toBe('ready');
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    expect(reference).toBeTruthy();
    context.coordinator.updateEditorSql(reference ?? '');
    context.host.sql = reference ?? '';
    const validationsBefore = context.host.validations.length;
    const pins = {
      projectId: PROJECT_ID,
      projectPin: {
        kind: 'git-commit' as const,
        commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
      },
      challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
      revision: 1,
      definitionDigest: context.coordinator.definitionDigest() ?? '',
    };
    const store = new ChallengeAttemptStore(sessionStorage);
    const now = Date.now();
    const replacement = {
      attemptId: 'attempt-replacement-mid-grading',
      mode: 'untimed' as const,
      started: true,
      timingResumed: false,
      editorSql: '',
      hintsRevealed: 0,
      revealed: false,
      retries: 0,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    const submitted = context.coordinator.submit();
    await vi.waitFor(() => expect(context.coordinator.submitting()).toBe(true));
    // A second cached page replaces the active attempt while grading runs.
    expect(
      store.startAttempt(
        'anonymous',
        pins,
        store.open('anonymous', pins).lease,
        replacement,
      ).applied,
    ).toBe(true);
    // The first page is still editable while grading: its keystroke goes
    // through the now-stale lease and adopts the replacement before the reply.
    context.coordinator.updateEditorSql('SELECT 999 AS stale_keystroke;');
    expect(context.coordinator.completed()).toBe(false);
    await submitted;

    const stored = store
      .open('anonymous', pins)
      .state?.attempts.find(
        (attempt) => attempt.attemptId === replacement.attemptId,
      );
    expect(
      stored,
      'the replacement attempt must stay exactly as its owner wrote it',
    ).toEqual(replacement);
    expect(stored?.completed).toBe(false);
    expect(
      context.host.validations.length,
      'a grading that belongs to another attempt must not be published',
    ).toBe(validationsBefore);
    expect(
      context.host.validations.some(
        (validation) => validation.attemptId === replacement.attemptId,
      ),
    ).toBe(false);
    expect(
      context.coordinator
        .attemptsHistory()
        .find((attempt) => attempt.attemptId === replacement.attemptId)
        ?.completed,
    ).toBe(false);
    expect(context.coordinator.completed()).toBe(false);
    expect(context.coordinator.submission()).toBeUndefined();
    expect(context.coordinator.notice()).toContain('attempt changed while grading');
  });

  it('awards completion only from a passing submission and keeps it after reset', async () => {
    const { coordinator, host } = await opened('off');
    const reference = coordinator.referenceFor(
      coordinator.manifest()?.parts[0] as never,
    );
    expect(reference).toBeTruthy();
    coordinator.updateEditorSql(reference ?? '');
    host.sql = reference ?? '';
    await coordinator.submit();
    expect(coordinator.completed()).toBe(true);
    expect(coordinator.completedAttempts()).toHaveLength(1);
    host.confirm = false;
    expect(await coordinator.resetWithConfirmation()).toBe(false);
    expect(host.sql).toBe(reference);
    host.confirm = true;
    expect(await coordinator.resetWithConfirmation()).toBe(true);
    expect(host.sql).toBe('');
    expect(coordinator.completed()).toBe(false);
    expect(coordinator.completedAttempts()).toHaveLength(1);
  });

  it('completes an optional untimed attempt without claiming a frozen or restored solve time', async () => {
    const context = configure(
      'optional',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { panel: true },
    );
    await context.coordinator.ensureOpen();
    context.coordinator.continueUntimed();
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    context.host.sql = reference ?? '';
    context.coordinator.updateEditorSql(reference ?? '');
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(true);
    expect(context.coordinator.mode()).toBe('untimed');
    expect(context.coordinator.frozenSolveMillis()).toBeUndefined();
    const announcement = context.coordinator.announcement() ?? '';
    expect(announcement).toContain('Every required part passed');
    expect(announcement).toContain('untimed');
    expect(announcement).toContain('no solve time');
    expect(announcement).not.toMatch(/frozen|reload/iu);

    const element = await renderPanel();
    const completion = element.querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('Attempt complete');
    expect(completion?.textContent).toContain('untimed');
    expect(completion?.textContent).toContain('no solve time recorded');
    expect(completion?.textContent).not.toMatch(/frozen|reload|restored/iu);
    expect(
      element.querySelector('[data-testid="challenge-timer-digits"]'),
    ).toBeNull();
  });

  it('completes a timing-off attempt without any frozen solve-time claim', async () => {
    const context = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { panel: true },
    );
    await context.coordinator.ensureOpen();
    expect(context.coordinator.mode()).toBe('untimed');
    expect(context.coordinator.started()).toBe(true);
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    context.host.sql = reference ?? '';
    context.coordinator.updateEditorSql(reference ?? '');
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(true);
    expect(context.coordinator.frozenSolveMillis()).toBeUndefined();
    const announcement = context.coordinator.announcement() ?? '';
    expect(announcement).toContain('Every required part passed');
    expect(announcement).toContain('no solve time');
    expect(announcement).not.toMatch(/frozen|reload/iu);

    const element = await renderPanel();
    expect(
      element.querySelector('[data-testid="challenge-solve-frozen"]'),
    ).toBeNull();
    const timing = element.querySelector('[data-testid="challenge-timing"]');
    expect(timing?.textContent).toContain('no solve time is recorded');
    expect(timing?.textContent).not.toMatch(/frozen|reload/iu);
  });

  it('renders a fresh timed zero-duration completion as a frozen 0.0s', async () => {
    const context = configure(
      'required',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { panel: true },
    );
    await context.coordinator.ensureOpen();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      context.coordinator.startTimed();
      const reference = context.coordinator.referenceFor(
        context.coordinator.manifest()?.parts[0] as never,
      );
      context.host.sql = reference ?? '';
      context.coordinator.updateEditorSql(reference ?? '');
      await context.coordinator.submit();
    } finally {
      clock.mockRestore();
    }
    expect(context.coordinator.completed()).toBe(true);
    expect(context.coordinator.frozenSolveMillis()).toBe(0);
    expect(context.coordinator.announcement()).toContain(
      'solve time is frozen',
    );

    const element = await renderPanel();
    const completion = element.querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('0.0s');
    expect(completion?.textContent).toContain('solve time frozen');
    expect(completion?.textContent).not.toMatch(
      /not retained|reload|untimed/iu,
    );
  });

  it('renders the frozen duration of a positive timed completion', async () => {
    const context = configure(
      'required',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { panel: true },
    );
    await context.coordinator.ensureOpen();
    context.coordinator.startTimed();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    context.host.sql = reference ?? '';
    context.coordinator.updateEditorSql(reference ?? '');
    await context.coordinator.submit();
    const frozen = context.coordinator.frozenSolveMillis();
    expect(frozen).toBeGreaterThan(0);
    expect(context.coordinator.completed()).toBe(true);

    const element = await renderPanel();
    const completion = element.querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain(
      `${((frozen ?? 0) / 1000).toFixed(1)}s`,
    );
    expect(completion?.textContent).toContain('solve time frozen');
    expect(completion?.textContent).not.toMatch(
      /not retained|reload|untimed/iu,
    );
  });

  it('keeps assistance flags for an untimed attempt and never completes from Hint/Reveal', async () => {
    const { coordinator } = await opened('optional');
    coordinator.continueUntimed();
    coordinator.requestHint();
    expect(coordinator.hintsRevealed()).toBe(1);
    coordinator.revealReference();
    expect(coordinator.hintsRevealed()).toBe(1);
    expect(coordinator.revealed()).toBe(true);
    expect(coordinator.completed()).toBe(false);
    expect(coordinator.submission()).toBeUndefined();
  });

  it('disposes an exploration copy on cancel with a reset notice and keeps the editor', async () => {
    const { coordinator, host } = await opened('off');
    host.sql = 'SELECT 1;';
    coordinator.runExploration('SELECT 1;');
    coordinator.cancelExploration();
    expect(coordinator.running()).toBe(false);
    expect(coordinator.notice()).toContain('exploration copy was disposed');
    expect(host.sql).toBe('SELECT 1;');
  });

  it('disposes the exploration copy on the worker deadline and requires a reset', async () => {
    const dispose = vi.fn();
    const runtime = {
      createExploration: () => ({
        open: async () => {
          throw new ChallengeRuntimeError(
            'deadline',
            'The fixture exceeded the 10 second challenge limit.',
          );
        },
        run: vi.fn(),
        dispose,
        cancel: vi.fn(),
      }),
      createGradeRunner: vi.fn(),
    } as unknown as ChallengeRuntime;
    const context = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      runtime,
    );
    await context.coordinator.ensureOpen();
    context.host.sql = 'SELECT 1;';
    context.coordinator.runExploration('SELECT 1;');
    await vi.waitFor(() =>
      expect(context.coordinator.notice()).toContain(
        'exploration copy was disposed',
      ),
    );
    expect(context.coordinator.running()).toBe(false);
    expect(dispose).toHaveBeenCalled();
    expect(context.host.sql).toBe('SELECT 1;');
  });

  it('disposes private work and the editor identity on leave, then reopens on re-enter', async () => {
    const { coordinator, host } = await opened('off');
    coordinator.leave();
    expect(host.relinquished).toBe(true);
    expect(coordinator.running()).toBe(false);
    expect(coordinator.phase()).toBe('idle');
    coordinator.reenter();
    await coordinator.ensureOpen();
    expect(coordinator.phase()).toBe('ready');
  });

  it('a route change fences in-flight loads and clears private visible state', async () => {    const { coordinator, host } = await opened('off');
    host.sql = 'SELECT 1;';
    (TestBed.inject(ActivatedRoute).snapshot as { queryParamMap: unknown }).queryParamMap =
      convertToParamMap({ commit: 'b'.repeat(40) });
    coordinator.syncFromRoute();
    expect(coordinator.pin()?.commit).toBe('b'.repeat(40));
    expect(host.result).toBeUndefined();
    expect(['loading', 'ready', 'error', 'idle']).toContain(
      coordinator.phase(),
    );
  });

  it('reload restores a completed attempt without restarting its clock', async () => {
    const { coordinator, host } = await opened('optional');
    coordinator.startTimed();
    const reference = coordinator.referenceFor(
      coordinator.manifest()?.parts[0] as never,
    );
    host.sql = reference ?? '';
    coordinator.updateEditorSql(reference ?? '');
    await coordinator.submit();
    expect(coordinator.completed()).toBe(true);
    expect(coordinator.elapsedMillis()).toBeGreaterThanOrEqual(0);
    // A completed result is not an editable/running draft.
    coordinator.updateEditorSql('SELECT * FROM customers;');
    expect(coordinator.sqlDrafts()['delete-duplicates']).toBe(reference);
    // A fresh page instance reads the same bounded session state.
    TestBed.resetTestingModule();
    const second = configure(
      'optional',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { keepStorage: true, panel: true },
    );
    await second.coordinator.ensureOpen();
    expect(second.host.sql).toBe(reference);
    expect(second.coordinator.mode()).toBe('timed');
    expect(second.coordinator.timingResumed()).toBe(false);
    expect(second.coordinator.completed()).toBe(true);
    expect(second.coordinator.frozenSolveMillis()).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(second.coordinator.elapsedMillis()).toBe(0);

    const element = await renderPanel();
    const completion = element.querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('Attempt complete');
    expect(completion?.textContent).toContain('not retained');
    expect(completion?.textContent).not.toMatch(/0\.0s|untimed/iu);
  });

  it('isolates persisted attempts by identity so a sign-out cannot restore private SQL', async () => {
    const { coordinator, host } = await opened('optional');
    coordinator.continueUntimed();
    host.sql = 'SELECT 42;';
    coordinator.updateEditorSql(host.sql);
    coordinator.setIdentity('user:alice');
    await coordinator.ensureOpen();
    expect(host.sql).toBe('');
    host.sql = 'SELECT private;';
    coordinator.updateEditorSql('SELECT private;');
    coordinator.setIdentity('anonymous');
    await coordinator.ensureOpen();
    expect(host.sql).not.toContain('private');
  });

  it('fences an identity change during the initial asset load and clears the old visible state', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      await gate;
      return inner(request);
    });
    const { coordinator, host } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    const opening = coordinator.ensureOpen();
    expect(coordinator.phase()).toBe('loading');
    host.result = { stale: true };
    coordinator.setIdentity('user:alice');
    expect(coordinator.phase()).toBe('loading');
    expect(host.sql).toBe('');
    expect(host.result).toBeUndefined();
    release?.();
    await opening;
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.identity()).toBe('user:alice');
    expect(coordinator.manifest()).toBeDefined();
    expect(host.result).toBeUndefined();
    expect(host.sql).toBe('');
  });

  it('fences a true A->B->A identity load so only the newest generation can restore state', async () => {
    const gates: Array<() => void> = [];
    let manifestReads = 0;
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (request.path.endsWith('/1.json')) {
        manifestReads += 1;
        await new Promise<void>((resolve) => gates.push(resolve));
      }
      return inner(request);
    });
    const { coordinator, host } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader },
    );
    const first = coordinator.ensureOpen();
    // A genuine A->B->A: the third context has the same identity as the first
    // but a newer epoch, so it must not be mistaken for the first inflight open.
    coordinator.setIdentity('user:b');
    coordinator.setIdentity('anonymous');
    // The explicit ensureOpen joins the already in-flight anonymous load, so
    // the two identity changes are the only loads that add a read: 3 total.
    await vi.waitFor(() => expect(gates).toHaveLength(3));
    expect(manifestReads).toBe(3);
    // Release the oldest and the middle loads first: neither may win, even
    // though the middle identity (user:b) differs from both A contexts.
    gates[0]?.();
    gates[1]?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(coordinator.identity()).toBe('anonymous');
    expect(
      coordinator.phase(),
      'only the newest A-context load may leave loading',
    ).toBe('loading');
    gates[2]?.();
    await first;
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.identity()).toBe('anonymous');
    expect(manifestReads).toBe(3);
    expect(host.result).toBeUndefined();
  });

  it('clears a private attempt on a same-uid credential replacement, forget or rejection', async () => {
    const seedToken = (): void => {
      sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, 'gho_a');
      sessionStorage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, 'firebase-1');
    };
    const mutations: readonly (readonly [string, () => void])[] = [
      [
        'replacement/reconnect',
        () => {
          rememberGithubUserToken('gho_b', 'firebase-1');
        },
      ],
      ['explicit forget', () => forgetGithubUserToken()],
      ['rejection', () => rejectGithubUserToken('gho_a')],
    ];
    try {
      for (const [label, mutate] of mutations) {
        const { coordinator, host } = await opened('off');
        seedToken();
        coordinator.setIdentity('user:firebase-1');
        await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
        host.sql = 'SELECT private;';
        coordinator.updateEditorSql(host.sql);
        host.result = { private: true };
        expect(coordinator.sqlDrafts()['delete-duplicates']).toBe(
          'SELECT private;',
        );

        mutate();

        // The app identity is unchanged, but the old source's visible state is
        // gone synchronously: editor, results, answers, assistance, completion.
        expect(host.sql, label).toBe('');
        expect(host.result, label).toBeUndefined();
        expect(coordinator.completed(), label).toBe(false);
        expect(coordinator.hintsRevealed(), label).toBe(0);
        expect(coordinator.revealed(), label).toBe(false);
        expect(coordinator.submission(), label).toBeUndefined();
        expect(coordinator.sqlDrafts(), label).toEqual({});
        expect(coordinator.identity(), label).toBe('user:firebase-1');
        expect(coordinator.running(), label).toBe(false);
        expect(host.running, label).toBe(false);

        await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
        expect(host.sql).toBe('');
        expect(
          coordinator
            .attemptsHistory()
            .every((attempt) => !attempt.editorSql.includes('private')),
        ).toBe(true);
        TestBed.resetTestingModule();
        sessionStorage.clear();
        resetGithubTokenRejection();
      }
    } finally {
      sessionStorage.clear();
      resetGithubTokenRejection();
    }
  });

  it('fences a same-uid credential change during the initial load, before pins exist', async () => {
    sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, 'gho_a');
    sessionStorage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, 'firebase-1');
    const gates: Array<() => void> = [];
    const reader = binaryReader('off');
    const inner = reader.read.getMockImplementation();
    if (inner === undefined) throw new Error('reader mock is missing');
    reader.read.mockImplementation(async (request) => {
      if (request.path.endsWith('/1.json')) {
        await new Promise<void>((resolve) => gates.push(resolve));
      }
      return inner(request);
    });
    const { coordinator, host } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      new ChallengeRuntime({ createWorker: () => new InProcessChallengeWorker() }),
      { reader, keepStorage: true },
    );
    coordinator.setIdentity('user:firebase-1');
    await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
    expect(coordinator.phase()).toBe('loading');
    expect(coordinator.pin()).toBeDefined();
    host.result = { stale: true };
    rememberGithubUserToken('gho_b', 'firebase-1');
    expect(coordinator.phase()).toBe('loading');
    expect(host.result).toBeUndefined();
    expect(host.sql).toBe('');
    // Release every fenced load in order until the replacement authority's
    // load is the one that becomes ready.
    await vi.waitFor(() => {
      while (gates.length > 0) gates.shift()?.();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.identity()).toBe('user:firebase-1');
    expect(host.result).toBeUndefined();
    expect(host.sql).toBe('');
  });

  it('ignores an exploration answer that arrives after a same-uid credential change', async () => {
    const base = new ChallengeRuntime({
      createWorker: () => new InProcessChallengeWorker(),
    });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = {
      createExploration: (operation: 'read' | 'write') => {
        const inner = base.createExploration(operation);
        return {
          open: inner.open.bind(inner),
          dispose: inner.dispose.bind(inner),
          run: async (sql: string) => {
            await gate;
            return inner.run(sql);
          },
        };
      },
      createGradeRunner: base.createGradeRunner.bind(base),
    } as unknown as ChallengeRuntime;
    const { coordinator, host } = configure(
      'off',
      CHALLENGE_PUBLIC_PROJECT_COMMIT,
      runtime,
    );
    await coordinator.ensureOpen();
    coordinator.setIdentity('user:firebase-1');
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, 'gho_a');
    sessionStorage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, 'firebase-1');
    coordinator.runExploration('SELECT private;');
    expect(host.running).toBe(true);
    rememberGithubUserToken('gho_b', 'firebase-1');
    expect(host.running).toBe(false);
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(host.result).toBeUndefined();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(host.result).toBeUndefined();
  });

  it('preserves a valid attempt across valid->invalid->same-valid route changes', async () => {
    const { coordinator, host } = await opened('off');
    coordinator.updateEditorSql('SELECT * FROM customers;');
    host.sql = 'SELECT * FROM customers;';
    const route = TestBed.inject(ActivatedRoute);
    const snapshot = route.snapshot as {
      queryParamMap: unknown;
      paramMap: unknown;
      data: unknown;
    };
    snapshot.data = { challenge: true };
    snapshot.paramMap = convertToParamMap({
      challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
      revision: 'not-a-revision',
    });
    coordinator.syncFromRoute();
    expect(coordinator.phase()).toBe('error');
    expect(coordinator.error()).toContain('immutable revision');
    expect(coordinator.pin()).toBeUndefined();
    expect(coordinator.editorId()).toBe('');
    // A project emission or Ionic re-entry must not reopen the old challenge.
    coordinator.setProject(PROJECT_REF);
    coordinator.reenter();
    await coordinator.ensureOpen();
    expect(coordinator.pin()).toBeUndefined();
    expect(coordinator.phase()).toBe('error');
    expect(host.relinquished).toBe(true);
    // Restoring the same valid address reopens it.
    snapshot.paramMap = convertToParamMap({
      challengeId: CHALLENGE_PUBLIC_CHALLENGE_ID,
      revision: '1',
    });
    snapshot.queryParamMap = convertToParamMap({
      commit: CHALLENGE_PUBLIC_PROJECT_COMMIT,
    });
    coordinator.syncFromRoute();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.pin()?.revision).toBe(1);
  });

  it('pauses grading out of the solve time and freezes a successful attempt once', async () => {
    const base = new ChallengeRuntime({
      createWorker: () => new InProcessChallengeWorker(),
    });
    const runtime = {
      createExploration: (operation: 'read' | 'write') =>
        base.createExploration(operation),
      createGradeRunner: (operation: 'read' | 'write') => {
        const runner = base.createGradeRunner(operation);
        return {
          grade: async (
            cases: Parameters<typeof runner.grade>[0],
            options: Parameters<typeof runner.grade>[1],
          ) => {
            await new Promise((resolve) => setTimeout(resolve, 300));
            return runner.grade(cases, options);
          },
          cancel: () => runner.cancel(),
        } as typeof runner;
      },
    } as unknown as ChallengeRuntime;
    const context = configure('optional', CHALLENGE_PUBLIC_PROJECT_COMMIT, runtime);
    await context.coordinator.ensureOpen();
    context.coordinator.startTimed();
    const reference = context.coordinator.referenceFor(
      context.coordinator.manifest()?.parts[0] as never,
    );
    context.coordinator.updateEditorSql(reference ?? '');
    context.host.sql = reference ?? '';
    const before = context.coordinator.elapsedMillis();
    await context.coordinator.submit();
    expect(context.coordinator.completed()).toBe(true);
    const frozen = context.coordinator.elapsedMillis();
    // The 300 ms grading pass is excluded from the solve time.
    expect(frozen - before).toBeLessThan(150);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(context.coordinator.elapsedMillis()).toBe(frozen);
    // A completed result and its frozen time survive a failed reset.
    expect(await context.coordinator.reset(false)).toBe(false);
    expect(context.coordinator.completed()).toBe(true);
    expect(context.coordinator.elapsedMillis()).toBe(frozen);
    // Reset starts a new attempt; the old completion stays in history and a new
    // clock starts from zero.
    context.host.confirm = true;
    context.coordinator.updateEditorSql('SELECT 1;');
    expect(await context.coordinator.resetWithConfirmation()).toBe(true);
    expect(context.coordinator.completed()).toBe(false);
    expect(context.coordinator.elapsedMillis()).toBe(0);
    expect(context.coordinator.completedAttempts()).toHaveLength(1);
  });

  it('keeps per-part SQL drafts in the one editor and sends each part independently', () => {
    const manifest = {
      parts: [
        { id: 'first', answerKind: 'sql', title: 'First', required: true },
        { id: 'second', answerKind: 'sql', title: 'Second', required: true },
      ],
    } as unknown as Parameters<typeof challengePartAnswers>[0];
    const answers = challengePartAnswers(
      manifest,
      { first: 'SELECT 1;', second: 'SELECT 2;' },
      {},
      {},
      {},
    );
    expect(answers).toEqual([
      { partId: 'first', answerKind: 'sql', sql: 'SELECT 1;' },
      { partId: 'second', answerKind: 'sql', sql: 'SELECT 2;' },
    ]);
  });

  it('sends the learner expectation, never the manifest oracle, for a Check part', () => {
    const manifest = {
      parts: [
        {
          id: 'check-rows',
          answerKind: 'check-definition',
          title: 'Check',
          required: true,
          checkDefinition: {
            queryIds: ['query-a'],
            expectation: {
              id: 'oracle',
              scope: 'set',
              kind: 'row-count',
              severity: 'error',
              expected: { type: 'integer', value: '3' },
            },
            cases: [],
          },
        },
      ],
    } as unknown as Parameters<typeof challengePartAnswers>[0];
    const blank = challengePartAnswers(manifest, {}, {}, { 'check-rows': 'query-a' }, {});
    expect(blank[0]).toMatchObject({
      answerKind: 'check-definition',
      queryId: 'query-a',
      expectation: emptyExpectation('check-rows'),
    });
    expect(blank[0]).not.toMatchObject({ expectation: { expected: { value: '3' } } });
    const typed = challengePartAnswers(
      manifest,
      {},
      {},
      { 'check-rows': 'query-a' },
      {
        'check-rows': {
          id: 'check-rows-check',
          scope: 'set',
          kind: 'row-count',
          severity: 'warning',
          expected: { type: 'integer', value: '2' },
        },
      },
    );
    expect(typed[0]).toMatchObject({
      expectation: { scope: 'set', kind: 'row-count', expected: { value: '2' } },
    });
  });

  it('carries bounded row examples from grading into per-part feedback', () => {
    const feedback = challengePartFeedback(
      {
        fixtureSuite: { fixtures: [{ id: 'f', label: 'Fixture F' }] },
        parts: [{ id: 'p', title: 'Part', required: true, answerKind: 'sql' }],
      } as never,
      {
        complete: false,
        cancelled: false,
        definitionDigest: 'd',
        parts: [
          {
            partId: 'p',
            answerKind: 'sql',
            required: true,
            outcome: 'fail',
            executionStatus: 'completed',
          },
        ],
        details: [
          {
            partId: 'p',
            answerKind: 'sql',
            result: {
              outcome: 'fail',
              executionStatus: 'completed',
              cases: [
                {
                  fixture: 'f',
                  outcome: 'fail',
                  executionStatus: 'completed',
                  problem: 'row-content',
                  missing: 1,
                  unexpected: 1,
                  examples: ['missing: [1, "a"]', 'unexpected: [2, "b"]'],
                },
              ],
            },
          },
        ],
        blockingParts: ['p'],
        errors: [],
      } as never,
    );
    expect(feedback[0].cases[0].examples).toEqual([
      'missing: [1, "a"]',
      'unexpected: [2, "b"]',
    ]);
  });
});

describe('challenge result presentation adapter', () => {
  it('maps typed bigint/string/null values into the existing result union', () => {
    const result = challengeResultAsFederated(
      {
        columns: ['id', 'email', 'missing'],
        columnStorage: ['integer', 'string', 'null'],
        rows: [[2n, 'a@example.com', null]],
        changes: 0,
        memoryBytes: 1,
      },
      {
        challengeId: 'c',
        revision: 1,
        fixtureId: 'f',
        fixtureLabel: 'Fixture F',
        fixtureSha256: 'a'.repeat(64),
        observedAt: '2026-10-25T00:00:00.000Z',
      },
    );
    expect(result.recordset.rows[0]).toEqual([
      { type: 'integer', value: '2' },
      { type: 'string', value: 'a@example.com' },
      { type: 'null', value: null },
    ]);
    expect(result.provenance.mode).toBe('snapshot');
    expect(result.browserExecution?.runtime).toBe('sqlite-fixture');
    expect('commitSuccessfulResult' in result).toBe(false);
  });

  it('bounds feedback messages and includes fixture labels', () => {
    const feedback = challengePartFeedback(
      {
        fixtureSuite: { fixtures: [{ id: 'f', label: 'Fixture F' }] },
        parts: [
          { id: 'p', title: 'Part', required: true, answerKind: 'sql' },
        ],
      } as never,
      {
        complete: false,
        cancelled: false,
        definitionDigest: 'd',
        parts: [
          {
            partId: 'p',
            answerKind: 'sql',
            required: true,
            outcome: 'fail',
            executionStatus: 'completed',
          },
        ],
        details: [
          {
            partId: 'p',
            answerKind: 'sql',
            result: {
              outcome: 'fail',
              executionStatus: 'completed',
              cases: [
                {
                  fixture: 'f',
                  outcome: 'fail',
                  executionStatus: 'completed',
                  problem: 'final-state',
                  message: 'x'.repeat(1_000),
                },
              ],
            },
          },
        ],
        blockingParts: ['p'],
        errors: [],
      } as never,
    );
    expect(feedback[0].cases[0].label).toBe('Fixture F');
    expect(feedback[0].cases[0].message?.length).toBeLessThanOrEqual(601);
  });

  it('keeps a real 20-attempt eviction notice visible across a later edit and Reset', async () => {
    const { coordinator } = await opened('off');
    const notice = await evictRetainedAttempts(coordinator);
    expect(coordinator.attemptsHistory()).toHaveLength(20);

    // A successful write after the eviction must not describe the already-removed attempts as present.
    coordinator.updateEditorSql('-- later edit\nSELECT 1;');
    expect(coordinator.evictionNotice()).toBe(notice);

    // Reset is also a later successful write; it adds an attempt (and evicts again) but cannot
    // un-remove the attempts the learner was told about.
    expect(await coordinator.reset(true)).toBe(true);
    expect(coordinator.attemptsHistory()).toHaveLength(20);
    expect(coordinator.evictionNotice()).toBe(notice);
  });

  it('clears a real eviction notice when the project context changes', async () => {
    const { coordinator } = await opened('off');
    await evictRetainedAttempts(coordinator);

    coordinator.setProject({
      ...PROJECT_REF,
      projectId: 'datatug-demo-project@datatug@demo-project-2',
    });
    // The teardown itself drops the previous project's notice.
    expect(coordinator.evictionNotice()).toBeUndefined();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    // The new context owns only the attempt it just opened. A later write may
    // issue a fresh notice because the tab-wide 20-attempt bound then trims the
    // abandoned project's history, but that is not the stale project's notice.
    expect(coordinator.attemptsHistory()).toHaveLength(1);
  });

  it('clears a real eviction notice when the challenge address changes', async () => {
    const { coordinator } = await opened('off');
    await evictRetainedAttempts(coordinator);

    const snapshot = TestBed.inject(ActivatedRoute).snapshot as {
      paramMap: unknown;
    };
    snapshot.paramMap = convertToParamMap({
      challengeId: 'another-challenge',
      revision: '1',
    });
    coordinator.syncFromRoute();
    expect(coordinator.pin()?.challengeId).toBe('another-challenge');
    expect(coordinator.evictionNotice()).toBeUndefined();
    // The replacement address genuinely failed to load; no notice from the old
    // challenge's evicted history may sit above that fresh state.
    await vi.waitFor(() => expect(coordinator.phase()).toBe('error'));
    expect(coordinator.evictionNotice()).toBeUndefined();
  });

  it('clears a real eviction notice on same-uid credential authority invalidation', async () => {
    try {
      const { coordinator, host } = await opened('off');
      coordinator.setIdentity('user:firebase-1');
      await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
      await evictRetainedAttempts(coordinator);

      rememberGithubUserToken('gho_b', 'firebase-1');
      expect(coordinator.identity()).toBe('user:firebase-1');
      expect(coordinator.evictionNotice()).toBeUndefined();
      expect(coordinator.notice()).toContain('GitHub connection changed');
      expect(host.sql).toBe('');

      await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
      expect(coordinator.evictionNotice()).toBeUndefined();
      expect(coordinator.attemptsHistory()).toHaveLength(1);
    } finally {
      sessionStorage.clear();
      resetGithubTokenRejection();
    }
  });
});

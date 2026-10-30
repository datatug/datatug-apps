import { TestBed } from '@angular/core/testing';
import { Observable, of } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import {
  GithubBinaryAssetError,
  GithubProjectBinaryReaderService,
  type IGithubBinaryAssetRequest,
} from '../services/repo/github/github-project-binary-reader.service';
import {
  GithubProjectReaderService,
  type IGithubReadInfo,
} from '../services/repo/github/github-project-reader.service';
import { GITHUB_AUTHORITY_CHANGED_EVENT } from '../services/repo/github/github-user-token';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import { sha256Hex } from './walkthrough-digest';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import { parseWalkthroughNarrativeSidecar } from './walkthrough-narrative';
import { parseWalkthroughMessageCatalogue } from './walkthrough-catalogue';

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);
const PROJECT: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo@datatug',
};
const DECLARATION_PATH = 'walkthroughs/demo/walkthrough.json';
const PACKAGE_PATH = 'training/package.json';
const SIDECAR_PATH = 'walkthroughs/demo/narrative.json';
const CATALOGUE_PATH = 'walkthroughs/demo/messages.en.json';
const PHOTO_PATH = 'training/photo.png';
const PHOTO_BYTES = new Uint8Array([1, 2, 3, 4, 5]);

const encoder = new TextEncoder();

function encode(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

interface PackageAssetFixture {
  readonly id: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly path: string;
  readonly content: Uint8Array;
  /** A deliberately advertised length that can disagree with `content`. */
  readonly declaredBytes?: number;
}

interface SidecarAssetFixture {
  readonly id: string;
  readonly mediaType: string;
  readonly path: string;
  readonly content: Uint8Array;
}

interface FixtureOptions {
  readonly assets?: readonly PackageAssetFixture[];
  readonly extraSidecarAssets?: readonly SidecarAssetFixture[];
  readonly extraEvents?: readonly Record<string, unknown>[];
  /** The first step target; defaults to a plain query step. */
  readonly stepKind?: 'standard' | 'challenge' | 'training-case';
  /** The Case ID a training-case step declares. */
  readonly caseId?: string;
  readonly cases?: readonly Record<string, unknown>[];
  readonly incidents?: readonly Record<string, unknown>[];
  readonly fictionalActors?: readonly Record<string, unknown>[];
}

interface TrainingFixture {
  readonly files: Map<string, Uint8Array>;
  readonly declarationBytes: Uint8Array;
  readonly sidecarBytes: Uint8Array;
  readonly catalogueBytes: Uint8Array;
}

function textAsset(index: number): PackageAssetFixture {
  return {
    id: `evidence-${index}`,
    kind: 'evidence-text',
    mediaType: 'text/plain',
    path: `training/evidence-${index}.txt`,
    content: encoder.encode(`Evidence ${index}`),
  };
}

function buildFixture(options: FixtureOptions = {}): TrainingFixture {
  const assets = options.assets ?? [textAsset(1)];
  const catalogueBytes = encode({
    schemaVersion: 1,
    locale: 'en',
    messages: {
      'retry.explanation': 'Repeated requests need one idempotency key.',
    },
  });
  const sidecarAssets: SidecarAssetFixture[] = [
    {
      id: 'photo',
      mediaType: 'image/png',
      path: PHOTO_PATH,
      content: PHOTO_BYTES,
    },
    ...(options.extraSidecarAssets ?? []),
  ];
  const events = [
    {
      id: 'hello',
      chapterId: 'retry',
      type: 'chat.message',
      payload: {
        actorId: 'guide',
        messageKey: 'retry.explanation',
        attachmentIds: ['photo'],
      },
    },
    ...(options.extraEvents ?? []),
  ];
  const segment = {
    id: 'discussion',
    chapterId: 'retry',
    stepId: 'discuss',
    eventIds: events.map((event) => event['id']),
    prerequisiteContextEventIds: [],
  };
  const sidecar = {
    schemaVersion: 1,
    scenarioId: 'training-demo',
    revision: 1,
    locale: 'en',
    fallbackLocale: 'en',
    messageCatalogues: [
      {
        locale: 'en',
        path: CATALOGUE_PATH,
        sha256: sha256Hex(catalogueBytes),
        bytes: catalogueBytes.byteLength,
      },
    ],
    chapterRefs: ['retry'],
    actors: [{ id: 'guide', name: 'Guide' }],
    assets: sidecarAssets.map((asset) => ({
      id: asset.id,
      mediaType: asset.mediaType,
      path: asset.path,
      sha256: sha256Hex(asset.content),
      bytes: asset.content.byteLength,
    })),
    segments: [segment],
    events,
  };
  const sidecarBytes = encode(sidecar);
  const index = {
    schema: 'datatug-training-package/1',
    id: 'training-demo',
    revision: 1,
    assets: assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      mediaType: asset.mediaType,
      path: asset.path,
      sha256: sha256Hex(asset.content),
      bytes: asset.declaredBytes ?? asset.content.byteLength,
    })),
    fictionalActors: options.fictionalActors ?? [],
    sources: [],
    cases: options.cases ?? [],
    incidents: options.incidents ?? [],
    checks: [],
    queries: [],
    challenges: [],
    proposals: [],
    presentationTargets: [],
  };
  const indexBytes = encode(index);
  const packageReference = {
    id: 'training-demo',
    revision: 1,
    path: PACKAGE_PATH,
    sha256: sha256Hex(indexBytes),
    bytes: indexBytes.byteLength,
  };
  const firstStep =
    options.stepKind === 'challenge'
      ? {
          id: 'solve',
          kind: 'challenge',
          title: 'Solve the incident',
          why: 'Validate the challenge.',
          target: {
            kind: 'challenge',
            challengeId: 'missing-challenge',
            revision: 1,
          },
          done: {
            kind: 'challenge-passed',
            checkpoints: [{ id: 'result', completion: 'whole-challenge' }],
          },
        }
      : options.stepKind === 'training-case'
        ? {
            id: 'solve',
            kind: 'standard',
            title: 'Open the case',
            why: 'Work the training case.',
            target: {
              kind: 'training-case',
              manifestCaseId: options.caseId ?? 'missing-case',
              trainingPackage: packageReference,
            },
            done: { kind: 'acknowledged' },
          }
        : {
            id: 'look',
            kind: 'standard',
            title: 'Look at requests',
            why: 'Find the repeated request.',
            target: { kind: 'query', queryId: 'recent-requests' },
            done: { kind: 'query-run', minRows: 1 },
          };
  const declarationBytes = encode({
    schema: 'datatug-walkthrough/2',
    id: 'demo',
    version: 1,
    title: 'Retry investigation',
    trainingPackage: packageReference,
    narrative: {
      path: SIDECAR_PATH,
      sha256: sha256Hex(sidecarBytes),
      bytes: sidecarBytes.byteLength,
    },
    chapters: [
      {
        id: 'retry',
        title: 'Inspect retries',
        why: 'Find repeated requests.',
        steps: [
          firstStep,
          {
            id: 'discuss',
            kind: 'scripted-dialogue',
            segmentId: 'discussion',
            title: 'Discuss',
            why: 'Explain the result.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
          },
        ],
      },
    ],
  });

  // Keep the fixture itself honest: it is a real /2 declaration and sidecar.
  const parsed = parseWalkthroughTrainingDeclaration('demo', declarationBytes);
  if (!parsed.accepted) {
    throw new Error(`fixture declaration refused: ${JSON.stringify(parsed.issues)}`);
  }
  const parsedSidecar = parseWalkthroughNarrativeSidecar(sidecarBytes);
  if (!parsedSidecar.accepted) {
    throw new Error(`fixture sidecar refused: ${JSON.stringify(parsedSidecar.issues)}`);
  }
  const parsedCatalogue = parseWalkthroughMessageCatalogue(catalogueBytes);
  if (!parsedCatalogue.accepted) {
    throw new Error(
      `fixture catalogue refused: ${JSON.stringify(parsedCatalogue.issues)}`,
    );
  }

  const files = new Map<string, Uint8Array>([
    [DECLARATION_PATH, declarationBytes],
    [PACKAGE_PATH, indexBytes],
    [SIDECAR_PATH, sidecarBytes],
    [CATALOGUE_PATH, catalogueBytes],
  ]);
  for (const asset of assets) files.set(asset.path, asset.content);
  for (const asset of sidecarAssets) files.set(asset.path, asset.content);

  return { files, declarationBytes, sidecarBytes, catalogueBytes };
}

function tamper(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[0] = (copy[0] ?? 0) ^ 1;
  return copy;
}

/** True when a retained value still holds a raw byte buffer anywhere. */
function containsBytes(value: unknown, seen = new Set<unknown>()): boolean {
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) return true;
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => containsBytes(item, seen));
  if (value instanceof Map) {
    return [...value.entries()].some(
      ([key, item]) => containsBytes(key, seen) || containsBytes(item, seen),
    );
  }
  return Object.values(value).some((item) => containsBytes(item, seen));
}

function info(overrides: Partial<IGithubReadInfo> = {}): IGithubReadInfo {
  return {
    org: 'datatug',
    repo: 'demo',
    state: 'resolved',
    commit: COMMIT_A,
    fromMirror: false,
    mayBeStale: false,
    ...overrides,
  };
}

describe('WalkthroughSourceReaderService training source read', () => {
  const readInfo = vi.fn<(projectId: string) => Observable<IGithubReadInfo>>();
  const binaryRead = vi.fn<
    (
      request: IGithubBinaryAssetRequest,
    ) => Promise<{ bytes: Uint8Array; source: { host: string } }>
  >();
  let files = new Map<string, Uint8Array>();
  let activeReads = 0;
  let maxActiveReads = 0;
  let afterRead:
    | ((request: IGithubBinaryAssetRequest, bytes: Uint8Array) => void)
    | undefined;

  function service(): WalkthroughSourceReaderService {
    return TestBed.inject(WalkthroughSourceReaderService);
  }

  function serve(fixture: TrainingFixture): void {
    files = fixture.files;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    activeReads = 0;
    maxActiveReads = 0;
    afterRead = undefined;
    files = new Map();
    readInfo.mockReturnValue(of(info()));
    binaryRead.mockImplementation(async (request) => {
      activeReads += 1;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      try {
        if (request.signal?.aborted) {
          throw new GithubBinaryAssetError('cancelled', 'cancelled');
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
        if (request.signal?.aborted) {
          throw new GithubBinaryAssetError('cancelled', 'cancelled');
        }
        const bytes = files.get(request.path);
        if (bytes === undefined) {
          throw new GithubBinaryAssetError('not-found', 'not found');
        }
        const limit = request.maxBytes ?? 4 * 1024 * 1024;
        if (bytes.byteLength > limit) {
          throw new GithubBinaryAssetError('too-large', 'too large', undefined, limit);
        }
        afterRead?.(request, bytes);
        return { bytes, source: { host: 'raw.githubusercontent.com' } };
      } finally {
        activeReads -= 1;
      }
    });
    TestBed.configureTestingModule({
      providers: [
        WalkthroughSourceReaderService,
        { provide: GithubProjectReaderService, useValue: { readInfo } },
        {
          provide: GithubProjectBinaryReaderService,
          useValue: { read: binaryRead },
        },
      ],
    });
  });

  it('loads one real /2 declaration, index, sidecar, catalogue and assets at one commit', async () => {
    const fixture = buildFixture();
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.commit).toBe(COMMIT_A);
    expect(result.declaringProject).toEqual(PROJECT);
    expect(result.walkthroughId).toBe('demo');
    expect(result.declarationSha256).toBe(sha256Hex(fixture.declarationBytes));
    expect(result.packageId).toBe('training-demo');
    expect(result.packageRevision).toBe('1');
    expect(result.training.declaration.schema).toBe('datatug-walkthrough/2');
    expect(result.training.trainingPackage.path).toBe(PACKAGE_PATH);
    expect(result.narrative.events.map((event) => event.id)).toEqual(['hello']);
    expect(result.narrative.events[0]?.message?.text).toBe(
      'Repeated requests need one idempotency key.',
    );
    expect(result.narrative.textBytes).toBe(
      String(
        fixture.sidecarBytes.byteLength +
          fixture.catalogueBytes.byteLength +
          encoder.encode('Evidence 1').byteLength,
      ),
    );
    expect(result.packageProjection).toMatchObject({
      id: 'training-demo',
      revision: '1',
    });

    const requests = binaryRead.mock.calls.map(([request]) => request);
    expect(requests.filter((request) => request.path === DECLARATION_PATH)).toHaveLength(1);
    expect(requests.filter((request) => request.path === PACKAGE_PATH)).toHaveLength(1);
    expect(requests.filter((request) => request.path === SIDECAR_PATH)).toHaveLength(1);
    expect(requests.filter((request) => request.path === CATALOGUE_PATH)).toHaveLength(1);
    expect(requests.filter((request) => request.path === PHOTO_PATH)).toHaveLength(1);
    expect(requests.every((request) => request.commit === COMMIT_A)).toBe(true);
    expect(
      requests.every(
        (request) =>
          request.projectId === `demo@datatug@datatug@${COMMIT_A}`,
      ),
    ).toBe(true);
    expect(maxActiveReads).toBeLessThanOrEqual(2);
    const assetRequests = requests.filter(
      (request) => request.path !== DECLARATION_PATH,
    );
    expect(assetRequests.length).toBeGreaterThan(0);
    expect(assetRequests.every((request) => request.cache === 'no-store')).toBe(true);
    expect(readInfo).toHaveBeenCalledTimes(1);
  });

  it('retains the existing typed admitted package for the Case view and no raw fixture bytes', async () => {
    const records = encode({
      columns: [
        { name: 'attempt', type: 'integer' },
        { name: 'ok', type: 'boolean' },
        { name: 'note', type: 'null' },
      ],
      rows: [
        [
          { type: 'integer', value: '9007199254740993' },
          { type: 'boolean', value: true },
          { type: 'null', value: null },
        ],
      ],
    });
    const log = encoder.encode(
      '{"id":"line-1","at":"2026-01-02T03:04:05Z","actorId":"guide","kind":"order-seen","message":"First retry."}\n',
    );
    const fixture = buildFixture({
      stepKind: 'training-case',
      caseId: 'retry-case',
      fictionalActors: [{ id: 'guide', name: 'Guide' }],
      assets: [
        textAsset(1),
        {
          id: 'orders-records',
          kind: 'evidence-records',
          mediaType: 'application/json',
          path: 'training/orders.json',
          content: records,
        },
        {
          id: 'ops-log',
          kind: 'evidence-log',
          mediaType: 'application/x-ndjson',
          path: 'training/ops.ndjson',
          content: log,
        },
      ],
      incidents: [
        {
          id: 'retry-incident',
          title: 'Retry storm',
          description: 'Fictional retry storm.',
          status: 'investigating',
          evidenceIds: ['ops-log'],
        },
      ],
      cases: [
        {
          id: 'retry-case',
          title: 'Retry case',
          status: 'active',
          context: {},
          incidentIds: ['retry-incident'],
          evidenceIds: ['evidence-1', 'orders-records', 'ops-log'],
          findings: [
            {
              id: 'first-finding',
              text: 'Retries cluster by status.',
              status: 'hypothesis',
              evidenceRefs: ['orders-records'],
            },
          ],
          timeline: [
            {
              id: 'log-seen',
              at: '2026-01-02T03:04:05Z',
              actorId: 'guide',
              type: 'evidence-revealed',
              ref: { kind: 'evidence', id: 'ops-log' },
            },
          ],
        },
      ],
    });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.training.cases).toEqual(['retry-case']);
    expect(result.admittedPackage.id).toBe('training-demo');
    expect(result.admittedPackage.cases.map((item) => item.id)).toEqual([
      'retry-case',
    ]);
    expect(
      result.admittedPackage.assets.find(
        (asset) => asset.id === 'orders-records',
      )?.records?.rows[0]?.[0],
    ).toMatchObject({ type: 'integer', str: '9007199254740993' });
    expect(
      result.admittedPackage.assets.find((asset) => asset.id === 'ops-log')
        ?.log?.[0],
    ).toMatchObject({ actorId: 'guide', message: 'First retry.' });
    expect(result.packageProjection).toMatchObject({
      id: 'training-demo',
      revision: '1',
    });
    expect(containsBytes(result.admittedPackage)).toBe(false);
  });

  it('refuses a /1 declaration instead of silently reading it as /2', async () => {
    const fixture = buildFixture();
    serve(fixture);
    files.set(
      DECLARATION_PATH,
      encoder.encode('{"schema":"datatug-walkthrough/1"}'),
    );

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'not-training' });
    expect(binaryRead).toHaveBeenCalledTimes(1);
    expect(binaryRead.mock.calls[0]?.[0].path).toBe(DECLARATION_PATH);
  });

  it.each([PACKAGE_PATH, 'training/evidence-1.txt'])(
    'refuses an exact digest or length tamper at %s',
    async (path) => {
      const fixture = buildFixture();
      serve(fixture);
      const original = files.get(path);
      if (original === undefined) throw new Error(`no fixture for ${path}`);
      files.set(path, tamper(original));

      const result = await service().readTraining({
        project: PROJECT,
        walkthroughId: 'demo',
      });

      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'pin-mismatch',
      });
    },
  );

  it('does not re-resolve a branch after the first commit and reads every asset at that commit', async () => {
    const fixture = buildFixture();
    serve(fixture);
    readInfo
      .mockReturnValueOnce(of(info({ commit: COMMIT_A })))
      .mockReturnValue(of(info({ commit: COMMIT_B })));

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result.kind).toBe('ready');
    expect(readInfo).toHaveBeenCalledTimes(1);
    expect(
      binaryRead.mock.calls.every(([request]) => request.commit === COMMIT_A),
    ).toBe(true);
  });

  const unsupportedProjects: IProjectRef[] = [
    { storeId: 'firestore', projectId: 'p', spaceID: 'space-1' },
    { storeId: 'localhost:8080', projectId: 'p' },
    {
      storeId: 'github.com',
      projectId: 'demo@datatug',
      projectApi: 'cloud',
      branch: 'main',
    },
  ];

  it.each(unsupportedProjects)(
    'refuses a project store without an exact original-byte source (%o)',
    async (project) => {
      const result = await service().readTraining({
        project,
        walkthroughId: 'demo',
      });
      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'unsupported-project-store',
      });
      expect(readInfo).not.toHaveBeenCalled();
      expect(binaryRead).not.toHaveBeenCalled();
    },
  );

  it('refuses a conflicting cross-source path alias before fetching its bytes', async () => {
    const fixture = buildFixture({
      extraSidecarAssets: [
        {
          id: 'alias',
          mediaType: 'text/plain',
          path: 'training/evidence-1.txt',
          content: encoder.encode('A different pin for one path'),
        },
      ],
    });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'pin-mismatch',
    });
    expect(
      binaryRead.mock.calls.some(
        ([request]) => request.path === 'training/evidence-1.txt',
      ),
    ).toBe(false);
    expect(
      new Set(binaryRead.mock.calls.map(([request]) => request.path)),
    ).toEqual(new Set([DECLARATION_PATH, PACKAGE_PATH, SIDECAR_PATH]));
  });

  it('refuses an oversized advertised fixture before any fixture fetch', async () => {
    const fixture = buildFixture({
      assets: [
        {
          id: 'huge',
          kind: 'challenge-fixture',
          mediaType: 'application/vnd.sqlite3',
          path: 'training/huge.bin',
          content: new Uint8Array([1]),
          declaredBytes: 11 * 1024 * 1024,
        },
      ],
    });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'too-large' });
    expect(
      binaryRead.mock.calls.some(
        ([request]) => request.path === 'training/huge.bin',
      ),
    ).toBe(false);
    expect(binaryRead.mock.calls.map(([request]) => request.path)).toEqual([
      DECLARATION_PATH,
      PACKAGE_PATH,
    ]);
  });

  it('refuses the 6 MiB advertised text budget before fetching catalogues or text', async () => {
    const manyTextAssets = Array.from({ length: 97 }, (_, index) => ({
      ...textAsset(index),
      declaredBytes: 64 * 1024,
    }));
    const fixture = buildFixture({ assets: manyTextAssets });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'too-large' });
    expect(binaryRead.mock.calls.map(([request]) => request.path)).toEqual([
      DECLARATION_PATH,
      PACKAGE_PATH,
    ]);
  });

  it('refuses the 64 MiB unique binary budget before fetching fixtures', async () => {
    const manyFixtures = Array.from({ length: 7 }, (_, index) => ({
      id: `fixture-${index}`,
      kind: 'challenge-fixture',
      mediaType: 'application/vnd.sqlite3',
      path: `training/fixture-${index}.bin`,
      content: new Uint8Array([1]),
      declaredBytes: 10 * 1024 * 1024,
    }));
    const fixture = buildFixture({ assets: manyFixtures });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'too-large' });
    expect(binaryRead.mock.calls.map(([request]) => request.path)).toEqual([
      DECLARATION_PATH,
      PACKAGE_PATH,
    ]);
  });

  it('keeps at most two active reads and reads one identical path pin once', async () => {
    const shared = textAsset(1);
    const fixture = buildFixture({
      assets: [
        shared,
        { ...shared, id: 'evidence-alias' },
        textAsset(2),
        textAsset(3),
        textAsset(4),
      ],
    });
    serve(fixture);

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result.kind).toBe('ready');
    expect(maxActiveReads).toBeLessThanOrEqual(2);
    expect(maxActiveReads).toBe(2);
    expect(
      binaryRead.mock.calls.filter(
        ([request]) => request.path === shared.path,
      ),
    ).toHaveLength(1);
  });

  it('refuses a caller abort between assets and never returns a late ready result', async () => {
    const fixture = buildFixture({
      assets: [textAsset(1), textAsset(2), textAsset(3), textAsset(4)],
    });
    serve(fixture);
    const controller = new AbortController();
    afterRead = (request) => {
      if (request.path === 'training/evidence-1.txt') controller.abort();
    };

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
      signal: controller.signal,
    });

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'cancelled' });
    const paths = binaryRead.mock.calls.map(([request]) => request.path);
    expect(paths).not.toContain('training/evidence-3.txt');
    expect(paths).not.toContain('training/evidence-4.txt');
  });

  it('fences the whole read when GitHub credential authority changes between assets', async () => {
    const fixture = buildFixture({
      assets: [textAsset(1), textAsset(2), textAsset(3), textAsset(4)],
    });
    serve(fixture);
    afterRead = (request) => {
      if (request.path === 'training/evidence-1.txt') {
        globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
      }
    };

    const result = await service().readTraining({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'authority-changed',
    });
    const paths = binaryRead.mock.calls.map(([request]) => request.path);
    expect(paths).not.toContain('training/evidence-3.txt');
    expect(paths).not.toContain('training/evidence-4.txt');
  });

  const unresolvedReferences = [
    {
      label: 'Check',
      event: {
        id: 'check-event',
        chapterId: 'retry',
        type: 'check.run',
        payload: {
          checkId: 'missing-check',
          referenceOutcome: 'passed',
          referenceAssisted: false,
        },
      },
    },
    {
      label: 'proposal',
      event: {
        id: 'proposal-event',
        chapterId: 'retry',
        type: 'postmortem.recommend',
        payload: { proposalId: 'missing-proposal' },
      },
    },
    {
      label: 'presentation target',
      event: {
        id: 'target-event',
        chapterId: 'retry',
        type: 'camera.focus',
        payload: { targetId: 'missing-target' },
      },
    },
  ];

  it.each(unresolvedReferences)(
    'refuses an unresolved native $label through the real narrative closure',
    async ({ event }) => {
      const fixture = buildFixture({ extraEvents: [event] });
      serve(fixture);

      const result = await service().readTraining({
        project: PROJECT,
        walkthroughId: 'demo',
      });

      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'narrative-refused',
      });
    },
  );

  const unresolvedTrainingTargets = [
    { label: 'challenge', stepKind: 'challenge' as const },
    { label: 'training Case', stepKind: 'training-case' as const },
  ];

  it.each(unresolvedTrainingTargets)(
    'refuses an unresolved native $label through resolveWalkthroughTraining',
    async ({ stepKind }) => {
      const fixture = buildFixture({ stepKind });
      serve(fixture);

      const result = await service().readTraining({
        project: PROJECT,
        walkthroughId: 'demo',
      });

      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'package-refused',
      });
    },
  );

  it('snapshots the caller request before the lazy import await', async () => {
    const fixture = buildFixture();
    serve(fixture);
    const request = { project: PROJECT, walkthroughId: 'demo' };

    const pending = service().readTraining(request);
    request.walkthroughId = 'other';
    const result = await pending;

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.walkthroughId).toBe('demo');
    expect(
      binaryRead.mock.calls.some(([read]) => read.path.includes('/other/')),
    ).toBe(false);
  });

  it('leaves the ordinary /1 declaration read unchanged', async () => {
    const fixture = buildFixture();
    serve(fixture);

    const result = await service().read({
      project: PROJECT,
      walkthroughId: 'demo',
    });

    expect(result.kind).toBe('read');
    if (result.kind !== 'read') return;
    expect(result.path).toBe(DECLARATION_PATH);
    expect(result.bytes).toEqual(fixture.declarationBytes);
    expect(result.commit).toBe(COMMIT_A);
    expect(binaryRead).toHaveBeenCalledTimes(1);
    expect(binaryRead.mock.calls[0]?.[0]).toMatchObject({
      path: DECLARATION_PATH,
      maxBytes: 64 * 1024,
    });
  });
});

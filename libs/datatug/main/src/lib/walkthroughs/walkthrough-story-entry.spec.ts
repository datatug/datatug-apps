import { Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GITHUB_FETCH } from '../services/repo/github/github-project-reader.service';
import { GITHUB_USER_TOKEN } from '../services/repo/github/github-user-token';
import {
  WALKTHROUGH_STORY_DEFAULT_MODE,
  parseWalkthroughStoryRegistryEntries,
  safeWalkthroughStoryInitialMode,
  walkthroughStoryChapterHref,
  walkthroughStoryEntryInitialMode,
  walkthroughStoryProjectTarget,
} from './walkthrough-story-entry';
import {
  WalkthroughStoryEntryService,
  resolveWalkthroughStoryEntry,
  type WalkthroughStoryEntryQuery,
} from './walkthrough-story-entry.service';
import {
  PHANTOM_ORDERS_CHAPTER_IDS,
  WALKTHROUGH_STORY_REGISTRY_ENTRIES,
} from './walkthrough-story-registry';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import {
  CHAPTER_ID,
  COMMIT,
  DECLARATION_BYTES,
  DECLARATION_SHA,
  EXPLORE_CHAPTER_URL,
  FOLDER,
  GUIDED_CHAPTER_URL,
  METADATA_URL,
  ORG,
  PROJECT_URL,
  RAW_URL,
  REPO,
  SEEDED_REGISTRY,
  STORY_ID,
  STORY_REVISION,
  WALKTHROUGH_ID,
  deferred,
  headerOf,
  metadataResponse,
  storyRegistryBytes,
  storyTransport,
  type StoryTransport,
} from './walkthrough-story-entry.spec-helper';
import { sha256Bytes } from './walkthrough-parity.spec-helper';

function query(
  overrides: Partial<WalkthroughStoryEntryQuery> = {},
): WalkthroughStoryEntryQuery {
  return {
    storyId: STORY_ID,
    revision: STORY_REVISION,
    chapterId: CHAPTER_ID,
    ...overrides,
  };
}

function exactRegistry(
  overrides: Record<string, unknown> = {},
): readonly Uint8Array[] {
  return Object.freeze([storyRegistryBytes(overrides)]);
}

function expectAnonymousTransport(transport: StoryTransport): void {
  expect(transport.requests.length).toBeGreaterThan(0);
  for (const { init } of transport.requests) {
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(headerOf(init, 'authorization')).toBeUndefined();
    expect(headerOf(init, 'x-firebase-appcheck')).toBeUndefined();
    expect(headerOf(init, 'x-firebase-gmpid')).toBeUndefined();
  }
}

describe('walkthrough story entry: exact alias admission', () => {
  it('turns one exact alias into its canonical chapter through real byte, digest and owner admission', async () => {
    const transport = storyTransport();

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
    );

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.href).toBe(GUIDED_CHAPTER_URL);
    expect(result.route).toEqual({
      storyId: STORY_ID,
      revision: STORY_REVISION,
      projectUrl: PROJECT_URL,
      walkthroughId: WALKTHROUGH_ID,
      chapterId: CHAPTER_ID,
      contentPin: { kind: 'git', commit: COMMIT },
      declarationSha256: DECLARATION_SHA,
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
    expectAnonymousTransport(transport);
    expect(headerOf(transport.requests[0].init, 'accept')).toContain(
      'application/vnd.github',
    );
  });

  it('keeps a page-named nested folder and the exact commit ref in both reads and the chapter address', async () => {
    const folder = 'teams/demo-project';
    // A folder beginning with a project page name closes with /- even without a page.
    const projectUrl = `/project/github.com/${ORG}/${REPO}/${folder}/-?ref=${COMMIT}`;
    const transport = storyTransport();

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      exactRegistry({ projectUrl }),
      query({ initialMode: 'guided' }),
    );

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.href).toBe(
      `/project/github.com/${ORG}/${REPO}/${folder}/-/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}?ref=${COMMIT}&mode=guided`,
    );
    expect(transport.requests[1].url).toBe(
      `https://raw.githubusercontent.com/${ORG}/${REPO}/${COMMIT}/${folder}/walkthroughs/${WALKTHROUGH_ID}/walkthrough.json`,
    );
    expect(transport.requests[1].url).toContain(`/${COMMIT}/`);
    expect(transport.requests[1].url).not.toContain('/HEAD/');
  });

  it('keeps the exact commit and an explicit Explore mode when the alias names it', async () => {
    const transport = storyTransport();

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query({ initialMode: 'explore' }),
    );

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.href).toBe(EXPLORE_CHAPTER_URL);
    expect(result.href).toContain(`ref=${COMMIT}`);
    expect(result.href).not.toContain('mode=guided');
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
  });

  it('normalizes a case-varied commit ref to the lower-case content pin', async () => {
    const projectUrl = `/project/github.com/${ORG}/${REPO}/${FOLDER}?ref=${COMMIT.toUpperCase()}`;
    const transport = storyTransport();

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      exactRegistry({ projectUrl }),
      query(),
    );

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.href).toBe(GUIDED_CHAPTER_URL);
    expect(transport.requests[1].url).toBe(RAW_URL);
  });

  it('parses the bundled closed registry with the existing parser and only carries guided/explore', () => {
    const registry = parseWalkthroughStoryRegistryEntries(SEEDED_REGISTRY);
    expect(registry.ok).toBe(true);
    expect(registry.entries).toHaveLength(1);

    expect(safeWalkthroughStoryInitialMode('guided')).toBe('guided');
    expect(safeWalkthroughStoryInitialMode('explore')).toBe('explore');
    expect(safeWalkthroughStoryInitialMode('test')).toBeUndefined();
    expect(safeWalkthroughStoryInitialMode('sql')).toBeUndefined();
    expect(safeWalkthroughStoryInitialMode(null)).toBeUndefined();
  });

  it('opens a public story Guided when the alias names no documented mode', () => {
    expect(WALKTHROUGH_STORY_DEFAULT_MODE).toBe('guided');
    // Omitted, blank, and any unknown value all open Guided rather than
    // silently falling through to the ordinary walkthrough's Explore default.
    expect(walkthroughStoryEntryInitialMode(null)).toBe('guided');
    expect(walkthroughStoryEntryInitialMode(undefined)).toBe('guided');
    expect(walkthroughStoryEntryInitialMode('')).toBe('guided');
    expect(walkthroughStoryEntryInitialMode('test')).toBe('guided');
    expect(walkthroughStoryEntryInitialMode('sql')).toBe('guided');
    // An explicit documented mode is kept exactly.
    expect(walkthroughStoryEntryInitialMode('guided')).toBe('guided');
    expect(walkthroughStoryEntryInitialMode('explore')).toBe('explore');
  });

  it('reads the canonical root project target and chapter address', () => {
    const entry =
      parseWalkthroughStoryRegistryEntries(SEEDED_REGISTRY).entries[0];
    expect(entry).toBeDefined();
    if (entry === undefined) return;

    expect(walkthroughStoryProjectTarget(entry)).toEqual({
      ok: true,
      storeId: 'github.com',
      projectId: `datatug-demo-project@datatug@${FOLDER}@${COMMIT}`,
      org: ORG,
      repo: REPO,
      folder: FOLDER,
      commit: COMMIT,
    });
    expect(walkthroughStoryChapterHref(entry, CHAPTER_ID)).toBe(
      GUIDED_CHAPTER_URL,
    );
    expect(walkthroughStoryChapterHref(entry, CHAPTER_ID, 'explore')).toBe(
      EXPLORE_CHAPTER_URL,
    );
  });
});

describe('walkthrough story entry: exact address only', () => {
  it('does not open another story revision', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query({ revision: '2' }),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'unknown-story',
    });
    expect(transport.requests).toEqual([]);
  });

  it('does not open another story id', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query({ storyId: 'another-story' }),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'unknown-story',
    });
    expect(transport.requests).toEqual([]);
  });

  it('does not open a chapter the exact declaration does not declare', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query({ chapterId: 'missing-chapter' }),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'chapter-not-declared',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
  });

  it('refuses an invalid chapter id before any request', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query({ chapterId: 'Not A Chapter' }),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'invalid-chapter',
    });
    expect(transport.requests).toEqual([]);
  });

  it('refuses an unpinned, branch or digest project pin before any request', async () => {
    const unpinned = `/project/github.com/${ORG}/${REPO}/${FOLDER}`;
    const branch = `${unpinned}?ref=main`;
    const digestPin = {
      contentPin: { kind: 'digest', sha256: DECLARATION_SHA },
      declarationSha256: DECLARATION_SHA,
    };

    const cases: Array<{
      readonly name: string;
      readonly registry: readonly Uint8Array[];
      readonly reason: string;
    }> = [
      {
        name: 'no ref',
        registry: exactRegistry({ projectUrl: unpinned }),
        reason: 'project-ref-mismatch',
      },
      {
        name: 'branch ref',
        registry: exactRegistry({ projectUrl: branch }),
        reason: 'project-ref-mismatch',
      },
      {
        name: 'digest pin',
        registry: exactRegistry(digestPin),
        reason: 'unsupported-pin',
      },
      {
        name: 'non-canonical spelling',
        registry: exactRegistry({
          projectUrl: `/project/github.com/${ORG}/${REPO}/${FOLDER}/?ref=${COMMIT}`,
        }),
        reason: 'non-canonical-project-url',
      },
      {
        name: 'full GitHub URL',
        registry: exactRegistry({
          projectUrl: `https://github.com/${ORG}/${REPO}`,
        }),
        reason: 'invalid-project-url',
      },
    ];

    for (const testCase of cases) {
      const transport = storyTransport();
      const result = await resolveWalkthroughStoryEntry(
        transport.fetch,
        testCase.registry,
        query(),
      );
      expect(result, testCase.name).toMatchObject({
        kind: 'unavailable',
        reason: testCase.reason,
      });
      expect(transport.requests, testCase.name).toEqual([]);
    }
  });

  it('refuses a bundled registry that is not in the closed published shape', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      exactRegistry({ extraField: true }),
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'invalid-registry',
    });
    expect(transport.requests).toEqual([]);
  });
});

describe('walkthrough story entry: exact historical bytes and public proof', () => {
  it('does not use newer bytes when the pinned historical declaration changed', async () => {
    const altered = new Uint8Array([...DECLARATION_BYTES, 0x20]);
    const transport = storyTransport({
      declaration: () => new Response(altered.slice()),
    });

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'declaration-mismatch',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
    expect(transport.requests[1].url).toContain(`/${COMMIT}/`);
    expect(transport.requests[1].url).not.toContain('/HEAD/');
    expect(transport.requests[1].url).not.toContain('/latest/');
  });

  it('refuses a registry declaration digest that disagrees with the exact bytes', async () => {
    const transport = storyTransport();
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      exactRegistry({ declarationSha256: 'b'.repeat(64) }),
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'declaration-mismatch',
    });
    expect(transport.requests[1].url).toBe(RAW_URL);
  });

  it('uses the closed /2 declaration parser for unknown fields', async () => {
    const parsed = JSON.parse(
      new TextDecoder().decode(DECLARATION_BYTES),
    ) as Record<string, unknown>;
    const bytes = new TextEncoder().encode(
      JSON.stringify({ ...parsed, unexpected: true }),
    );
    const transport = storyTransport({
      declaration: () => new Response(bytes.slice()),
    });

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      exactRegistry({ declarationSha256: sha256Bytes(bytes) }),
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'declaration-unavailable',
    });
  });

  it('treats a private repository as unavailable even with a signed-in token available', async () => {
    const transport = storyTransport({
      metadata: () => metadataResponse({ private: true }),
    });
    @Injectable()
    class SeededService extends WalkthroughStoryEntryService {
      protected override registryEntries(): readonly Uint8Array[] {
        return SEEDED_REGISTRY;
      }
    }
    TestBed.configureTestingModule({
      providers: [
        { provide: GITHUB_FETCH, useValue: transport.fetch },
        { provide: GITHUB_USER_TOKEN, useValue: () => 'signed-in-token' },
        { provide: WalkthroughStoryEntryService, useClass: SeededService },
      ],
    });
    const service = TestBed.inject(WalkthroughStoryEntryService);

    const result = await service.load(query());

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'project-not-public',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
    ]);
    expectAnonymousTransport(transport);
  });

  it('treats an anonymous 404, refusal or rate limit as unavailable with no token fallback', async () => {
    const answers: Array<() => Response> = [
      () => new Response(null, { status: 404 }),
      () => new Response(null, { status: 403 }),
      () => new Response(null, { status: 429 }),
    ];

    for (const answer of answers) {
      const transport = storyTransport({ metadata: answer });
      const result = await resolveWalkthroughStoryEntry(
        transport.fetch,
        SEEDED_REGISTRY,
        query(),
      );
      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'project-not-public',
      });
      expect(transport.requests.map((request) => request.url)).toEqual([
        METADATA_URL,
      ]);
      expectAnonymousTransport(transport);
    }
  });

  it('rejects malformed repository metadata and mismatched canonical owner/repository', async () => {
    const answers: Array<() => Response> = [
      () => new Response('not-json', { status: 200 }),
      () => metadataResponse({ private: 'false' }),
      () => metadataResponse({ private: undefined }),
      () => metadataResponse({ owner: { login: 'another-owner' } }),
      () => metadataResponse({ name: 'another-repository' }),
    ];

    for (const answer of answers) {
      const transport = storyTransport({ metadata: answer });
      const result = await resolveWalkthroughStoryEntry(
        transport.fetch,
        SEEDED_REGISTRY,
        query(),
      );
      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'project-not-public',
      });
      expect(transport.requests).toHaveLength(1);
    }
  });

  it('treats a refused anonymous declaration read as unavailable without a retry', async () => {
    const transport = storyTransport({
      declaration: () => new Response(null, { status: 429 }),
    });
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'project-not-public',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
  });

  it('treats a missing pinned declaration as unavailable and never opens a newer one', async () => {
    const transport = storyTransport({
      declaration: () => new Response(null, { status: 404 }),
    });
    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
    );

    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'declaration-unavailable',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      METADATA_URL,
      RAW_URL,
    ]);
  });

  it('honours an already-aborted signal without a request', async () => {
    const transport = storyTransport();
    const controller = new AbortController();
    controller.abort();

    const result = await resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
      controller.signal,
    );

    expect(result).toMatchObject({ kind: 'unavailable', reason: 'cancelled' });
    expect(transport.requests).toEqual([]);
  });

  it('fences a pending metadata read when the caller aborts', async () => {
    const pending = deferred<Response>();
    const transport = storyTransport({
      metadata: () => pending.promise,
    });
    const controller = new AbortController();
    const resultPromise = resolveWalkthroughStoryEntry(
      transport.fetch,
      SEEDED_REGISTRY,
      query(),
      controller.signal,
    );
    await Promise.resolve();
    controller.abort();
    pending.resolve(metadataResponse());

    await expect(resultPromise).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'cancelled',
    });
    expect(transport.requests).toHaveLength(1);
  });
});

describe('walkthrough story entry: production registry', () => {
  const fixtureRoot = join(
    dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'phantom-orders-37eb',
  );
  const declaration = new Uint8Array(
    readFileSync(join(fixtureRoot, 'walkthrough.json')),
  );
  const commit = '37eb65c4b529574104b94dbad3ca7bd5f3592697';
  const projectUrl = `/project/github.com/${ORG}/${REPO}/${FOLDER}?ref=${commit}`;
  const rawUrl = `https://raw.githubusercontent.com/${ORG}/${REPO}/${commit}/${FOLDER}/walkthroughs/phantom-orders/walkthrough.json`;
  const metadataUrl = `https://api.github.com/repos/${ORG}/${REPO}`;

  function exactTransport(
    answers: {
      readonly metadata?: () => Response;
      readonly declaration?: () => Response;
    } = {},
  ): StoryTransport {
    const requests: StoryTransport['requests'] = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      requests.push({ url, init });
      if (url === metadataUrl) {
        return answers.metadata ? answers.metadata() : metadataResponse();
      }
      if (url === rawUrl) {
        return answers.declaration
          ? answers.declaration()
          : new Response(declaration.slice(), { status: 200 });
      }
      return new Response(null, { status: 404 });
    };
    return { fetch, requests };
  }

  it('bundles the exact Phantom Orders revision with its immutable pins', () => {
    const parsed = parseWalkthroughStoryRegistryEntries(
      WALKTHROUGH_STORY_REGISTRY_ENTRIES,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.entries).toEqual([
      {
        storyId: 'phantom-orders',
        revision: '1',
        projectUrl,
        walkthroughId: 'phantom-orders',
        contentPin: { kind: 'git', commit },
        declarationSha256:
          '86f29de725a5999412cc1196267695720a2f41445fda0ad5498fad4567a4d599',
      },
    ]);
    expect(Object.keys(parsed.entries[0] ?? {}).sort()).toEqual([
      'contentPin',
      'declarationSha256',
      'projectUrl',
      'revision',
      'storyId',
      'walkthroughId',
    ]);
    expect(sha256Bytes(declaration)).toBe(parsed.entries[0]?.declarationSha256);
    expect(declaration.byteLength).toBe(14256);

    const declared = parseWalkthroughTrainingDeclaration(
      'phantom-orders',
      declaration,
    );
    expect(declared.accepted).toBe(true);
    expect(declared.definition?.chapters.map((chapter) => chapter.id)).toEqual([
      ...PHANTOM_ORDERS_CHAPTER_IDS,
    ]);
  });

  it('resolves all six public chapter aliases at the exact pin with anonymous transport', async () => {
    const transport = exactTransport();
    TestBed.configureTestingModule({
      providers: [{ provide: GITHUB_FETCH, useValue: transport.fetch }],
    });
    const service = TestBed.inject(WalkthroughStoryEntryService);

    for (const chapterId of PHANTOM_ORDERS_CHAPTER_IDS) {
      const result = await service.load({
        storyId: 'phantom-orders',
        revision: '1',
        chapterId,
      });
      expect(result.kind).toBe('ready');
      if (result.kind !== 'ready') continue;
      expect(result.route).toEqual({
        storyId: 'phantom-orders',
        revision: '1',
        projectUrl,
        walkthroughId: 'phantom-orders',
        chapterId,
        contentPin: { kind: 'git', commit },
        declarationSha256:
          '86f29de725a5999412cc1196267695720a2f41445fda0ad5498fad4567a4d599',
      });
      expect(result.href).toBe(
        `/project/github.com/${ORG}/${REPO}/${FOLDER}/-/walkthrough/phantom-orders/${chapterId}?ref=${commit}&mode=guided`,
      );
    }
    expect(transport.requests.map((request) => request.url)).toEqual(
      [...PHANTOM_ORDERS_CHAPTER_IDS].flatMap(() => [metadataUrl, rawUrl]),
    );
    expectAnonymousTransport(transport);

    // The only initial modes are the existing Guided/Explore choices; there is
    // no address flag that makes the story public.
    expect(safeWalkthroughStoryInitialMode('guided')).toBe('guided');
    expect(safeWalkthroughStoryInitialMode('explore')).toBe('explore');
    expect(safeWalkthroughStoryInitialMode('public')).toBeUndefined();
    expect(safeWalkthroughStoryInitialMode('url')).toBeUndefined();
  });

  it('keeps an unknown story or revision unavailable without a request', async () => {
    const transport = exactTransport();
    TestBed.configureTestingModule({
      providers: [{ provide: GITHUB_FETCH, useValue: transport.fetch }],
    });
    const service = TestBed.inject(WalkthroughStoryEntryService);

    await expect(
      service.load({
        storyId: 'unknown-story',
        revision: '1',
        chapterId: 'prevention',
      }),
    ).resolves.toMatchObject({ kind: 'unavailable', reason: 'unknown-story' });
    await expect(
      service.load({
        storyId: 'phantom-orders',
        revision: '2',
        chapterId: 'prevention',
      }),
    ).resolves.toMatchObject({ kind: 'unavailable', reason: 'unknown-story' });
    expect(transport.requests).toEqual([]);
  });

  it('keeps an undeclared chapter unavailable after the exact public reads', async () => {
    const transport = exactTransport();
    TestBed.configureTestingModule({
      providers: [{ provide: GITHUB_FETCH, useValue: transport.fetch }],
    });
    const result = await TestBed.inject(WalkthroughStoryEntryService).load({
      storyId: 'phantom-orders',
      revision: '1',
      chapterId: 'not-a-chapter',
    });
    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'chapter-not-declared',
    });
    expect(transport.requests.map((request) => request.url)).toEqual([
      metadataUrl,
      rawUrl,
    ]);
    expectAnonymousTransport(transport);
  });

  it('requires public metadata and the exact declaration digest', async () => {
    const privateTransport = exactTransport({
      metadata: () =>
        new Response(JSON.stringify({ private: true }), { status: 200 }),
    });
    TestBed.configureTestingModule({
      providers: [{ provide: GITHUB_FETCH, useValue: privateTransport.fetch }],
    });
    await expect(
      TestBed.inject(WalkthroughStoryEntryService).load({
        storyId: 'phantom-orders',
        revision: '1',
        chapterId: 'prevention',
      }),
    ).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'project-not-public',
    });
    expect(privateTransport.requests.map((request) => request.url)).toEqual([
      metadataUrl,
    ]);

    TestBed.resetTestingModule();
    const wrongDigest = exactTransport({
      declaration: () =>
        new Response(
          new TextEncoder().encode(`${new TextDecoder().decode(declaration)} `),
          { status: 200 },
        ),
    });
    TestBed.configureTestingModule({
      providers: [{ provide: GITHUB_FETCH, useValue: wrongDigest.fetch }],
    });
    await expect(
      TestBed.inject(WalkthroughStoryEntryService).load({
        storyId: 'phantom-orders',
        revision: '1',
        chapterId: 'prevention',
      }),
    ).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'declaration-mismatch',
    });
    expect(wrongDigest.requests.map((request) => request.url)).toEqual([
      metadataUrl,
      rawUrl,
    ]);
  });
});

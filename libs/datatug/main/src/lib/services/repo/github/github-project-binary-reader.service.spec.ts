import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_PROJECT_ASSET_BYTES,
  GithubBinaryAssetError,
  GithubProjectBinaryReaderService,
  MAX_PROJECT_ASSET_BYTES,
  type IGithubBinaryAssetRequest,
} from './github-project-binary-reader.service';
import {
  GITHUB_FETCH,
  GITHUB_FILE_STORE,
  GITHUB_TIMER,
  GithubFileTooLargeError,
  GithubProjectReaderService,
} from './github-project-reader.service';
import { NO_GITHUB_FILE_STORE } from './github-file-store-api';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
  GITHUB_USER_TOKEN,
  githubIdentity,
  resetGithubTokenRejection,
  usableGithubToken,
} from './github-user-token';
import { MAX_PROJECT_FILE_BYTES } from './github-read-limits';
import type { GithubFetch } from './github-http';
import { githubGetBinary } from './github-binary-http';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

/** A response whose body is a stream of `chunks`, counting what was pulled and whether it was cancelled. */
function streamResponse(chunks: Uint8Array[], init?: ResponseInit) {
  const state = { pulled: 0, cancelled: false, readerRequested: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[state.pulled++]);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const getReader = body.getReader.bind(body);
  (
    body as unknown as { getReader: (...args: unknown[]) => unknown }
  ).getReader = (...args: unknown[]) => {
    state.readerRequested = true;
    return (getReader as (...a: unknown[]) => unknown)(...args);
  };
  return { state, response: new Response(body, init) };
}

/** Model the filtered response headers a browser exposes for a cross-origin (CORS) request. */
function asCorsResponse(response: Response): Response {
  Object.defineProperty(response, 'type', { value: 'cors' });
  return response;
}

/** A body that never closes on its own: only the read deadline or the caller can end it. */
function hangingResponse() {
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => undefined);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, response: new Response(body) };
}

/** A response whose body cancels by never settling: a broken transport must not hold a read open on cleanup. */
function hangingCancelResponse(chunks: Uint8Array[], init?: ResponseInit) {
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[state.pulled++]);
    },
    cancel() {
      state.cancelled = true;
      return new Promise<void>(() => undefined);
    },
  });
  return { state, response: new Response(body, init) };
}

interface IHarnessOptions {
  readonly token?: () => string | undefined;
  readonly setTimer?: (fire: () => void, ms: number) => () => void;
}

function configureBinary(
  fetchFn: GithubFetch,
  options: IHarnessOptions = {},
): GithubProjectBinaryReaderService {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      GithubProjectBinaryReaderService,
      { provide: GITHUB_FETCH, useValue: fetchFn },
      {
        provide: GITHUB_USER_TOKEN,
        useValue: options.token ?? (() => undefined),
      },
      {
        provide: GITHUB_TIMER,
        useValue:
          options.setTimer ??
          ((fire: () => void, ms: number) => {
            const timer = setTimeout(fire, ms);
            return () => clearTimeout(timer);
          }),
      },
    ],
  });
  return TestBed.inject(GithubProjectBinaryReaderService);
}

/** A fetch that answers every file-host request with `body`, counting calls and keeping the last init. */
function fixedFetch(body: Uint8Array | Response) {
  const state = {
    calls: [] as { url: string; init: RequestInit }[],
    get count() {
      return state.calls.length;
    },
    get lastInit(): RequestInit | undefined {
      return state.calls[state.calls.length - 1]?.init;
    },
  };
  const fetchFn: GithubFetch = async (url, init) => {
    state.calls.push({ url, init });
    return body instanceof Response ? body : new Response(body as BodyInit);
  };
  return { state, fetchFn };
}

/** A fetch that answers the nth call with the nth answer, and fails the read if called past the list. */
function sequenceFetch(answers: Array<Uint8Array | Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: GithubFetch = async (url, init) => {
    const answer = answers[calls.length];
    if (answer === undefined) {
      throw new TypeError('Failed to fetch');
    }
    calls.push({ url, init });
    return answer instanceof Response
      ? answer
      : new Response(answer as BodyInit);
  };
  return { calls, fetchFn };
}

/** A fetch that routes by URL so a raw host and the mirror can answer differently. */
function routedFetch(routes: (url: string) => Response | 'network') {
  const calls: string[] = [];
  const fetchFn: GithubFetch = async (url) => {
    calls.push(url);
    const answer = routes(url);
    if (answer === 'network') {
      throw new TypeError('Failed to fetch');
    }
    return answer;
  };
  return { calls, fetchFn };
}

function request(
  overrides: Partial<IGithubBinaryAssetRequest> = {},
): IGithubBinaryAssetRequest {
  return {
    projectId: `repo@org@@${SHA_A}`,
    commit: SHA_A,
    path: 'assets/fixture.bin',
    ...overrides,
  };
}

async function reasonOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(GithubBinaryAssetError);
    return (error as GithubBinaryAssetError).reason;
  }
  throw new Error('expected the read to fail');
}

afterEach(() => {
  vi.useRealTimers();
  resetGithubTokenRejection();
});

describe('GithubProjectBinaryReaderService', () => {
  it('returns exact non-UTF-8 bytes, pinned to the immutable commit, with no decoding', async () => {
    const bytes = new Uint8Array([0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0x0a]);
    const { state, fetchFn } = fixedFetch(bytes);
    const reader = configureBinary(fetchFn);

    const asset = await reader.read(request());

    expect(Array.from(asset.bytes)).toEqual(Array.from(bytes));
    expect(asset.source).toEqual({
      host: 'raw.githubusercontent.com',
      identity: 'anonymous',
      org: 'org',
      repo: 'repo',
      folder: '',
      path: 'assets/fixture.bin',
      repositoryPath: 'assets/fixture.bin',
      commit: SHA_A,
      bytes: bytes.byteLength,
      fromMirror: false,
    });
    expect(state.calls[0].url).toBe(
      `https://raw.githubusercontent.com/org/repo/${SHA_A}/assets/fixture.bin`,
    );
    // The text path would have decoded these bytes; the binary answer is byte-for-byte.
    expect(asset.bytes.byteLength).toBe(7);
  });

  it('keeps the existing project folder in the request and source pin', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1, 2, 3]));
    const reader = configureBinary(fetchFn);

    const asset = await reader.read(
      request({ projectId: `repo@org@demo-project-1@${SHA_A}` }),
    );

    expect(asset.source.folder).toBe('demo-project-1');
    expect(asset.source.repositoryPath).toBe(
      'demo-project-1/assets/fixture.bin',
    );
    expect(state.calls[0].url).toBe(
      `https://raw.githubusercontent.com/org/repo/${SHA_A}/demo-project-1/assets/fixture.bin`,
    );
  });

  it('refuses traversal, absolute, URL, encoded and mutable-revision addresses before any request', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1]));
    const reader = configureBinary(fetchFn);
    const refused: { request: IGithubBinaryAssetRequest; reason: string }[] = [
      { request: request({ commit: 'main' }), reason: 'commit-required' },
      { request: request({ commit: 'HEAD' }), reason: 'commit-required' },
      { request: request({ commit: 'latest' }), reason: 'commit-required' },
      { request: request({ commit: 'abc123' }), reason: 'commit-required' },
      {
        request: request({
          projectId: `repo@org@@${SHA_B}`,
          commit: SHA_A,
        }),
        reason: 'revision-mismatch',
      },
      {
        request: request({ projectId: 'repo@org@@main', commit: SHA_A }),
        reason: 'revision-mismatch',
      },
      {
        request: request({ projectId: 'repo@org@@HEAD', commit: SHA_A }),
        reason: 'revision-mismatch',
      },
      { request: request({ path: '../secret' }), reason: 'invalid-path' },
      { request: request({ path: '/etc/passwd' }), reason: 'invalid-path' },
      { request: request({ path: 'a//b' }), reason: 'invalid-path' },
      { request: request({ path: 'a/./b' }), reason: 'invalid-path' },
      { request: request({ path: 'a/../b' }), reason: 'invalid-path' },
      {
        request: request({ path: '%2e%2e/secret' }),
        reason: 'invalid-path',
      },
      { request: request({ path: 'a/%2F/b' }), reason: 'invalid-path' },
      {
        request: request({ path: 'https://evil.test/a' }),
        reason: 'invalid-path',
      },
      { request: request({ path: 'a?x=1' }), reason: 'invalid-path' },
      { request: request({ path: 'a#frag' }), reason: 'invalid-path' },
      { request: request({ path: 'a\\b' }), reason: 'invalid-path' },
      { request: request({ path: '' }), reason: 'invalid-path' },
      { request: request({ path: ' a' }), reason: 'invalid-path' },
    ];

    for (const { request: invalid, reason } of refused) {
      expect(await reasonOf(reader.read(invalid))).toBe(reason);
    }
    expect(state.count).toBe(0);
  });

  it('refuses a content-length above the bound before reading the stream', async () => {
    const huge = new Uint8Array(100).fill(7);
    const { state, response } = streamResponse([huge], {
      headers: { 'content-length': '100' },
    });
    const { fetchFn } = fixedFetch(response);
    const reader = configureBinary(fetchFn);

    expect(await reasonOf(reader.read(request({ maxBytes: 10 })))).toBe(
      'too-large',
    );
    expect(state.readerRequested).toBe(false);
  });

  it('accepts decoded bytes that fit even when the gzip wire length is larger', async () => {
    // Response.body models Fetch's decoded stream; Content-Length still describes the gzip wire octets.
    const decoded = new Uint8Array(92).fill(0x2a);
    const { state, response } = streamResponse([decoded], {
      headers: { 'content-length': '104', 'content-encoding': 'gzip' },
    });
    asCorsResponse(response);

    const outcome = await githubGetBinary(
      fixedFetch(response).fetchFn,
      `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
      { maxBytes: 92 },
    );

    expect(outcome).toEqual({ kind: 'ok', bytes: decoded });
    expect(state.readerRequested).toBe(true);
  });

  it('accepts decoded bytes when a CORS response hides Content-Encoding', async () => {
    const decoded = new Uint8Array(92).fill(0x2a);
    const { state, response } = streamResponse([decoded], {
      headers: { 'content-length': '104' },
    });
    asCorsResponse(response);

    const outcome = await githubGetBinary(
      fixedFetch(response).fetchFn,
      `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
      { maxBytes: 92 },
    );

    expect(outcome).toEqual({ kind: 'ok', bytes: decoded });
    expect(state.readerRequested).toBe(true);
  });

  it('streams and cancels an encoded response whose decoded bytes overflow', async () => {
    const decoded = new Uint8Array(93).fill(0x2a);
    const { state, response } = streamResponse([decoded, new Uint8Array([1])], {
      headers: { 'content-length': '104', 'content-encoding': 'gzip' },
    });
    asCorsResponse(response);

    expect(
      await githubGetBinary(
        fixedFetch(response).fetchFn,
        `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
        { maxBytes: 92 },
      ),
    ).toEqual({ kind: 'too-large', limitBytes: 92 });
    expect(state.readerRequested).toBe(true);
    expect(state.cancelled).toBe(true);
  });

  it('streams and cancels an ambiguous CORS response whose decoded bytes overflow', async () => {
    const decoded = new Uint8Array(93).fill(0x2a);
    const { state, response } = streamResponse([decoded, new Uint8Array([1])], {
      headers: { 'content-length': '104' },
    });
    asCorsResponse(response);

    expect(
      await githubGetBinary(
        fixedFetch(response).fetchFn,
        `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
        { maxBytes: 92 },
      ),
    ).toEqual({ kind: 'too-large', limitBytes: 92 });
    expect(state.readerRequested).toBe(true);
    expect(state.cancelled).toBe(true);
  });

  it('streams and cancels a compression expansion even when encoded length fits', async () => {
    const decoded = new Uint8Array(93).fill(0x2a);
    const { state, response } = streamResponse([decoded, new Uint8Array([1])], {
      headers: { 'content-length': '10', 'content-encoding': 'gzip' },
    });

    expect(
      await githubGetBinary(
        fixedFetch(response).fetchFn,
        `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
        { maxBytes: 92 },
      ),
    ).toEqual({ kind: 'too-large', limitBytes: 92 });
    expect(state.readerRequested).toBe(true);
    expect(state.cancelled).toBe(true);
  });

  it('counts the streamed bytes even when the header lies, and cancels the transfer', async () => {
    const { state, response } = streamResponse(
      Array.from({ length: 20 }, (_, i) => new Uint8Array(3).fill(i)),
      { headers: { 'content-length': '3' } },
    );
    const { fetchFn } = fixedFetch(response);
    const reader = configureBinary(fetchFn);

    expect(await reasonOf(reader.read(request({ maxBytes: 8 })))).toBe(
      'too-large',
    );
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(20);
  });

  it('enforces the request deadline and cancels a body that never closes', async () => {
    const { state, response } = hangingResponse();
    let fireDeadline: (() => void) | undefined;
    const reader = configureBinary(fixedFetch(response).fetchFn, {
      setTimer: (fire) => {
        fireDeadline = fire;
        return () => undefined;
      },
    });
    const settled = reader.read(request()).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(fireDeadline).toBeTypeOf('function');
    fireDeadline?.();

    expect(await settled).toBe('timeout');
    expect(state.cancelled).toBe(true);
  });

  it('honours the caller signal and cancels without a fallback request', async () => {
    const { state, response } = hangingResponse();
    const { state: fetchState, fetchFn } = fixedFetch(response);
    const reader = configureBinary(fetchFn);
    const controller = new AbortController();
    const settled = reader.read(request({ signal: controller.signal })).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();

    expect(await settled).toBe('cancelled');
    expect(state.cancelled).toBe(true);
    expect(fetchState.count).toBe(1);
  });

  it('maps 403, 404, 401 and 429 to explicit recoverable failures', async () => {
    const notFound = routedFetch(() => new Response('no', { status: 404 }));
    expect(
      await reasonOf(configureBinary(notFound.fetchFn).read(request())),
    ).toBe('not-found');
    expect(notFound.calls).toHaveLength(1); // no mirror fallback for a definite 404

    const unauthorised = routedFetch(() => new Response('no', { status: 401 }));
    expect(
      await reasonOf(configureBinary(unauthorised.fetchFn).read(request())),
    ).toBe('unauthorised');
    expect(unauthorised.calls).toHaveLength(1);

    const limited = routedFetch(() => new Response('no', { status: 429 }));
    expect(
      await reasonOf(configureBinary(limited.fetchFn).read(request())),
    ).toBe('rate-limited');
    expect(limited.calls).toHaveLength(1);

    const refused = routedFetch(() => new Response('no', { status: 403 }));
    expect(
      await reasonOf(configureBinary(refused.fetchFn).read(request())),
    ).toBe('refused');
    expect(refused.calls).toHaveLength(2); // raw, then the pinned mirror
  });

  it('reports a malformed content-length, an empty body and a bodyless response as corrupt/empty', async () => {
    const malformed = routedFetch(
      () =>
        new Response(new Uint8Array([1]), {
          headers: { 'content-length': 'not-a-number' },
        }),
    );
    expect(
      await reasonOf(configureBinary(malformed.fetchFn).read(request())),
    ).toBe('corrupt');

    const empty = fixedFetch(new Uint8Array(0));
    expect(await reasonOf(configureBinary(empty.fetchFn).read(request()))).toBe(
      'empty',
    );

    const bodyless = fixedFetch(new Response(null, { status: 200 }));
    expect(
      await reasonOf(configureBinary(bodyless.fetchFn).read(request())),
    ).toBe('corrupt');
  });

  it('sends no credentials, cookies or referrer on an anonymous file-host read', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1, 2]));
    const reader = configureBinary(fetchFn);

    await reader.read(request());

    const init = state.lastInit as RequestInit;
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.method).toBe('GET');
    expect(init.headers).toBeUndefined();
    expect(state.calls[0].url).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\//,
    );
  });

  it('reads an authenticated asset through the fixed Contents API with the raw media type', async () => {
    const bytes = new Uint8Array([0x00, 0xff, 0x01]);
    const { state, fetchFn } = fixedFetch(bytes);
    const reader = configureBinary(fetchFn, {
      token: () => 'super-secret-user-token',
    });

    const asset = await reader.read(
      request({
        projectId: `repo@org@demo folder@${SHA_A}`,
        path: 'assets/my file.bin',
      }),
    );

    expect(state.count).toBe(1);
    expect(state.calls[0].url).toBe(
      `https://api.github.com/repos/org/repo/contents/demo%20folder/assets/my%20file.bin?ref=${SHA_A}`,
    );
    const init = state.calls[0].init as RequestInit;
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.headers).toEqual({
      Accept: 'application/vnd.github.raw+json',
      Authorization: 'Bearer super-secret-user-token',
    });
    expect(Array.from(asset.bytes)).toEqual(Array.from(bytes));
    expect(asset.source).toMatchObject({
      host: 'api.github.com',
      identity: githubIdentity('super-secret-user-token'),
      org: 'org',
      repo: 'repo',
      folder: 'demo folder',
      path: 'assets/my file.bin',
      repositoryPath: 'demo%20folder/assets/my%20file.bin',
      commit: SHA_A,
      bytes: bytes.byteLength,
      fromMirror: false,
    });
    // The fingerprint, not the token, is what the source (and any cache key) carries.
    expect(asset.source.identity).not.toContain('super-secret-user-token');
  });

  it('never falls back to a file host or the mirror for an authenticated read', async () => {
    const { calls, fetchFn } = routedFetch((url) =>
      url.includes('api.github.com')
        ? new Response('no', { status: 403 })
        : new Response(new Uint8Array([1, 2, 3])),
    );
    const reader = configureBinary(fetchFn, { token: () => 'secret-token' });

    expect(await reasonOf(reader.read(request()))).toBe('refused');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^https:\/\/api\.github\.com\//);
  });

  it('drops a token GitHub refused (401) and never retries it anonymously in the same read', async () => {
    const { calls, fetchFn } = routedFetch(
      () => new Response('no', { status: 401 }),
    );
    const token: string | undefined = 'expired-secret';
    const reader = configureBinary(fetchFn, { token: () => token });

    expect(await reasonOf(reader.read(request()))).toBe('unauthorised');
    expect(calls).toHaveLength(1);
    expect(usableGithubToken(token)).toBeUndefined();

    // The next read is anonymous and goes to the file host, with no header and no trace of the refused token.
    const next = fixedFetch(new Uint8Array([4, 5]));
    const after = configureBinary(next.fetchFn, { token: () => token });
    await after.read(request({ path: 'other.bin' }));
    expect(next.state.calls[0].url).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\//,
    );
    expect(next.state.calls[0].init.headers).toBeUndefined();
    expect(JSON.stringify(next.state.calls[0].init)).not.toContain(
      'expired-secret',
    );
  });

  it('sends a bearer token only to api.github.com, never to the file hosts or mirror', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn: GithubFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(new Uint8Array([1]));
    };
    const accept = 'application/vnd.github.raw+json';

    expect(
      (
        await githubGetBinary(
          fetchFn,
          `https://raw.githubusercontent.com/org/repo/${SHA_A}/a.bin`,
          { maxBytes: 10, token: 'only-api-secret' },
        )
      ).kind,
    ).toBe('ok');
    expect(
      (
        await githubGetBinary(
          fetchFn,
          `https://cdn.jsdelivr.net/gh/org/repo@${SHA_A}/a.bin`,
          { maxBytes: 10, token: 'only-api-secret' },
        )
      ).kind,
    ).toBe('ok');
    expect(
      (
        await githubGetBinary(
          fetchFn,
          `https://api.github.com/repos/org/repo/contents/a.bin?ref=${SHA_A}`,
          { maxBytes: 10, token: 'only-api-secret', accept },
        )
      ).kind,
    ).toBe('ok');

    expect(calls[0].init.headers).toBeUndefined();
    expect(calls[1].init.headers).toBeUndefined();
    expect(calls[2].init.headers).toEqual({
      Accept: accept,
      Authorization: 'Bearer only-api-secret',
    });
  });

  it('never asks the Contents API without a token', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1]));
    const outcome = await githubGetBinary(
      fetchFn,
      `https://api.github.com/repos/org/repo/contents/a.bin?ref=${SHA_A}`,
      { maxBytes: 10 },
    );

    expect(outcome).toEqual({ kind: 'down' });
    expect(state.count).toBe(0);
  });

  it('applies the same streamed cap to an authenticated Contents API read', async () => {
    const { state, response } = streamResponse(
      Array.from({ length: 20 }, (_, i) => new Uint8Array(3).fill(i)),
      { headers: { 'content-length': '3' } },
    );
    const reader = configureBinary(fixedFetch(response).fetchFn, {
      token: () => 'secret-token',
    });

    expect(await reasonOf(reader.read(request({ maxBytes: 8 })))).toBe(
      'too-large',
    );
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(20);
  });

  it('uses only the same-commit mirror as a fallback and records that source', async () => {
    const bytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const { calls, fetchFn } = routedFetch((url) =>
      url.includes('raw.githubusercontent.com')
        ? new Response('blocked', { status: 403 })
        : new Response(bytes),
    );
    const reader = configureBinary(fetchFn);

    const asset = await reader.read(request());

    expect(Array.from(asset.bytes)).toEqual(Array.from(bytes));
    expect(asset.source.host).toBe('cdn.jsdelivr.net');
    expect(asset.source.fromMirror).toBe(true);
    expect(asset.source.commit).toBe(SHA_A);
    expect(calls[1]).toBe(
      `https://cdn.jsdelivr.net/gh/org/repo@${SHA_A}/assets/fixture.bin`,
    );
    expect(calls[1]).not.toContain('latest');
  });

  it('hands out defensive copies and never serves one identity cached bytes to another', async () => {
    let token: string | undefined = 'identity-a';
    let payload = new Uint8Array([1, 2, 3]);
    const fetchFn: GithubFetch = async () => new Response(payload);
    const reader = configureBinary(fetchFn, { token: () => token });

    const first = await reader.read(request());
    first.bytes[0] = 0xff;
    const second = await reader.read(request());
    expect(Array.from(second.bytes)).toEqual([1, 2, 3]);

    token = 'identity-b';
    payload = new Uint8Array([9, 8, 7]);
    const third = await reader.read(request());
    expect(Array.from(third.bytes)).toEqual([9, 8, 7]);
    expect(third.source.identity).not.toBe(second.source.identity);
  });

  it('refuses cached bytes larger than the cap of the request that asks for them', async () => {
    const big = new Uint8Array(MAX_PROJECT_ASSET_BYTES);
    big[0] = 0x2a;
    const { state, fetchFn } = fixedFetch(big);
    const reader = configureBinary(fetchFn);

    const full = await reader.read(
      request({ maxBytes: MAX_PROJECT_ASSET_BYTES }),
    );
    expect(full.bytes.byteLength).toBe(MAX_PROJECT_ASSET_BYTES);
    expect(state.count).toBe(1);

    const refused = await reader
      .read(request({ maxBytes: DEFAULT_PROJECT_ASSET_BYTES }))
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(GithubBinaryAssetError);
    expect(refused).toMatchObject({
      reason: 'too-large',
      limitBytes: DEFAULT_PROJECT_ASSET_BYTES,
    });
    expect(state.count).toBe(1); // the cached 10 MiB answer was neither handed over nor re-fetched

    const again = await reader.read(
      request({ maxBytes: MAX_PROJECT_ASSET_BYTES }),
    );
    expect(again.bytes.byteLength).toBe(MAX_PROJECT_ASSET_BYTES);
    expect(state.count).toBe(1);
  });

  it('never serves a cached asset to a pre-aborted request', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1, 2, 3]));
    const reader = configureBinary(fetchFn);
    await reader.read(request());

    const controller = new AbortController();
    controller.abort();
    expect(
      await reasonOf(reader.read(request({ signal: controller.signal }))),
    ).toBe('cancelled');
    expect(state.count).toBe(1);
  });

  it('covers raw and mirror with one deadline and gives the mirror only the time left', async () => {
    vi.useFakeTimers();
    const timeouts: number[] = [];
    const setTimer = (fire: () => void, ms: number) => {
      timeouts.push(ms);
      const timer = setTimeout(fire, ms);
      return () => clearTimeout(timer);
    };
    const calls: string[] = [];
    const fetchFn: GithubFetch = async (url) => {
      calls.push(url);
      if (url.includes('raw.githubusercontent.com')) {
        await new Promise<void>((resolve) => setTimeout(resolve, 15_000));
        return new Response('blocked', { status: 403 });
      }
      return hangingResponse().response;
    };
    const reader = configureBinary(fetchFn, { setTimer });
    const settled = reader.read(request({ timeoutMs: 20_000 })).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );

    await vi.advanceTimersByTimeAsync(15_000);
    expect(calls).toHaveLength(2);
    // The outer deadline (20s) and the raw attempt (20s) came first; the mirror attempt gets the 5s left.
    expect(timeouts.at(-1)).toBe(5_000);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(await settled).toBe('timeout');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('cdn.jsdelivr.net');
  });

  it('does not wait for a body cancel that never settles on an overflow', async () => {
    const { state, response } = hangingCancelResponse(
      Array.from({ length: 20 }, (_, i) => new Uint8Array(3).fill(i)),
    );
    const reader = configureBinary(fixedFetch(response).fetchFn);

    expect(await reasonOf(reader.read(request({ maxBytes: 8 })))).toBe(
      'too-large',
    );
    expect(state.cancelled).toBe(true);
  });

  it('does not wait for a body cancel that never settles on an error response', async () => {
    const state = { cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise<void>(() => undefined);
      },
      cancel() {
        state.cancelled = true;
        return new Promise<void>(() => undefined);
      },
    });
    const response = {
      status: 401,
      headers: new Headers(),
      body,
    } as unknown as Response;
    const reader = configureBinary(async () => response);

    expect(await reasonOf(reader.read(request()))).toBe('unauthorised');
    await Promise.resolve();
    expect(state.cancelled).toBe(true);
  });

  it('fences an in-flight read at sign-out and does not let it repopulate the cache', async () => {
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      return calls === 1
        ? hangingResponse().response
        : new Response(new Uint8Array([7, 8]));
    };
    const reader = configureBinary(fetchFn, { token: () => 'signed-in' });
    const pending = reader.read(request()).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();

    globalThis.dispatchEvent(new Event(GITHUB_SIGNED_OUT_EVENT));

    expect(await pending).toBe('cancelled');
    const after = await reader.read(request());
    expect(Array.from(after.bytes)).toEqual([7, 8]);
    expect(calls).toBe(2);
  });

  it('fences an in-flight read on a same-identity credential-authority change', async () => {
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      return calls === 1
        ? hangingResponse().response
        : new Response(new Uint8Array([9, 10]));
    };
    const reader = configureBinary(fetchFn, { token: () => 'signed-in' });
    const pending = reader.read(request()).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();

    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));

    expect(await pending).toBe('cancelled');
    const after = await reader.read(request());
    expect(Array.from(after.bytes)).toEqual([9, 10]);
    expect(calls).toBe(2);
  });

  it('fences reads across account switches, including a switch back to the first account', async () => {
    let token = 'identity-a';
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      return calls <= 2
        ? hangingResponse().response
        : new Response(new Uint8Array([5, 6]));
    };
    const reader = configureBinary(fetchFn, { token: () => token });

    const readA = reader.read(request()).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();
    token = 'identity-b';
    const readB = reader.read(request()).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();
    token = 'identity-a';
    const asset = await reader.read(request());

    expect(await readA).toBe('cancelled');
    expect(await readB).toBe('cancelled');
    expect(Array.from(asset.bytes)).toEqual([5, 6]);
    expect(asset.source.identity).toBe(githubIdentity('identity-a'));
    expect(calls).toBe(3);

    const cached = await reader.read(request());
    expect(Array.from(cached.bytes)).toEqual([5, 6]);
    expect(calls).toBe(3);
  });

  it('keeps a folder asset and a root project path that share a repository path as separate cache entries', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1, 2, 3]));
    const reader = configureBinary(fetchFn);

    const folderAsset = await reader.read(
      request({ projectId: `repo@org@a@${SHA_A}`, path: 'b.bin' }),
    );
    const rootAsset = await reader.read(
      request({ projectId: `repo@org@@${SHA_A}`, path: 'a/b.bin' }),
    );

    expect(folderAsset.source).toMatchObject({
      folder: 'a',
      path: 'b.bin',
      repositoryPath: 'a/b.bin',
    });
    expect(rootAsset.source).toMatchObject({
      folder: '',
      path: 'a/b.bin',
      repositoryPath: 'a/b.bin',
    });
    expect(rootAsset.source.host).toBe('raw.githubusercontent.com');
    expect(state.count).toBe(2); // not the first logical project's cached metadata under another root

    const cachedRoot = await reader.read(
      request({ projectId: `repo@org@@${SHA_A}`, path: 'a/b.bin' }),
    );
    expect(cachedRoot.source.folder).toBe('');
    expect(cachedRoot.source.path).toBe('a/b.bin');
    expect(state.count).toBe(2);
  });

  it('leaves the ordinary project text limit at 256 KiB', async () => {
    const oversized = new Uint8Array(MAX_PROJECT_FILE_BYTES + 1).fill(65);
    const fetchFn: GithubFetch = async () => new Response(oversized);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        GithubProjectReaderService,
        { provide: GITHUB_FETCH, useValue: fetchFn },
        { provide: GITHUB_FILE_STORE, useValue: NO_GITHUB_FILE_STORE },
      ],
    });
    const textReader = TestBed.inject(GithubProjectReaderService);

    await expect(
      firstValueFrom(textReader.getRawText(`repo@org@@${SHA_A}`, 'big.txt')),
    ).rejects.toBeInstanceOf(GithubFileTooLargeError);

    // The binary capability is separate: the same bytes are readable under its own (larger, bounded) limit.
    const binaryReader = configureBinary(fetchFn);
    const asset = await binaryReader.read(
      request({ path: 'big.txt', maxBytes: MAX_PROJECT_ASSET_BYTES }),
    );
    expect(asset.bytes.byteLength).toBe(MAX_PROJECT_FILE_BYTES + 1);
    expect(DEFAULT_PROJECT_ASSET_BYTES).toBe(4 * 1024 * 1024);
    expect(MAX_PROJECT_ASSET_BYTES).toBe(10 * 1024 * 1024);
  });

  it('fetches twice for two no-store reads and retains nothing for a later default read', async () => {
    const { calls, fetchFn } = sequenceFetch([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
      new Uint8Array([7, 8, 9]),
    ]);
    const reader = configureBinary(fetchFn);

    const first = await reader.read(request({ cache: 'no-store' }));
    const second = await reader.read(request({ cache: 'no-store' }));
    expect(Array.from(first.bytes)).toEqual([1, 2, 3]);
    expect(Array.from(second.bytes)).toEqual([4, 5, 6]);
    expect(calls).toHaveLength(2);

    // Nothing a no-store read fetched is served to a later default read.
    const retained = await reader.read(request());
    expect(Array.from(retained.bytes)).toEqual([7, 8, 9]);
    expect(calls).toHaveLength(3);

    // That default read is then cached as usual.
    const cached = await reader.read(request());
    expect(Array.from(cached.bytes)).toEqual([7, 8, 9]);
    expect(calls).toHaveLength(3);
  });

  it('lets a no-store read bypass a default cached entry without disturbing it', async () => {
    const { calls, fetchFn } = sequenceFetch([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
    ]);
    const reader = configureBinary(fetchFn);

    const kept = await reader.read(request());
    const fresh = await reader.read(request({ cache: 'no-store' }));
    expect(Array.from(kept.bytes)).toEqual([1, 2, 3]);
    expect(Array.from(fresh.bytes)).toEqual([4, 5, 6]);
    expect(calls).toHaveLength(2);

    // The no-store read neither replaced nor evicted the entry default callers still use.
    const stillCached = await reader.read(request());
    expect(Array.from(stillCached.bytes)).toEqual([1, 2, 3]);
    expect(calls).toHaveLength(2);
  });

  it('never lets a mutated no-store answer change a later answer', async () => {
    const { calls, fetchFn } = sequenceFetch([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
    ]);
    const reader = configureBinary(fetchFn);
    const kept = await reader.read(request());

    const noStore = await reader.read(request({ cache: 'no-store' }));
    noStore.bytes.fill(0xff);

    // The no-store array is not the cache's array, and nothing of it was retained.
    const cached = await reader.read(request());
    expect(Array.from(cached.bytes)).toEqual([1, 2, 3]);
    expect(Array.from(kept.bytes)).toEqual([1, 2, 3]);
    expect(calls).toHaveLength(2);
  });

  it('snapshots the cache option so mutating the request after dispatch cannot change retention', async () => {
    const releases: Array<() => void> = [];
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      const answer = new Uint8Array([calls]);
      await new Promise<void>((resolve) => releases.push(resolve));
      return new Response(answer);
    };
    const reader = configureBinary(fetchFn);

    // Dispatched as no-store, then flipped to the default while the read is delayed: nothing is retained.
    const noStoreStarted = request({ cache: 'no-store' });
    const first = reader.read(noStoreStarted);
    (noStoreStarted as { cache?: 'no-store' }).cache = undefined;
    releases.shift()?.();
    expect(Array.from((await first).bytes)).toEqual([1]);

    // Dispatched as a default read, then flipped to no-store: the answer is still kept.
    const defaultStarted = request();
    const second = reader.read(defaultStarted);
    (defaultStarted as { cache?: 'no-store' }).cache = 'no-store';
    releases.shift()?.();
    expect(Array.from((await second).bytes)).toEqual([2]);

    const after = await reader.read(request());
    expect(Array.from(after.bytes)).toEqual([2]);
    expect(calls).toBe(2);
  });

  it('refuses an unsupported runtime cache option before any request', async () => {
    const { state, fetchFn } = fixedFetch(new Uint8Array([1]));
    const reader = configureBinary(fetchFn);

    for (const cache of ['store', 'no-cache', '', null, true]) {
      const invalid = {
        ...request(),
        cache,
      } as unknown as IGithubBinaryAssetRequest;
      expect(await reasonOf(reader.read(invalid))).toBe('refused');
    }
    expect(state.count).toBe(0);
  });

  it('does not seed the cache from a no-store read that overflowed', async () => {
    const { response: oversized } = streamResponse(
      Array.from({ length: 20 }, (_, i) => new Uint8Array(3).fill(i)),
      { headers: { 'content-length': '3' } },
    );
    const { calls, fetchFn } = sequenceFetch([
      oversized,
      new Uint8Array([4, 5, 6]),
    ]);
    const reader = configureBinary(fetchFn);

    expect(
      await reasonOf(reader.read(request({ maxBytes: 8, cache: 'no-store' }))),
    ).toBe('too-large');
    expect(calls).toHaveLength(1);

    const after = await reader.read(request({ path: 'after.bin' }));
    expect(Array.from(after.bytes)).toEqual([4, 5, 6]);
    expect(calls).toHaveLength(2);
  });

  it('does not seed the cache from a cancelled no-store read', async () => {
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      return calls === 1
        ? hangingResponse().response
        : new Response(new Uint8Array([7, 8]));
    };
    const reader = configureBinary(fetchFn);
    const controller = new AbortController();
    const pending = reader
      .read(request({ cache: 'no-store', signal: controller.signal }))
      .then(
        () => 'resolved',
        (error: GithubBinaryAssetError) => error.reason,
      );
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();

    expect(await pending).toBe('cancelled');
    expect(calls).toBe(1);
    const after = await reader.read(request());
    expect(Array.from(after.bytes)).toEqual([7, 8]);
    expect(calls).toBe(2);
  });

  it('does not seed the cache from a no-store read fenced by a credential-authority change', async () => {
    let calls = 0;
    const fetchFn: GithubFetch = async () => {
      calls += 1;
      return calls === 1
        ? hangingResponse().response
        : new Response(new Uint8Array([9, 10]));
    };
    const reader = configureBinary(fetchFn, { token: () => 'signed-in' });
    const pending = reader.read(request({ cache: 'no-store' })).then(
      () => 'resolved',
      (error: GithubBinaryAssetError) => error.reason,
    );
    await Promise.resolve();
    await Promise.resolve();

    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));

    expect(await pending).toBe('cancelled');
    expect(calls).toBe(1);
    const after = await reader.read(request());
    expect(Array.from(after.bytes)).toEqual([9, 10]);
    expect(calls).toBe(2);
  });
});

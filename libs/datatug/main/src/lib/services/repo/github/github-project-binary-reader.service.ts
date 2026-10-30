// A generic, bounded, immutable read of one project-relative binary asset at an explicitly pinned GitHub commit.
//
// Why it is separate from `GithubProjectReaderService.getRawText`:
// - `getRawText` is a text read: it decodes UTF-8 and caps a project file at `MAX_PROJECT_FILE_BYTES` (256 KiB).
//   Binary manifests (up to 4 MiB) and fixtures (up to 10 MiB) must neither be decoded nor widen that text
//   contract, so this capability has its own transport (`github-binary-http.ts`) and its own per-call limit.
// - The read is pinned to a 40-hex commit before any request is built. A branch, tag, `HEAD`, `latest`, a short SHA,
//   or a project id whose ref disagrees with the commit is refused with no network call: an asset reader must never
//   silently fall back to "whatever the default branch is now".
//
// Scope: GitHub.com projects. An anonymous read goes through `raw.githubusercontent.com`, with the pinned jsDelivr
// mirror used only as the same-commit fallback the text reader already uses. A signed-in read uses GitHub's Contents
// API (`api.github.com`, raw media type) so a user's private repository can be read: the token is resolved here, sent
// to `api.github.com` only, and never reaches the file hosts, the mirror, a caller or a worker. An authenticated read
// never falls back to the mirror (or to an anonymous file-host read): those cannot prove the caller may see the bytes.
// A cloud/API project store and local filesystem assets are NOT supported by this capability (they have no such
// commit-addressed GitHub source); a future adapter must provide its own reader for them rather than pretend this one
// can. Private bytes are kept in memory only, keyed by the identity of the credential that read them. A caller may opt
// out of that in-memory retention for one read (`cache: 'no-store'`); this is a decision of this service's cache only,
// not an HTTP header, a transport directive or a browser-cache policy.

import { DestroyRef, Injectable, inject } from '@angular/core';
import {
  GITHUB_API_HOST,
  GITHUB_MIRROR_HOST,
  GITHUB_RAW_HOST,
  type GithubFetch,
} from './github-http';
import { GITHUB_REQUEST_TIMEOUT_MS } from './github-read-limits';
import {
  GITHUB_CLOCK,
  GITHUB_FETCH,
  GITHUB_TIMER,
} from './github-project-reader.service';
import { type GithubSetTimer } from './github-file-store-api';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
  GITHUB_USER_TOKEN,
  githubIdentity,
  rejectGithubUserToken,
  usableGithubToken,
} from './github-user-token';
import {
  isSafePathSegment,
  readGithubProjectIdDetail,
} from '../../../nav/github-project-address';
import {
  githubGetBinary,
  type GithubBinaryOutcome,
} from './github-binary-http';

/** The hard ceiling of one binary project asset (fixtures). No request may ask for more. */
export const MAX_PROJECT_ASSET_BYTES = 10 * 1024 * 1024;

/** The default per-call bound (manifests). A caller may raise it explicitly, up to the hard ceiling. */
export const DEFAULT_PROJECT_ASSET_BYTES = 4 * 1024 * 1024;

/** The most bytes the in-memory binary cache keeps across all entries. */
const MAX_CACHED_ASSET_BYTES = 32 * 1024 * 1024;

/** The most entries the in-memory binary cache keeps. */
const MAX_CACHED_ASSETS = 12;

/** A 40-hex commit, the only revision this capability reads. */
const COMMIT_PATTERN = /^[0-9a-fA-F]{40}$/;

/**
 * The Contents API media type that answers a file's exact bytes rather than a JSON envelope. GitHub documents raw
 * media as the supported way to read files of 1-100 MB; this reader still holds every read to its own 10 MiB ceiling.
 * A private repository needs a token with Contents read permission.
 */
const CONTENTS_RAW_ACCEPT = 'application/vnd.github.raw+json';

/** What a caller asks for. It carries no credential: identity is resolved by the service. */
export interface IGithubBinaryAssetRequest {
  /** A strict GitHub project id: `repo@org`, `repo@org@folder` or `repo@org@folder@<commit>`. */
  readonly projectId: string;
  /** The immutable revision: exactly 40 hex characters. When the id names a ref, it must be this same commit. */
  readonly commit: string;
  /** A project-folder-relative path. No traversal, absolute path, URL, encoded segment or double slash. */
  readonly path: string;
  /** The per-call cap. Defaults to {@link DEFAULT_PROJECT_ASSET_BYTES}; never above {@link MAX_PROJECT_ASSET_BYTES}. */
  readonly maxBytes?: number;
  /** The request deadline. Defaults to the reader's `GITHUB_REQUEST_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
  /** Cancellation only; never a credential. */
  readonly signal?: AbortSignal;
  /**
   * Retention intent for THIS service's in-memory cache only. Omitted keeps the current behaviour: a read may be
   * answered from that cache and its bytes may be kept in it. `'no-store'` skips the cache lookup, keeps no copy of
   * this read's bytes, and returns the transport's own array so the caller owns and can account for it.
   *
   * This is not an HTTP `Cache-Control` header, a transport directive or a browser-cache policy: the request sent to
   * GitHub is unchanged. The value is snapshotted during request normalization, so changing the request object after
   * the read starts cannot change what is retained.
   */
  readonly cache?: 'no-store';
}

/** Where the bytes actually came from, and the pins a caller can record next to them. */
export interface IGithubBinaryAssetSource {
  /**
   * The host that answered: the raw file host or the mirror for an anonymous read, `api.github.com` for an
   * authenticated Contents API read.
   */
  readonly host:
    typeof GITHUB_API_HOST | typeof GITHUB_RAW_HOST | typeof GITHUB_MIRROR_HOST;
  /** The anonymous/cache identity (a fingerprint, never the token). */
  readonly identity: string;
  readonly org: string;
  readonly repo: string;
  readonly folder: string;
  /** The validated project-folder-relative path, as the caller gave it. */
  readonly path: string;
  /** The encoded repository path including the project folder, exactly as requested. */
  readonly repositoryPath: string;
  /** The lower-case 40-hex commit the bytes are pinned to. */
  readonly commit: string;
  readonly bytes: number;
  readonly fromMirror: boolean;
}

export interface IGithubBinaryAsset {
  /** Exact bytes. A fresh copy on every answer; mutating it never changes a cached or later answer. */
  readonly bytes: Uint8Array;
  readonly source: IGithubBinaryAssetSource;
}

/** Recoverable, explicit failure kinds (nothing here is a silent `undefined` or an empty success). */
export type GithubBinaryAssetErrorReason =
  | 'invalid-project'
  | 'commit-required'
  | 'revision-mismatch'
  | 'invalid-path'
  | 'invalid-limit'
  | 'too-large'
  | 'empty'
  | 'not-found'
  | 'unauthorised'
  | 'refused'
  | 'rate-limited'
  | 'unavailable'
  | 'timeout'
  | 'cancelled'
  | 'corrupt';

export class GithubBinaryAssetError extends Error {
  constructor(
    public readonly reason: GithubBinaryAssetErrorReason,
    message: string,
    public readonly status?: number,
    public readonly limitBytes?: number,
  ) {
    super(message);
    this.name = 'GithubBinaryAssetError';
  }
}

interface INormalizedRequest {
  readonly org: string;
  readonly repo: string;
  readonly folder: string;
  readonly path: string;
  readonly repositoryPath: string;
  readonly commit: string;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  /** The validated cache-retention intent; `undefined` is the default cache behaviour. */
  readonly cache: 'no-store' | undefined;
  readonly rawUrl: string;
  readonly mirrorUrl: string;
  /** The Contents API address used only when the caller's identity has a token. */
  readonly authenticatedUrl: string;
}

interface ICachedAsset {
  readonly bytes: Uint8Array;
  readonly source: IGithubBinaryAssetSource;
}

/**
 * Refuses anything that is not exactly an immutable, project-relative binary asset address. Runs before any URL is
 * built, so every reason here is a no-request failure.
 */
export function normalizeGithubBinaryAssetRequest(
  request: IGithubBinaryAssetRequest,
): INormalizedRequest {
  if (typeof request !== 'object' || request === null) {
    throw new GithubBinaryAssetError(
      'invalid-project',
      'A GitHub binary asset request is required.',
    );
  }
  const reading = readGithubProjectIdDetail(request.projectId);
  if (!reading.ok) {
    throw new GithubBinaryAssetError(
      'invalid-project',
      `Not a valid GitHub project id (${reading.reason}).`,
    );
  }
  const commit =
    typeof request.commit === 'string' ? request.commit.trim() : '';
  if (!COMMIT_PATTERN.test(commit)) {
    throw new GithubBinaryAssetError(
      'commit-required',
      'A GitHub binary asset is read only at an explicit 40-hex commit (no branch, tag, HEAD or latest).',
    );
  }
  const pinnedCommit = commit.toLowerCase();
  // The id may itself name a ref, and here that ref must be exactly this commit. The normalized id folds `HEAD`
  // into "no ref", so the detailed reading is what keeps the spelling: `@HEAD`, a branch, a tag, or another commit
  // is refused before any request rather than silently reading whatever the default branch holds.
  const explicitRef = reading.explicitRef;
  if (explicitRef !== undefined) {
    if (
      !COMMIT_PATTERN.test(explicitRef) ||
      explicitRef.toLowerCase() !== pinnedCommit
    ) {
      throw new GithubBinaryAssetError(
        'revision-mismatch',
        'The project id names a different revision than the commit the asset must be pinned to.',
      );
    }
  }
  const path = normalizeProjectAssetPath(request.path);
  const maxBytes =
    request.maxBytes === undefined
      ? DEFAULT_PROJECT_ASSET_BYTES
      : request.maxBytes;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    maxBytes > MAX_PROJECT_ASSET_BYTES
  ) {
    throw new GithubBinaryAssetError(
      'invalid-limit',
      `A binary asset read asks for between 1 and ${MAX_PROJECT_ASSET_BYTES} bytes.`,
    );
  }
  const timeoutMs =
    request.timeoutMs === undefined
      ? GITHUB_REQUEST_TIMEOUT_MS
      : request.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new GithubBinaryAssetError(
      'invalid-limit',
      'A binary asset read needs a positive request deadline.',
    );
  }
  // Snapshot the retention intent here, before any await: an unsupported runtime value is refused before network, and
  // a caller mutating its request object during a delayed read cannot change what this read retains.
  const cache = (request as { readonly cache?: unknown }).cache;
  if (cache !== undefined && cache !== 'no-store') {
    throw new GithubBinaryAssetError(
      'refused',
      "A binary asset read cache option is either omitted or 'no-store'.",
    );
  }
  const { org, repo, folder } = reading.id;
  const repositoryPath = [
    ...(folder ? folder.split('/') : []),
    ...path.split('/'),
  ]
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return {
    org,
    repo,
    folder,
    path,
    repositoryPath,
    commit: pinnedCommit,
    maxBytes,
    timeoutMs,
    cache,
    rawUrl: `https://${GITHUB_RAW_HOST}/${org}/${repo}/${pinnedCommit}/${repositoryPath}`,
    mirrorUrl: `https://${GITHUB_MIRROR_HOST}/gh/${org}/${repo}@${pinnedCommit}/${repositoryPath}`,
    authenticatedUrl: `https://${GITHUB_API_HOST}/repos/${org}/${repo}/contents/${repositoryPath}?ref=${pinnedCommit}`,
  };
}

/**
 * A project-folder-relative path: `/`-separated safe segments, no empty segment, no `.`/`..`, no `%` (an encoded or
 * double-encoded segment is refused rather than decoded twice), no URL syntax (`:`, `?`, `#`), no backslash or
 * leading slash. The caller gives a decoded path; this capability encodes each segment exactly once.
 */
function normalizeProjectAssetPath(path: unknown): string {
  if (typeof path !== 'string' || path === '' || path !== path.trim()) {
    throw new GithubBinaryAssetError(
      'invalid-path',
      'A binary asset path must be a non-empty project-relative path.',
    );
  }
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('%') ||
    path.includes('?') ||
    path.includes('#') ||
    path.includes(':')
  ) {
    throw new GithubBinaryAssetError(
      'invalid-path',
      'A binary asset path must be project-relative: no absolute path, URL, backslash or encoded segment.',
    );
  }
  const segments = path.split('/');
  if (segments.some((segment) => !isSafePathSegment(segment))) {
    throw new GithubBinaryAssetError(
      'invalid-path',
      'A binary asset path may not traverse, repeat a slash, or hold an unsafe segment.',
    );
  }
  return segments.join('/');
}

/**
 * The generic binary asset reader a future ChallengeAssetReader adapter invokes. One call reads exact bytes at one
 * immutable commit; the cache is keyed by identity, repository, commit and path and hands out copies only.
 */
@Injectable({ providedIn: 'root' })
export class GithubProjectBinaryReaderService {
  private readonly fetchFn: GithubFetch = inject(GITHUB_FETCH);
  private readonly token = inject(GITHUB_USER_TOKEN);
  private readonly setTimer: GithubSetTimer = inject(GITHUB_TIMER);
  private readonly now = inject(GITHUB_CLOCK);
  private readonly cache = new Map<string, ICachedAsset>();
  private cachedBytes = 0;
  private lastIdentity = '';
  /**
   * Bumped on every sign-out, refused token or identity change. A read captures it and refuses to answer or cache
   * anything once it no longer matches: clearing the cache is not enough, an operation already on its way must be
   * fenced too.
   */
  private generation = 0;
  /** The controllers of reads on their way, so a sign-out or identity change aborts them where possible. */
  private readonly inFlight = new Set<AbortController>();

  constructor() {
    const signedOut = (): void => {
      // The bytes may be of a private repository read with the token that is now gone.
      this.generation += 1;
      this.abortInFlight();
      this.cache.clear();
      this.cachedBytes = 0;
      this.lastIdentity = '';
    };
    // A sign-out, another account, or a replaced/forgotten/refused credential
    // (same app identity) must drop cached and in-flight private bytes now.
    globalThis.addEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
    globalThis.addEventListener?.(GITHUB_AUTHORITY_CHANGED_EVENT, signedOut);
    inject(DestroyRef).onDestroy(() => {
      globalThis.removeEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
      globalThis.removeEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        signedOut,
      );
    });
  }

  /**
   * Reads one binary asset. Every failure is a {@link GithubBinaryAssetError} with an explicit `reason`; an empty
   * body, an unknown commit, a malformed response and a size overflow are never a successful answer. One deadline
   * covers every attempt of the call (raw, mirror, or the Contents API), and each attempt gets only the time left.
   */
  public async read(
    request: IGithubBinaryAssetRequest,
  ): Promise<IGithubBinaryAsset> {
    const normalized = normalizeGithubBinaryAssetRequest(request);
    // Cancellation is checked before the cache: a cached answer is never a way around a caller's abort or its cap.
    if (request.signal?.aborted) {
      throw new GithubBinaryAssetError(
        'cancelled',
        'The binary asset read was cancelled before it began.',
      );
    }
    const token = usableGithubToken(this.token());
    const identity = githubIdentity(token);
    if (identity !== this.lastIdentity) {
      this.switchIdentity(identity);
    }
    const generation = this.generation;
    const key = this.cacheKey(identity, normalized);
    // `no-store` bypasses the lookup entirely (it never reads or reorders what others kept) and never keeps this
    // read's bytes; a default read is unchanged.
    const kept =
      normalized.cache === 'no-store' ? undefined : this.cache.get(key);
    if (kept) {
      if (kept.bytes.byteLength > normalized.maxBytes) {
        // A larger read may have cached it; this request's own cap still applies to what is served.
        throw new GithubBinaryAssetError(
          'too-large',
          `The binary asset ${normalized.path} is larger than the ${normalized.maxBytes}-byte read limit.`,
          undefined,
          normalized.maxBytes,
        );
      }
      // Re-insert to keep the cache in least-recently-used order.
      this.cache.delete(key);
      this.cache.set(key, kept);
      return {
        bytes: new Uint8Array(kept.bytes),
        source: this.cachedSource(normalized, identity, kept),
      };
    }
    const controller = new AbortController();
    let callerAborted = false;
    let deadlineExpired = false;
    const onCallerAbort = (): void => {
      callerAborted = true;
      controller.abort();
    };
    request.signal?.addEventListener('abort', onCallerAbort, { once: true });
    const startedAt = this.now();
    const remaining = (): number =>
      Math.max(0, normalized.timeoutMs - (this.now() - startedAt));
    const cancelDeadline = this.setTimer(() => {
      deadlineExpired = true;
      controller.abort();
    }, normalized.timeoutMs);
    this.inFlight.add(controller);
    try {
      const get = (
        url: string,
        authToken?: string,
      ): Promise<GithubBinaryOutcome> => {
        const timeoutMs = remaining();
        if (timeoutMs <= 0) {
          deadlineExpired = true;
          controller.abort();
          return Promise.resolve({ kind: 'timeout' });
        }
        return githubGetBinary(this.fetchFn, url, {
          maxBytes: normalized.maxBytes,
          timeoutMs,
          signal: controller.signal,
          setTimer: this.setTimer,
          ...(authToken
            ? { token: authToken, accept: CONTENTS_RAW_ACCEPT }
            : {}),
        });
      };
      const fenced = (): void =>
        this.throwIfFenced(
          request,
          generation,
          identity,
          callerAborted,
          deadlineExpired,
          remaining,
          normalized.path,
        );

      let outcome: GithubBinaryOutcome;
      let host: IGithubBinaryAssetSource['host'] = GITHUB_RAW_HOST;
      let fromMirror = false;
      if (token) {
        // A signed-in read asks the Contents API at the pinned commit, with the raw media type. No file-host or
        // mirror fallback: only the API can prove that this credential may read these bytes.
        outcome = await get(normalized.authenticatedUrl, token);
        fenced();
        host = GITHUB_API_HOST;
      } else {
        outcome = await get(normalized.rawUrl);
        fenced();
        if (outcome.kind === 'refused' || outcome.kind === 'down') {
          // The same commit from different infrastructure (the text reader's rule). Never `latest`, never on
          // cancellation, a timeout, an overflow, a malformed body or a definite `404`: none of those is an outage the
          // mirror could answer around. The mirror URL is pinned with `@<commit>`.
          const fallback = await get(normalized.mirrorUrl);
          fenced();
          if (fallback.kind === 'ok') {
            outcome = fallback;
            host = GITHUB_MIRROR_HOST;
            fromMirror = true;
          } else if (fallback.kind === 'cancelled') {
            throw new GithubBinaryAssetError(
              'cancelled',
              'The binary asset read was cancelled.',
            );
          } else if (fallback.kind === 'timeout') {
            throw new GithubBinaryAssetError(
              'timeout',
              'The binary asset read passed its deadline.',
            );
          } else if (fallback.kind === 'too-large') {
            throw new GithubBinaryAssetError(
              'too-large',
              `The binary asset is larger than the ${fallback.limitBytes}-byte read limit.`,
              undefined,
              fallback.limitBytes,
            );
          } else if (fallback.kind === 'empty') {
            throw new GithubBinaryAssetError(
              'empty',
              'The binary asset mirror answered with no bytes.',
            );
          } else if (fallback.kind === 'corrupt') {
            throw new GithubBinaryAssetError(
              'corrupt',
              `The binary asset mirror answered with a malformed response: ${fallback.detail}`,
            );
          }
          // A `404` from the mirror is not proof of absence when the file host itself was blocked or down: keep the
          // original outage/refusal error rather than claiming the asset does not exist.
        }
      }
      // The last fence before anything is returned or kept: a read whose identity changed, was cancelled or ran out
      // of time never becomes a successful answer and never repopulates the cache.
      fenced();
      if (outcome.kind !== 'ok') {
        if (outcome.kind === 'unauthorised' && token) {
          this.refuseToken(token, identity);
        }
        throw outcomeError(normalized.path, outcome);
      }
      const source: IGithubBinaryAssetSource = {
        host,
        identity,
        org: normalized.org,
        repo: normalized.repo,
        folder: normalized.folder,
        path: normalized.path,
        repositoryPath: normalized.repositoryPath,
        commit: normalized.commit,
        bytes: outcome.bytes.byteLength,
        fromMirror,
      };
      if (normalized.cache !== 'no-store') {
        this.keep(key, outcome.bytes, source);
      }
      // The transport's array is already exact; a default read's cache holds its own copy, so this one can be handed
      // over either way. A `no-store` read hands over the only array, with no cache copy made.
      return { bytes: outcome.bytes, source: { ...source } };
    } finally {
      request.signal?.removeEventListener('abort', onCallerAbort);
      cancelDeadline();
      this.inFlight.delete(controller);
    }
  }

  /**
   * A cache key carries the whole logical address: identity, repository, project folder (an empty folder is the repo
   * root), commit and repository path. The folder is part of it because `folder=a` + `path=b.bin` and the root
   * project's `path=a/b.bin` are the same repository path but not the same logical asset.
   */
  private cacheKey(identity: string, normalized: INormalizedRequest): string {
    return `${identity}|${normalized.org}/${normalized.repo}@${normalized.folder}@${normalized.commit}/${normalized.repositoryPath}`;
  }

  /** The source of a cached answer: current request metadata, with the host facts the transport actually recorded. */
  private cachedSource(
    normalized: INormalizedRequest,
    identity: string,
    kept: ICachedAsset,
  ): IGithubBinaryAssetSource {
    return {
      host: kept.source.host,
      identity,
      org: normalized.org,
      repo: normalized.repo,
      folder: normalized.folder,
      path: normalized.path,
      repositoryPath: normalized.repositoryPath,
      commit: normalized.commit,
      bytes: kept.bytes.byteLength,
      fromMirror: kept.source.fromMirror,
    };
  }

  /**
   * Refuses to go on when the caller aborted, the identity changed (sign-out, another account, a refused token) or
   * the one per-call deadline passed. Cancellation is checked before the deadline so a user's abort is never reported
   * as a timeout.
   */
  private throwIfFenced(
    request: IGithubBinaryAssetRequest,
    generation: number,
    identity: string,
    callerAborted: boolean,
    deadlineExpired: boolean,
    remaining: () => number,
    path: string,
  ): void {
    if (callerAborted || request.signal?.aborted) {
      throw new GithubBinaryAssetError(
        'cancelled',
        `The binary asset read for ${path} was cancelled.`,
      );
    }
    if (this.generation !== generation || this.identity() !== identity) {
      throw new GithubBinaryAssetError(
        'cancelled',
        `The binary asset read for ${path} was cancelled: the signed-in identity changed.`,
      );
    }
    if (deadlineExpired || remaining() <= 0) {
      throw new GithubBinaryAssetError(
        'timeout',
        `The binary asset read for ${path} passed its deadline.`,
      );
    }
  }

  private identity(): string {
    return githubIdentity(usableGithubToken(this.token()));
  }

  /** A sign-out, a refused token or another account: nothing of the old identity may answer or stay cached. */
  private switchIdentity(identity: string): void {
    this.generation += 1;
    this.abortInFlight();
    if (this.lastIdentity !== '') {
      this.dropIdentity(this.lastIdentity);
    }
    this.lastIdentity = identity;
  }

  /**
   * GitHub refused the token (401). It is dropped for the page (as `github-http.ts` does), the identity's bytes are
   * dropped, and reads on their way with it are aborted; the failing read still reports `unauthorised`.
   */
  private refuseToken(token: string, identity: string): void {
    rejectGithubUserToken(token);
    this.generation += 1;
    this.abortInFlight();
    this.dropIdentity(identity);
    this.lastIdentity = '';
  }

  private abortInFlight(): void {
    for (const controller of this.inFlight) {
      controller.abort();
    }
    this.inFlight.clear();
  }

  private dropIdentity(identity: string): void {
    for (const [key, kept] of [...this.cache]) {
      if (key.startsWith(`${identity}|`)) {
        this.cache.delete(key);
        this.cachedBytes -= kept.bytes.byteLength;
      }
    }
  }

  private keep(
    key: string,
    bytes: Uint8Array,
    source: IGithubBinaryAssetSource,
  ): void {
    const copy = new Uint8Array(bytes);
    this.cache.set(key, { bytes: copy, source });
    this.cachedBytes += copy.byteLength;
    for (const [oldKey, old] of this.cache) {
      if (
        this.cache.size <= MAX_CACHED_ASSETS &&
        this.cachedBytes <= MAX_CACHED_ASSET_BYTES
      ) {
        break;
      }
      if (oldKey === key) {
        continue;
      }
      this.cache.delete(oldKey);
      this.cachedBytes -= old.bytes.byteLength;
    }
    if (
      this.cache.size > MAX_CACHED_ASSETS ||
      this.cachedBytes > MAX_CACHED_ASSET_BYTES
    ) {
      // A single asset that does not fit the cache budget is still returned, just not kept.
      this.cache.delete(key);
      this.cachedBytes -= copy.byteLength;
    }
  }
}

function outcomeError(
  path: string,
  outcome: Exclude<GithubBinaryOutcome, { kind: 'ok' }>,
): GithubBinaryAssetError {
  switch (outcome.kind) {
    case 'unauthorised':
      return new GithubBinaryAssetError(
        'unauthorised',
        `GitHub refused the binary asset request for ${path} (401).`,
        outcome.status,
      );
    case 'refused':
      return new GithubBinaryAssetError(
        'refused',
        `GitHub refused the binary asset request for ${path} (${outcome.status}).`,
        outcome.status,
      );
    case 'rate-limited':
      return new GithubBinaryAssetError(
        'rate-limited',
        `GitHub rate-limited the binary asset request for ${path}.`,
        outcome.status,
      );
    case 'missing':
      return new GithubBinaryAssetError(
        'not-found',
        `The binary asset ${path} is not present at the requested commit.`,
        outcome.status,
      );
    case 'too-large':
      return new GithubBinaryAssetError(
        'too-large',
        `The binary asset ${path} is larger than the ${outcome.limitBytes}-byte read limit.`,
        undefined,
        outcome.limitBytes,
      );
    case 'empty':
      return new GithubBinaryAssetError(
        'empty',
        `The binary asset ${path} answered with no bytes.`,
      );
    case 'corrupt':
      return new GithubBinaryAssetError(
        'corrupt',
        `The binary asset ${path} answered with a malformed response: ${outcome.detail}`,
      );
    case 'timeout':
      return new GithubBinaryAssetError(
        'timeout',
        `The binary asset read for ${path} passed its deadline.`,
      );
    case 'cancelled':
      return new GithubBinaryAssetError(
        'cancelled',
        `The binary asset read for ${path} was cancelled.`,
      );
    case 'down':
      return new GithubBinaryAssetError(
        'unavailable',
        `Could not read the binary asset ${path} from GitHub.`,
        outcome.status,
      );
  }
}

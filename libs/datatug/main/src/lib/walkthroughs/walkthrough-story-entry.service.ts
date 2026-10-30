/**
 * One public story alias: public-source proof, exact original-byte read and
 * owner admission.
 *
 * A URL spelling, a registry entry and a `github.com` page are never proof that
 * a project (or one of its historical revisions) is publicly readable. This
 * module proves both required facts anonymously before it creates any
 * `WalkthroughProjectAuthority`:
 *
 * 1. the repository metadata says `private: false` and names the canonical
 *    owner/repository; this is necessary but not sufficient, because it says
 *    nothing about one exact historical revision;
 * 2. the exact pinned declaration bytes at the pinned commit are readable with
 *    no credential, and their SHA-256 equals the alias's published digest.
 *
 * Only after both facts does the local authority closure report
 * `public: true` to the existing `admitWalkthroughStoryChapter`. There is no
 * caller-provided public flag and no serialized scope DTO. A signed-in reader
 * is never consulted here: its success cannot prove public readability.
 */
import { Injectable, inject } from '@angular/core';
import { from } from 'rxjs';
import {
  asciiLowerCase,
  formatGithubProjectId,
} from '../nav/github-project-address';
import {
  GITHUB_API_HOST,
  GITHUB_RAW_HOST,
  type GithubFetch,
  type GithubOutcome,
  githubGet,
} from '../services/repo/github/github-http';
import {
  githubGetBinary,
  type GithubBinaryOutcome,
} from '../services/repo/github/github-binary-http';
import {
  GITHUB_FETCH,
  buildGithubRawUrl,
} from '../services/repo/github/github-project-reader.service';
import {
  GITHUB_REQUEST_TIMEOUT_MS,
  GITHUB_RESOLVE_TIMEOUT_MS,
  MAX_PROJECT_FILE_BYTES,
} from '../services/repo/github/github-read-limits';
import {
  firstValueFromOwned,
  WalkthroughConsumerAbortedError,
} from './walkthrough-abort';
import {
  WALKTHROUGH_LIMITS,
  walkthroughDeclarationPath,
} from './walkthrough-contract';
import {
  parseWalkthroughTrainingDeclaration,
  WALKTHROUGH_ID_PATTERN,
} from './walkthrough-declaration';
import {
  admitWalkthroughStoryChapter,
  type WalkthroughRouteDescriptor,
  type WalkthroughStoryRegistryEntry,
} from './walkthrough-envelope';
import {
  findWalkthroughStoryEntry,
  parseWalkthroughStoryRegistryEntries,
  walkthroughStoryChapterHref,
  walkthroughStoryProjectTarget,
  type WalkthroughStoryAliasFailureReason,
  type WalkthroughStoryInitialMode,
  type WalkthroughStoryProjectTargetOk,
} from './walkthrough-story-entry';
import { WALKTHROUGH_STORY_REGISTRY_ENTRIES } from './walkthrough-story-registry';
import {
  walkthroughDeclaredIdentity,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectIdentity,
} from './walkthrough-source';

export interface WalkthroughStoryEntryQuery {
  readonly storyId: string;
  readonly revision: string;
  readonly chapterId: string;
  readonly initialMode?: WalkthroughStoryInitialMode;
}

export type WalkthroughStoryEntryRefusalReason =
  | WalkthroughStoryAliasFailureReason
  | 'project-not-public'
  | 'declaration-unavailable'
  | 'declaration-mismatch'
  | 'chapter-not-declared'
  | 'not-admitted'
  | 'source-unavailable'
  | 'cancelled';

export type WalkthroughStoryEntryResult =
  | {
      readonly kind: 'ready';
      readonly route: WalkthroughRouteDescriptor;
      readonly href: string;
    }
  | {
      readonly kind: 'unavailable';
      readonly reason: WalkthroughStoryEntryRefusalReason;
      readonly message: string;
    };

function unavailable(
  reason: WalkthroughStoryEntryRefusalReason,
  message: string,
): WalkthroughStoryEntryResult {
  return { kind: 'unavailable', reason, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return (
    signal?.aborted === true || error instanceof WalkthroughConsumerAbortedError
  );
}

interface RepositoryProof {
  readonly ok: boolean;
  readonly reason?: WalkthroughStoryEntryRefusalReason;
  readonly message?: string;
}

/**
 * `IGithubReadInfo` carries no repository visibility, and this build has no
 * separate public-source owner port. This is the one narrow, credential-free
 * metadata read that can establish the current project scope. A 404, a private
 * repository, a refusal/limit and every other outcome are unavailable; there
 * is deliberately no token fallback.
 */
async function provePublicRepository(
  fetchFn: GithubFetch,
  target: WalkthroughStoryProjectTargetOk,
  signal: AbortSignal | undefined,
): Promise<RepositoryProof> {
  const url = `https://${GITHUB_API_HOST}/repos/${encodeURIComponent(target.org)}/${encodeURIComponent(target.repo)}`;
  let outcome: GithubOutcome;
  try {
    outcome = await firstValueFromOwned(
      from(
        githubGet(fetchFn, url, {
          maxBytes: MAX_PROJECT_FILE_BYTES,
          accept: 'application/vnd.github+json',
          timeoutMs: GITHUB_RESOLVE_TIMEOUT_MS,
        }),
      ),
      signal,
    );
  } catch (error) {
    return isAbort(error, signal)
      ? {
          ok: false,
          reason: 'cancelled',
          message: 'The story check was cancelled.',
        }
      : {
          ok: false,
          reason: 'project-not-public',
          message: 'GitHub did not confirm this story project as public.',
        };
  }
  if (outcome.kind === 'missing') {
    return {
      ok: false,
      reason: 'project-not-public',
      message:
        'This story project is not publicly readable: it is private, moved or does not exist.',
    };
  }
  if (outcome.kind === 'refused') {
    return {
      ok: false,
      reason: 'project-not-public',
      message:
        'GitHub refused the anonymous public check for this story project (a limit or a block).',
    };
  }
  if (outcome.kind !== 'ok') {
    return {
      ok: false,
      reason: 'project-not-public',
      message: 'GitHub did not answer the anonymous public check for this story project.',
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(outcome.text);
  } catch {
    return {
      ok: false,
      reason: 'project-not-public',
      message: 'GitHub returned an unreadable public check for this story project.',
    };
  }
  if (!isRecord(body)) {
    return {
      ok: false,
      reason: 'project-not-public',
      message: 'GitHub returned no repository record for this story project.',
    };
  }
  const privateValue = body['private'];
  if (typeof privateValue !== 'boolean' || privateValue !== false) {
    return {
      ok: false,
      reason: 'project-not-public',
      message:
        'This story project is not publicly readable. A private story cannot use a public alias.',
    };
  }
  const name = body['name'];
  if (typeof name !== 'string' || asciiLowerCase(name) !== target.repo) {
    return {
      ok: false,
      reason: 'project-not-public',
      message:
        'GitHub returned a repository name that does not match this story project.',
    };
  }
  const owner = body['owner'];
  if (!isRecord(owner)) {
    return {
      ok: false,
      reason: 'project-not-public',
      message: 'GitHub returned no repository owner for this story project.',
    };
  }
  const login = owner['login'];
  if (typeof login !== 'string' || asciiLowerCase(login) !== target.org) {
    return {
      ok: false,
      reason: 'project-not-public',
      message:
        'GitHub returned a repository owner that does not match this story project.',
    };
  }
  return { ok: true };
}

interface DeclarationProof {
  readonly ok: boolean;
  readonly bytes?: Uint8Array;
  readonly reason?: WalkthroughStoryEntryRefusalReason;
  readonly message?: string;
}

/**
 * The exact declaration bytes at the alias's immutable commit, read on
 * `raw.githubusercontent.com` with no credential, redirects refused and the
 * shared 64 KiB declaration cap. This one anonymous read is also the exact-byte
 * historical proof; no signed-in SourceReader resolution is involved.
 */
async function readAnonymousPinnedDeclaration(
  fetchFn: GithubFetch,
  entry: WalkthroughStoryRegistryEntry,
  target: WalkthroughStoryProjectTargetOk,
  signal: AbortSignal | undefined,
): Promise<DeclarationProof> {
  let url: string;
  try {
    url = buildGithubRawUrl(
      formatGithubProjectId({
        repo: target.repo,
        org: target.org,
        folder: target.folder,
        ref: target.commit,
      }),
      walkthroughDeclarationPath(entry.walkthroughId),
      target.commit,
    );
  } catch {
    return {
      ok: false,
      reason: 'source-unavailable',
      message: 'This story declaration has no exact original-byte address.',
    };
  }
  if (!url.startsWith(`https://${GITHUB_RAW_HOST}/`)) {
    return {
      ok: false,
      reason: 'source-unavailable',
      message: 'This story declaration has no exact GitHub original-byte address.',
    };
  }
  let outcome: GithubBinaryOutcome;
  try {
    outcome = await githubGetBinary(fetchFn, url, {
      maxBytes: WALKTHROUGH_LIMITS.maxDeclarationBytes,
      timeoutMs: GITHUB_REQUEST_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return {
      ok: false,
      reason: 'source-unavailable',
      message: 'The exact story declaration bytes could not be read.',
    };
  }
  switch (outcome.kind) {
    case 'ok':
      return { ok: true, bytes: outcome.bytes };
    case 'cancelled':
      return {
        ok: false,
        reason: 'cancelled',
        message: 'The story declaration read was cancelled.',
      };
    case 'missing':
      return {
        ok: false,
        reason: 'declaration-unavailable',
        message:
          'The story declaration is not available at its exact pinned commit. No newer revision is used.',
      };
    case 'refused':
    case 'rate-limited':
      return {
        ok: false,
        reason: 'project-not-public',
        message:
          'GitHub refused the anonymous read of the exact story declaration (a limit or a block).',
      };
    case 'too-large':
      return {
        ok: false,
        reason: 'declaration-unavailable',
        message: `The story declaration is larger than the ${WALKTHROUGH_LIMITS.maxDeclarationBytes}-byte limit.`,
      };
    case 'timeout':
      return {
        ok: false,
        reason: 'source-unavailable',
        message: 'The exact story declaration read timed out.',
      };
    case 'empty':
    case 'corrupt':
    case 'down':
    case 'unauthorised':
      return {
        ok: false,
        reason: 'source-unavailable',
        message: 'The exact story declaration bytes are unavailable.',
      };
  }
}

/**
 * The narrow local authority closure. It is created only after both anonymous
 * proofs, and it accepts exactly the alias's own canonical project URL. Its
 * `public: true` verdict is this module's source-derived conclusion, never a
 * registry field or a URL spelling.
 */
function admittedPublicStoryAuthority(
  entry: WalkthroughStoryRegistryEntry,
  target: WalkthroughStoryProjectTargetOk,
  declarationSha256: string,
): WalkthroughProjectAuthority {
  const identity: WalkthroughProjectIdentity = Object.freeze({
    ownerOpaque: Object.freeze({
      projectUrl: entry.projectUrl,
      org: target.org,
      repo: target.repo,
      folder: target.folder,
      commit: target.commit,
      declarationSha256,
    }),
  });
  const binding = Object.freeze({
    identity,
    canonicalUrl: entry.projectUrl,
    public: true,
    commit: target.commit,
    digestAddressed: false,
  });
  const refuseOtherAddress = (): never => {
    throw new Error(
      'The story authority admits only its own canonical project address.',
    );
  };
  return {
    bindProject: (raw: string) => {
      if (raw !== entry.projectUrl) return refuseOtherAddress();
      return binding;
    },
    admitProject: (raw: string) => {
      if (raw !== entry.projectUrl) return refuseOtherAddress();
      return identity;
    },
    equalProject: (left, right) => left.ownerOpaque === right.ownerOpaque,
  };
}

/**
 * Resolves one exact alias. No step falls back to another story, revision,
 * chapter, branch, `HEAD` or latest bytes. Transport is injectable so tests can
 * drive real bytes without a network; the closed registry parser and the final
 * owner admission are the production ones.
 */
export async function resolveWalkthroughStoryEntry(
  fetchFn: GithubFetch,
  registry: readonly Uint8Array[],
  query: WalkthroughStoryEntryQuery,
  signal?: AbortSignal,
): Promise<WalkthroughStoryEntryResult> {
  if (signal?.aborted) {
    return unavailable('cancelled', 'The story check was cancelled.');
  }
  const parsedRegistry = parseWalkthroughStoryRegistryEntries(registry);
  if (!parsedRegistry.ok) {
    return unavailable(
      'invalid-registry',
      'The bundled public story aliases are not in their closed published shape.',
    );
  }
  const entry = findWalkthroughStoryEntry(
    parsedRegistry.entries,
    query.storyId,
    query.revision,
  );
  if (entry === undefined) {
    return unavailable(
      'unknown-story',
      'This address does not name a published story revision. No other revision is opened.',
    );
  }
  if (!WALKTHROUGH_ID_PATTERN.test(query.chapterId)) {
    return unavailable(
      'invalid-chapter',
      'This address does not name a valid story chapter.',
    );
  }
  const target = walkthroughStoryProjectTarget(entry);
  if (!target.ok) {
    return unavailable(target.reason, target.message);
  }
  if (signal?.aborted) {
    return unavailable('cancelled', 'The story check was cancelled.');
  }

  const repository = await provePublicRepository(fetchFn, target, signal);
  if (!repository.ok) {
    return unavailable(
      repository.reason ?? 'project-not-public',
      repository.message ?? 'This story is not publicly readable.',
    );
  }
  if (signal?.aborted) {
    return unavailable('cancelled', 'The story check was cancelled.');
  }

  const declarationRead = await readAnonymousPinnedDeclaration(
    fetchFn,
    entry,
    target,
    signal,
  );
  if (!declarationRead.ok || declarationRead.bytes === undefined) {
    return unavailable(
      declarationRead.reason ?? 'source-unavailable',
      declarationRead.message ?? 'The exact story declaration is unavailable.',
    );
  }

  const parsed = parseWalkthroughTrainingDeclaration(
    entry.walkthroughId,
    declarationRead.bytes,
  );
  if (!parsed.accepted || parsed.definition === undefined) {
    return unavailable(
      'declaration-unavailable',
      parsed.newerClient
        ? 'This story declaration needs a newer DataTug client.'
        : (parsed.issues[0]?.message ??
          'This story declaration is not a valid closed /2 walkthrough.'),
    );
  }
  if (parsed.digest.toLowerCase() !== entry.declarationSha256) {
    return unavailable(
      'declaration-mismatch',
      'The exact story declaration bytes do not match the published content digest.',
    );
  }

  const declared = walkthroughDeclaredIdentity(parsed.definition);
  if (!declared.chapters.includes(query.chapterId)) {
    return unavailable(
      'chapter-not-declared',
      'This story revision does not declare the requested chapter.',
    );
  }

  const authority = admittedPublicStoryAuthority(
    entry,
    target,
    parsed.digest.toLowerCase(),
  );
  const admission = admitWalkthroughStoryChapter(
    entry,
    query.chapterId,
    declared,
    authority,
  );
  if (admission.route === undefined) {
    return unavailable(
      'not-admitted',
      admission.issues[0]?.message ??
        'This story alias is not admitted by its published declaration.',
    );
  }
  const href = walkthroughStoryChapterHref(
    entry,
    query.chapterId,
    query.initialMode,
  );
  if (href === undefined) {
    return unavailable(
      'non-canonical-project-url',
      'This story has no exact canonical chapter address.',
    );
  }
  return { kind: 'ready', route: admission.route, href };
}

/**
 * The route's one entry point. The production registry is bundled and
 * immutable; tests may narrow this class to a supplied registry while keeping
 * the real transport, parser and owner admission.
 */
@Injectable({ providedIn: 'root' })
export class WalkthroughStoryEntryService {
  private readonly fetchFn: GithubFetch = inject(GITHUB_FETCH);

  public load(
    query: WalkthroughStoryEntryQuery,
    signal?: AbortSignal,
  ): Promise<WalkthroughStoryEntryResult> {
    return resolveWalkthroughStoryEntry(
      this.fetchFn,
      this.registryEntries(),
      query,
      signal,
    );
  }

  protected registryEntries(): readonly Uint8Array[] {
    return WALKTHROUGH_STORY_REGISTRY_ENTRIES;
  }
}

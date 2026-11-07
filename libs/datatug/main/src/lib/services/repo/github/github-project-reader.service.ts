import { IEnvironmentPresentation } from '../../../models/definition/environments';
import { DestroyRef, Injectable, InjectionToken, inject } from '@angular/core';
import { Observable, defer, forkJoin, from, of, throwError } from 'rxjs';
import { map, mergeMap, switchMap, toArray } from 'rxjs/operators';
import { IParameterDef } from '../../../models/definition/parameter';
import type { IQueryDef } from '../../../models/definition/query-def';
import { IRecordsetDef } from '../../../models/definition/recordset';
import {
  IQueryBodyFile,
  selectTugqlBodyFile,
  TugqlBodyRepresentation,
} from './query-body-files';
import {
  GITHUB_DEFAULT_BRANCH_REF,
  GithubProjectIdError,
  IGithubProjectId,
  readGithubProjectId,
  splitGithubProjectId,
} from '../../../nav/github-project-address';
import {
  GITHUB_API_HOST,
  GITHUB_MIRROR_HOST,
  GITHUB_RAW_HOST,
  GithubFetch,
  GithubOutcome,
  githubGet,
} from './github-http';
import {
  ANONYMOUS_GITHUB_IDENTITY,
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
  GITHUB_USER_TOKEN,
  githubIdentity,
  usableGithubToken,
} from './github-user-token';
import { GITHUB_API_MEMORY } from './github-api-memory';
import {
  GITHUB_RESOLVE_TTL_MS,
  GithubSetTimer,
  IGithubFileStore,
  createLazyGithubFileStore,
  guardGithubFileStore,
  setGithubTimer,
} from './github-file-store-api';
import {
  GITHUB_RATE_LIMIT_MESSAGE,
  GithubFileTooLargeError,
  GithubProjectNotFoundError,
  GithubReadBudget,
  GithubReadError,
  GITHUB_RESOLVE_TIMEOUT_MS,
  MAX_PROJECT_FILE_BYTES,
  MAX_TREE_BYTES,
} from './github-read-limits';

export {
  GITHUB_RATE_LIMIT_MESSAGE,
  GithubFileTooLargeError,
  GithubProjectNotFoundError,
  GithubReadBudget,
  GithubReadError,
};
export { GithubReadLimitError } from './github-read-limits';

/**
 * `projectId` format every GitHub-store caller already relies on:
 * `"repo@org"`, `"repo@org@folder"` or `"repo@org@folder@ref"` — `folder` is
 * the repo-relative directory the project's `datatug-project.json` lives in,
 * defaulting to `"datatug"` for the historical convention (an empty folder,
 * `"repo@org@"`, is the repo root), and `ref` is a branch, tag or commit SHA
 * other than the default branch (absent = the default branch). See
 * `nav/github-project-address.ts` and design `demo-as-github-project.md`
 * 3.3. This is the ONE place this split happens — `datatug-store.service.github.ts`'s
 * `buildGithubProjectSummaryUrl` and `entity.service.ts`'s old
 * `getEntityFromGithub` each used to do their own two-part `split('@')`.
 */
export type { IGithubProjectId };

/**
 * Splits a project id (lenient, never throws). Owner and repo are
 * lower-cased (one project, one id); folder and ref keep their case. Reading
 * a project from GitHub goes through the strict reading instead
 * (`readGithubProjectId`), see {@link buildGithubRawUrl}.
 */
export function parseGithubProjectId(projectId: string): IGithubProjectId {
  return splitGithubProjectId(projectId);
}

function readableId(projectId: string): IGithubProjectId {
  const reading = readGithubProjectId(projectId);
  if (!reading.ok) {
    throw new GithubProjectIdError(
      reading.reason,
      `not a valid GitHub project id (${reading.reason}): ${projectId}`,
    );
  }
  return reading.id;
}

/**
 * The repo-relative path of a file of the project, every segment URL-encoded. An empty folder is the repo root (no
 * doubled slash). No file segment may be `.` or `..`: throws a {@link GithubProjectIdError} instead.
 */
function projectFilePath(folder: string, relativePath: string): string {
  const fileSegments = (relativePath ?? '').split('/').filter(Boolean);
  if (fileSegments.some((s) => s === '.' || s === '..')) {
    throw new GithubProjectIdError(
      'path',
      `not a valid project file path: ${relativePath}`,
    );
  }
  return [...(folder ? folder.split('/') : []), ...fileSegments]
    .map((s) => encodeURIComponent(s))
    .join('/');
}

/**
 * Raw-content URL for one file at `relativePath` (repo-relative to the
 * project's folder). An empty folder is the repo root (no doubled slash).
 * The revision is `revision` when given (the commit the reader pinned), else
 * the explicit ref of a four-part id (a branch, tag or commit), else `HEAD`:
 * the default branch, whatever it is called.
 *
 * Every folder and file segment is URL-encoded and none may be `.` or `..`;
 * an id that is not valid (see `readGithubProjectId`) or such a path throws
 * a {@link GithubProjectIdError} instead of building a URL.
 */
export function buildGithubRawUrl(
  projectId: string,
  relativePath: string,
  revision?: string,
): string {
  const { repo, org, folder, ref } = readableId(projectId);
  const path = projectFilePath(folder, relativePath);
  const rev = encodeURIComponent(revision ?? ref ?? GITHUB_DEFAULT_BRANCH_REF);
  return `https://raw.githubusercontent.com/${org}/${repo}/${rev}/${path}`;
}

/**
 * Throws a {@link GithubProjectIdError} unless the id is a valid GitHub
 * project id. Any ref is readable: files and listing both come from the one
 * commit the reader resolves for the id (design 4.5).
 */
export function assertReadableGithubProjectId(
  projectId: string,
): IGithubProjectId {
  return readableId(projectId);
}

/** One entry of a directory listing, as {@link GithubProjectReaderService.listDirectory} reports it. */
export interface IGithubDirEntry {
  readonly name: string;
  /** Repo-relative path (project-folder-prefixed), e.g. `"demo-project-1/entities/Album"`. */
  readonly path: string;
  readonly type: 'file' | 'dir';
}

export interface IGithubDbServerDefinitionFiles {
  readonly driverCount: number;
  readonly definitions: readonly {
    readonly driver: string;
    readonly id: string;
    /** Project-relative owning file path. Bodies and identity validation stay with the caller. */
    readonly path: string;
  }[];
}

interface IGithubGitTreeEntry {
  readonly path: string;
  readonly type: 'blob' | 'tree' | 'commit';
}

interface IGithubGitTreeResponse {
  readonly tree?: IGithubGitTreeEntry[];
  readonly truncated?: boolean;
}

/** Wire shape one query item's own `.query.json` (or legacy `.sql.json`) file decodes
 * to — deliberately the SAME flat shape `queries.service.ts`'s own (un-exported)
 * `IWireQueryItem` declares (structurally compatible, so `toQueryDef()`/`toQueryFolder()`
 * there accept values built from this file's types with no adapter of their own needed
 * here): datatug-cli's `GET /queries/all_queries`/`get_query` responses, and this
 * GitHub reader, both ultimately describe the same on-disk `datatug.QueryDef` JSON. */
export interface IGithubWireQueryItem {
  readonly createdAt?: string;
  tags?: string[];
  semanticModel?: IQueryDef['semanticModel'];
  comparison?: IQueryDef['comparison'];
  targets?: IQueryDef['targets'];
  id: string;
  title?: string;
  type: string;
  text?: string;
  /** Set by the GitHub reader from the body file name; see ./query-body-files.ts. */
  representation?: 'text' | 'yaml';
  draft?: boolean;
  connectionId?: string;
  parameters?: IParameterDef[];
  relationshipBindings?: IQueryDef['relationshipBindings'];
  dbModel?: string;
  recordsets?: IRecordsetDef[];
  federation?: IQueryDef['federation'];
  publicData?: IQueryDef['publicData'];
}

export interface IGithubWireQueryFolder {
  id: string;
  title?: string;
  folders?: IGithubWireQueryFolder[];
  items?: IGithubWireQueryItem[];
}

export interface IGithubTableEntry {
  schema: string;
  name: string;
  dbType: string;
}

export interface IGithubCatalogTables {
  tables: IGithubTableEntry[];
  views: IGithubTableEntry[];
}

export interface IGithubEnvDbServer {
  id: string;
  driver: string;
  host: string;
  port?: number;
  path?: string;
  catalogs?: string[];
}

export interface IGithubEnvironmentSummary {
  presentation?: IEnvironmentPresentation;
  editionConnections?: string[];
  id: string;
  title: string;
  dbServers?: IGithubEnvDbServer[];
}

interface IGithubEnvDbServerFile {
  driver: string;
  host?: string;
  port?: number;
  path?: string;
  catalogs?: string[];
}

interface IGithubEnvFile {
  presentation?: IEnvironmentPresentation;
  editionConnections?: string[];
  id?: string;
  title?: string;
  dbServers?: IGithubEnvDbServerFile[];
}

interface IGithubCatalogFile {
  driver?: string;
  dbModel?: string;
}

interface IGithubBoardFile {
  title?: string;
  folder?: string;
  tags?: string[];
  rows?: unknown[];
  parameters?: unknown[];
  requiredParams?: string[][];
}

interface IGithubEntityFile {
  id?: string;
  extends?: { def: string };
  fields?: unknown[];
  [key: string]: unknown;
}

/** The `fetch` every read of a GitHub project goes through. Injected so a test answers without a network. */
export const GITHUB_FETCH = new InjectionToken<GithubFetch>('GITHUB_FETCH', {
  providedIn: 'root',
  factory: () => (url, init) => globalThis.fetch(url, init),
});

/** The clock the reader's 5-minute memory of a resolved commit uses (ms since the epoch). */
export const GITHUB_CLOCK = new InjectionToken<() => number>('GITHUB_CLOCK', {
  providedIn: 'root',
  factory: () => () => Date.now(),
});

/**
 * The persistent cache: a database of its own, opened on first use from a chunk of its own (see
 * `github-file-store.ts`). Provide `NO_GITHUB_FILE_STORE` to read with no cache.
 */
export const GITHUB_FILE_STORE = new InjectionToken<IGithubFileStore>(
  'GITHUB_FILE_STORE',
  {
    providedIn: 'root',
    factory: () =>
      createLazyGithubFileStore(() =>
        import('./github-file-store').then((m) =>
          m.openGithubFileStore(globalThis.indexedDB, () => Date.now()),
        ),
      ),
  },
);

/**
 * The timer the reader gives its persistent cache to answer by (see `guardGithubFileStore`). Injected so a test fires
 * it by hand instead of waiting.
 */
export const GITHUB_TIMER = new InjectionToken<GithubSetTimer>('GITHUB_TIMER', {
  providedIn: 'root',
  factory: () => setGithubTimer,
});

/**
 * Which commit a read of a project came to use (design 4.5, the degrade table):
 * - `given`: a full commit SHA in the id; no call was made. Never taken for a trusted project.
 * - `resolved`: GitHub answered which commit the ref (or the default branch) is now, or answered within the last
 *   5 minutes.
 * - `remembered`: the resolve call was refused or failed; an earlier answer is used. It may not be the latest.
 * - `unresolved`: refused or failed, nothing remembered. Reads are of `HEAD` (or the ref) as it is, kept in memory
 *   for this visit only.
 * - `missing`: the repository or the ref does not exist.
 * - `moved`: GitHub answered with a redirect (a renamed or moved repository). Refused.
 */
export type GithubCommitState =
  'given' | 'resolved' | 'remembered' | 'unresolved' | 'missing' | 'moved';

export interface IGithubCommitResolution {
  readonly state: GithubCommitState;
  /** The commit every file and the listing of the project are read at; absent for `unresolved`, `missing`, `moved`. */
  readonly sha?: string;
}

/** What the "sources" line of a run says about where the project came from (design 4.5, 4.6). */
export interface IGithubReadInfo {
  readonly org: string;
  readonly repo: string;
  readonly state: GithubCommitState;
  /** The commit read, when there is one. */
  readonly commit?: string;
  /** Some file was served by the jsDelivr mirror, not by GitHub's file host. */
  readonly fromMirror: boolean;
  /** The commit may not be the latest: remembered, or not resolved at all. */
  readonly mayBeStale: boolean;
}

export interface IGithubReadOptions {
  /** Counts the files one run reads and refuses the one past the limit (design 3.6: 40 per run). */
  readonly budget?: GithubReadBudget;
}

/** A 40-character commit SHA. */
const COMMIT_SHA = /^[0-9a-f]{40}$/i;

/** The listing of a commit is kept in the file cache under this name; no file path can be it (`#` is encoded). */
const TREE_CACHE_PATH = '#tree';
/** The cache entry of a listing GitHub answered in full (not truncated): what an inventory that must be complete reads. */
const COMPLETE_TREE_CACHE_PATH = '#complete-tree-v1';
/**
 * How many listings at a commit this page keeps in memory: a listing at a commit never changes, so a second reader of
 * it (the quick search's complete inventory, the meanings of the project at its own commit) asks GitHub nothing.
 */
const MAX_PINNED_TREES_IN_MEMORY = 4;

/** The file that makes a folder a project. A project that is not there yet is not remembered as absent. */
const PROJECT_FILE_NAME = 'datatug-project.json';

function isProjectFile(path: string): boolean {
  return path === PROJECT_FILE_NAME || path.endsWith(`/${PROJECT_FILE_NAME}`);
}

/** What a read answers when the visit has moved to another commit while it was asking: read again. */
const STALE = Symbol('stale commit');

/** How many times a read that failed at an old commit is read again at the new one (the visit moves once, in practice). */
const MAX_REREADS_AFTER_FAILURE = 3;

/**
 * What asking GitHub again about a remembered commit came to: the visit `moved` to another commit; the commit
 * `stands` (GitHub named it again); or GitHub did not answer, `refused` (a limit) or `unanswered` (a failure, a timeout).
 */
type GithubDoubtOutcome = 'moved' | 'stands' | 'refused' | 'unanswered';

/** A commit, and whether it is what an earlier answer said rather than what GitHub said in this visit. */
interface IGithubResolvedCommit extends IGithubCommitResolution {
  /** For `unresolved`: GitHub refused the call (a limit, a block), as opposed to failing or not answering. */
  readonly refused?: boolean;
  /**
   * The commit is a remembered answer (of the last 5 minutes, or of an earlier visit when GitHub would not answer),
   * so it may be one that no longer exists.
   */
  readonly remembered: boolean;
}

function isTreeEntry(entry: unknown): entry is IGithubGitTreeEntry {
  const { path, type } = (entry ?? {}) as Partial<IGithubGitTreeEntry>;
  return (
    typeof path === 'string' &&
    (type === 'blob' || type === 'tree' || type === 'commit')
  );
}

/** A listing out of the cache, or `undefined` when what was kept is not a listing (then it is read again). */
function readCachedTree(text: string): IGithubGitTreeEntry[] | undefined {
  try {
    const tree: unknown = JSON.parse(text);
    return Array.isArray(tree) && tree.every(isTreeEntry) ? tree : undefined;
  } catch {
    return undefined;
  }
}

/** A read in progress or finished. `done` is set in the same step as the answer, so a move of the visit is never between. */
interface IGithubRead<T> {
  promise: Promise<T>;
  done: boolean;
}

function startRead<T>(
  run: (read: IGithubRead<T>) => Promise<T>,
): IGithubRead<T> {
  const read = { done: false } as IGithubRead<T>;
  read.promise = run(read);
  return read;
}

/** Everything read for one `owner/repo@ref` during this page load: one commit, one listing, the files. */
/**
 * Who a read asks GitHub as: anonymous, or the signed-in user (by the fingerprint of the token, never the token in a
 * key). Every answer of `api.github.com` is kept for its own identity only: a listing read with a token (which may be
 * of a private repository) is never served to another identity, and is never written to the persistent cache.
 */
interface IGithubAuth {
  readonly identity: string;
  readonly token?: string;
}

interface IGithubSession {
  readonly auth: IGithubAuth;
  readonly org: string;
  readonly repo: string;
  readonly ref?: string;
  /** Asks again which commit the id names; `fresh` ignores what is remembered. */
  readonly resolve: (fresh: boolean) => Promise<IGithubResolvedCommit>;
  /**
   * The commit every read of the session is at. Replaced when GitHub, asked again about a remembered commit, names
   * another one: the visit then moves whole to it (see {@link GithubProjectReaderService.moveTo}).
   */
  commit: Promise<IGithubResolvedCommit>;
  /** How many times the visit has moved to another commit: a read that began before a move is read again after it. */
  epoch: number;
  mirrorUsed: boolean;
  tree?: IGithubRead<IGithubGitTreeEntry[]>;
  completeTree?: IGithubRead<IGithubGitTreeEntry[]>;
  readonly files: Map<string, IGithubRead<string | undefined>>;
  readonly json: Map<string, Promise<unknown>>;
}

/**
 * Read-only project-file reader for the GitHub store (`STORE_ID_GITHUB_COM`
 * / `STORE_TYPE_GITHUB`) — every project page's data source when a project
 * lives at `store/github.com/project/<repo>@<org>@<folder>`, since there is
 * no CLI agent to ask. `DatatugStoreGithubService` (this directory's own
 * `IDatatugStoreService` implementation) and each per-domain service that
 * already switches on store type (`EnvironmentService`, `EntityService`,
 * `QueriesService`, `DatatugBoardService`, `DbServerService`) inject this
 * directly for their GitHub branch, rather than duplicating URL-building or
 * directory-walking logic — this is the ONE place both live (founder
 * ruling 2026-09-11: "Not a single page is loading from side menu without
 * error").
 *
 * How a project is read (design `demo-as-github-project.md` 4.5):
 *  1. ONE call resolves the commit: `api.github.com/repos/<o>/<r>/commits/<ref or HEAD>`. A full SHA in the id
 *     skips it (never for a trusted project: a trusted run reads what GitHub says the default branch is now).
 *     The answer is remembered for 5 minutes, across page loads.
 *  2. The listing (`git/trees/<sha>?recursive=1`, ONE call per repo; every "list a directory" is a filter over it,
 *     never the contents API, which costs a rate-limited call per folder — unauthenticated `api.github.com` access
 *     is capped at 60 requests/hour per IP, {@link GITHUB_RATE_LIMIT_MESSAGE}) and every file
 *     (`raw.githubusercontent.com/<o>/<r>/<sha>/<path>`) come from that one commit, so a push in the middle of a
 *     visit cannot mix two versions.
 *  3. What was read is kept in a database of its own, keyed by commit: a commit's files never change, so a browser
 *     never fetches one twice. Bounded (20 MB, 20 repos, two commits per repo).
 *  4. A refused, failed or timed-out read from the file host is tried again from jsDelivr, same commit.
 *  5. When the resolve call fails, the reads degrade, never stop: see {@link GithubCommitState}.
 *  6. A commit that was only remembered (an answer of the last 5 minutes, or of an earlier visit) is doubted when
 *     its listing is 404 or 422, or when the project file is 404 at it (whatever else was read or kept at it); any
 *     other 404 is an absent file. Doubting it asks GitHub again, once; if GitHub names another commit the whole visit
 *     moves to it (nothing read at the old one is served afterwards, and no read is delivered while the question is
 *     on its way), if it names the same one the commit stands. If it does not answer (refused, failed, timed out) the
 *     remembered commit is kept for the visit and the listing fails with the error of a refused listing, never an
 *     empty list; an answer that was not given is not remembered, so a later read asks again. What was remembered is
 *     dropped only when GitHub has answered.
 * Also: no credentials, no redirect followed (a renamed or moved repository is "No DataTug project here"), a
 * 256 KB cap per project file checked on the bytes received, at most 40 distinct files per run
 * ({@link GithubReadBudget}).
 *
 * Everything is also cached in memory per `(org/repo@ref)` for the lifetime of this singleton
 * (`providedIn: 'root'`), so navigating between project pages never re-reads the same directory or file twice in
 * one session.
 */
@Injectable({ providedIn: 'root' })
export class GithubProjectReaderService {
  private readonly fetchFn = inject(GITHUB_FETCH);
  private readonly now = inject(GITHUB_CLOCK);
  /** The signed-in user's GitHub token, when there is one: sent with the two `api.github.com` calls of a read. */
  private readonly userToken = inject(GITHUB_USER_TOKEN);
  /** The anonymous limit and the conditional answers, remembered across page loads (see `github-api-memory.ts`). */
  private readonly apiMemory = inject(GITHUB_API_MEMORY);
  /**
   * Listing calls by address: one call however many ask at once, and an answer at a commit (immutable) kept for the
   * page, bounded by {@link MAX_PINNED_TREES_IN_MEMORY}. Anything else is dropped once answered.
   */
  private readonly treeCalls = new Map<string, Promise<GithubOutcome>>();
  /** The identity of the last read: when it changes (sign-out, another account), what the old one read is dropped. */
  private lastIdentity = ANONYMOUS_GITHUB_IDENTITY;
  // Successful immutable bytes only; logical ref sessions and their failures stay separate.
  private readonly immutableBytes = new Map<
    string,
    { text: string; bytes: number }
  >();
  private immutableByteCount = 0;
  private authorityGeneration = 0;

  private clearImmutableBytes(): void {
    this.authorityGeneration++;
    this.immutableBytes.clear();
    this.immutableByteCount = 0;
  }

  private rememberedBytes(key: string): string | undefined {
    const entry = this.immutableBytes.get(key);
    if (!entry) return undefined;
    this.immutableBytes.delete(key);
    this.immutableBytes.set(key, entry);
    return entry.text;
  }

  private rememberBytes(key: string, text: string): void {
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > MAX_PROJECT_FILE_BYTES) return;
    const previous = this.immutableBytes.get(key);
    if (previous) this.immutableByteCount -= previous.bytes;
    this.immutableBytes.delete(key);
    this.immutableBytes.set(key, { text, bytes });
    this.immutableByteCount += bytes;
    while (
      this.immutableBytes.size > 128 ||
      this.immutableByteCount > 2 * 1024 * 1024
    ) {
      const oldest = this.immutableBytes.keys().next().value;
      if (oldest === undefined) break;
      const entry = this.immutableBytes.get(oldest);
      if (entry) this.immutableByteCount -= entry.bytes;
      this.immutableBytes.delete(oldest);
    }
  }

  constructor() {
    // Sign-out, another account, or a replaced/forgotten/refused credential:
    // what the old token read goes now, not at the next read. The app identity
    // can stay the same across the last three, so the token identity is what
    // the handler re-reads.
    const signedOut = () => {
      this.clearImmutableBytes();
      this.apiMemory.dropConditional();
      void this.auth();
    };
    globalThis.addEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
    globalThis.addEventListener?.(GITHUB_AUTHORITY_CHANGED_EVENT, signedOut);
    inject(DestroyRef).onDestroy(() => {
      this.clearImmutableBytes();
      globalThis.removeEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
      globalThis.removeEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        signedOut,
      );
    });
  }
  // A cache that does not answer is no cache (see `guardGithubFileStore`): no read waits for it for long.
  private readonly store = guardGithubFileStore(
    inject(GITHUB_FILE_STORE),
    inject(GITHUB_TIMER),
  );

  private readonly sessions = new Map<string, IGithubSession>();
  private readonly modificationCalls = new WeakMap<
    IGithubSession,
    Map<string, Promise<string | undefined>>
  >();
  /**
   * The answer of asking again about each remembered commit that was doubted: whether the visit moved to another
   * commit or the commit stands. Asked once per commit, whoever doubts it and however often, once GitHub has answered:
   * an answer that was not given is not kept (see {@link askAgain}).
   */
  private readonly doubts = new WeakMap<
    IGithubResolvedCommit,
    Promise<GithubDoubtOutcome>
  >();
  /** How many times each repository (`owner/repo`, lower case) has been forgotten: see {@link forget}. */
  private readonly generations = new Map<string, number>();

  /**
   * Forgets what this browser knows of a repository, so the next read asks GitHub again which commit it is at: the
   * visit's commit, files and listing, and the answer remembered for 5 minutes (at every ref). Called when a project
   * was just committed to the repository, which would otherwise stay "missing" until the memory expires. Files and
   * listings kept by commit are not touched: a commit's content never changes. A resolve that began before this call
   * does not remember its answer after it.
   */
  public async forget(org: string, repo: string): Promise<void> {
    const repoKey = `${org}/${repo}`.toLowerCase();
    this.generations.set(repoKey, this.generation(repoKey) + 1);
    for (const key of [...this.sessions.keys()]) {
      if (key.slice(key.indexOf('|') + 1).startsWith(`${repoKey}@`)) {
        this.sessions.delete(key);
      }
    }
    await this.store.forgetResolved(repoKey);
  }

  private generation(repoKey: string): number {
    return this.generations.get(repoKey) ?? 0;
  }

  // ---------------------------------------------------------------------
  // The commit: one per repo and ref, resolved once
  // ---------------------------------------------------------------------

  private sessionKey(id: IGithubProjectId, auth: IGithubAuth): string {
    return `${auth.identity}|${id.org}/${id.repo}@${id.ref ?? GITHUB_DEFAULT_BRANCH_REF}`;
  }

  /**
   * Who reads now. When that is no longer who read before (signed out, another account, a refused token), everything
   * read with the earlier token is dropped from memory: its visits and its listings. Anonymous reads are kept.
   */
  private auth(): IGithubAuth {
    const token = usableGithubToken(this.userToken());
    const identity = githubIdentity(token);
    if (identity !== this.lastIdentity) {
      this.dropIdentity(this.lastIdentity);
      this.lastIdentity = identity;
    }
    return token ? { identity, token } : { identity };
  }

  /** Drops private sessions for `identity`; shared-byte authority is invalidated for every call. */
  public dropIdentity(identity: string): void {
    // Also invalidates in-flight insertions, even if the same identity returns later.
    this.clearImmutableBytes();
    if (identity === ANONYMOUS_GITHUB_IDENTITY) return;
    this.apiMemory.dropConditional(identity);
    for (const key of [...this.sessions.keys()]) {
      if (key.startsWith(`${identity}|`)) this.sessions.delete(key);
    }
    for (const key of [...this.treeCalls.keys()]) {
      if (key.startsWith(`${identity}|`)) this.treeCalls.delete(key);
    }
  }

  /**
   * Changes whenever the commit this visit reads a project at is replaced: the visit moved to another commit (GitHub,
   * asked again, named one), the repository was forgotten, or who reads changed (a sign-in, a sign-out, another
   * account: what one identity read is never kept for another). A caller that keeps something it read (the summary of
   * the project, the quick-search snapshot) drops it when this is not what it was when it read it. Starts no read.
   * Throws for an id that is not valid.
   */
  public visitEpoch(projectId: string): string {
    const id = readableId(projectId);
    const repoKey = `${id.org}/${id.repo}`.toLowerCase();
    const auth = this.auth();
    const session = this.sessions.get(this.sessionKey(id, auth));
    return `${auth.identity}.${this.generation(repoKey)}.${session?.epoch ?? 0}`;
  }

  private session(id: IGithubProjectId): IGithubSession {
    const auth = this.auth();
    const key = this.sessionKey(id, auth);
    let session = this.sessions.get(key);
    if (!session) {
      const resolve = (fresh: boolean) => this.resolveCommit(id, fresh, auth);
      session = {
        auth,
        org: id.org,
        repo: id.repo,
        ref: id.ref,
        resolve,
        commit: resolve(false),
        epoch: 0,
        mirrorUsed: false,
        files: new Map(),
        json: new Map(),
      };
      this.sessions.set(key, session);
    }
    return session;
  }

  private async resolveCommit(
    id: IGithubProjectId,
    fresh: boolean,
    auth: IGithubAuth,
  ): Promise<IGithubResolvedCommit> {
    const { org, repo, ref } = id;
    if (ref && COMMIT_SHA.test(ref)) {
      // A commit in the id is read as it is, with no call. No trusted project can have one: the trust decision
      // (`isTrustedGithubProject`, nav/github-project-address.ts) refuses every ref but `HEAD`, so a trusted run
      // never takes a commit from its address and always reads what GitHub says the default branch is now.
      return { state: 'given', sha: ref.toLowerCase(), remembered: false };
    }
    const memoKey = `${org}/${repo}@${ref ?? GITHUB_DEFAULT_BRANCH_REF}`;
    const repoKey = `${org}/${repo}`.toLowerCase();
    const generation = this.generation(repoKey);
    // The persistent memory of resolved commits is the anonymous reader's only: an answer given to a token (it may be
    // of a private repository) is neither read from it nor written to it.
    const persist = !auth.token;
    const memo =
      fresh || !persist ? undefined : await this.store.getResolved(memoKey);
    const now = this.now();
    if (memo) {
      const age = now - memo.at;
      if (age >= 0 && age < GITHUB_RESOLVE_TTL_MS) {
        return { state: 'resolved', sha: memo.sha, remembered: true };
      }
    }
    const out = await githubGet(
      this.fetchFn,
      `https://${GITHUB_API_HOST}/repos/${org}/${repo}/commits/${encodeURIComponent(ref ?? GITHUB_DEFAULT_BRANCH_REF)}`,
      {
        maxBytes: 1024,
        accept: 'application/vnd.github.sha',
        detectMoved: true,
        timeoutMs: GITHUB_RESOLVE_TIMEOUT_MS,
        token: auth.token,
        memory: this.apiMemory,
        now: this.now,
      },
    );
    if (out.kind === 'ok') {
      const sha = out.text.trim().toLowerCase();
      if (COMMIT_SHA.test(sha)) {
        if (persist && this.generation(repoKey) === generation) {
          // Not when the repository was forgotten while this was asking: the answer is of the visit, not the memory.
          await this.store.putResolved(memoKey, { sha, at: now });
        }
        return { state: 'resolved', sha, remembered: false };
      }
    } else if (out.kind === 'moved' || out.kind === 'missing') {
      if (persist && (fresh || memo)) {
        // GitHub has answered that there is no such ref (or that the repository moved): what was remembered of it is
        // of no use. Only now, and only this ref's.
        await this.store.dropResolved(memoKey);
      }
      return { state: out.kind, remembered: false };
    }
    return memo
      ? { state: 'remembered', sha: memo.sha, remembered: true }
      : {
          state: 'unresolved',
          remembered: false,
          refused: out.kind === 'refused',
        };
  }

  /**
   * GitHub answered 404 or 422 for the listing of a commit that was only remembered, or 404 for its project file: the
   * repository may have been rewritten since the answer was kept, or the project may have been created after it. The
   * question is asked again, once per commit (what is asked is never remembered before GitHub has answered it).
   * `moved` when GitHub names another commit: the visit has moved to it and the read must be redone. `stands` when
   * GitHub names the same one (it exists, so the 404 is an absent file). When GitHub does not answer (the refusal, the
   * failure, the timeout) the remembered commit is kept for the visit, nothing about it is remembered, and the
   * question is not either: the next read that doubts the commit asks again.
   */
  private doubt(
    session: IGithubSession,
    commit: IGithubResolvedCommit,
  ): Promise<GithubDoubtOutcome> {
    let asked = this.doubts.get(commit);
    if (!asked) {
      asked = this.askAgain(session, commit);
      this.doubts.set(commit, asked);
    }
    return asked;
  }

  private async askAgain(
    session: IGithubSession,
    commit: IGithubResolvedCommit,
  ): Promise<GithubDoubtOutcome> {
    const answer = await session.resolve(true);
    if (answer.state === 'unresolved') {
      this.doubts.delete(commit); // not answered: not kept, so the next read asks again
      return answer.refused ? 'refused' : 'unanswered';
    }
    if (answer.sha === commit.sha) {
      session.commit = Promise.resolve(answer); // the same commit, now known to be what GitHub says
      return 'stands';
    }
    this.moveTo(session, answer);
    return 'moved';
  }

  /**
   * One visit never serves two commits: the session goes on at `commit`, and what was read at the old one is
   * forgotten, the listing, files and decoded JSON alike. Reads still on their way are kept, and read again at the
   * new commit when they come back (see `epoch`); so is the JSON decoded from a text still on its way.
   */
  private moveTo(session: IGithubSession, commit: IGithubResolvedCommit): void {
    session.commit = Promise.resolve(commit);
    session.epoch++;
    session.mirrorUsed = false;
    if (session.completeTree?.done) session.completeTree = undefined;
    if (session.tree?.done) {
      session.tree = undefined;
    }
    for (const [path, read] of session.files) {
      if (read.done) {
        session.files.delete(path);
      }
    }
    for (const path of session.json.keys()) {
      // What was decoded is of the text it was made from: kept only while that text is still on its way.
      if (session.files.get(path)?.done !== false) {
        session.json.delete(path);
      }
    }
  }

  /**
   * Where a project is read from: the commit and how it was found, and whether the mirror had to be used. The
   * commit is resolved when this emits, so the answer is complete once the project has been read.
   */
  public readInfo(projectId: string): Observable<IGithubReadInfo> {
    return defer(() => {
      const session = this.session(readableId(projectId));
      return from(
        (async (): Promise<IGithubReadInfo> => {
          let c = await session.commit;
          const doubted = this.doubts.get(c);
          if (doubted) {
            // A question about the commit is on its way: it is not named before GitHub has answered (the wait is bounded).
            await doubted;
            c = await session.commit;
          }
          return {
            org: session.org,
            repo: session.repo,
            state: c.state,
            commit: c.sha,
            fromMirror: session.mirrorUsed,
            mayBeStale: c.state === 'remembered' || c.state === 'unresolved',
          };
        })(),
      );
    });
  }

  // ---------------------------------------------------------------------
  // Low-level: tree (directory listing) + raw file content
  // ---------------------------------------------------------------------

  private getTree(
    projectId: string,
    requireComplete = false,
  ): Observable<IGithubGitTreeEntry[]> {
    return defer(() => {
      const session = this.session(readableId(projectId));
      const key = requireComplete ? 'completeTree' : 'tree';
      let tree = session[key];
      if (!tree) {
        tree = startRead<IGithubGitTreeEntry[]>((read) =>
          this.loadTree(session, read, requireComplete),
        );
        const started = tree;
        session[key] = started;
        started.promise.catch(() => {
          if (session[key] === started) {
            session[key] = undefined;
          }
        });
      }
      return from(tree.promise);
    });
  }

  /**
   * Reads at the commit the session is at, and delivers only what is of the commit the visit stays at: a read that
   * completes while GitHub is being asked whether that commit is still the one waits for the answer (bounded by the
   * time the question is given), and a read the visit moved away from is read again at the new commit, whether it
   * completed or failed. `read.done` is set in the same step as the answer.
   */
  private async readAtCommit<T>(
    session: IGithubSession,
    read: IGithubRead<T>,
    readAt: (
      commit: IGithubResolvedCommit,
      epoch: number,
    ) => Promise<T | typeof STALE>,
  ): Promise<T> {
    let failures = 0;
    try {
      for (;;) {
        const epoch = session.epoch;
        const commit = await session.commit;
        let value: T | typeof STALE = STALE;
        let failure: { readonly error: unknown } | undefined;
        try {
          value = await readAt(commit, epoch);
        } catch (error) {
          failure = { error };
        }
        await this.doubts.get(commit);
        if (session.epoch === epoch) {
          if (failure) {
            throw failure.error;
          }
          if (value !== STALE) {
            read.done = true;
            return value;
          }
        } else if (failure && ++failures > MAX_REREADS_AFTER_FAILURE) {
          throw failure.error;
        }
      }
    } catch (err) {
      read.done = true;
      throw err;
    }
  }

  private loadTree(
    session: IGithubSession,
    read: IGithubRead<IGithubGitTreeEntry[]>,
    requireComplete = false,
  ): Promise<IGithubGitTreeEntry[]> {
    return this.readAtCommit(session, read, (commit) =>
      this.loadTreeAt(session, commit, requireComplete),
    );
  }

  private async loadTreeAt(
    session: IGithubSession,
    commit: IGithubResolvedCommit,
    requireComplete = false,
  ): Promise<IGithubGitTreeEntry[] | typeof STALE> {
    if (
      requireComplete &&
      (!commit.sha ||
        !COMMIT_SHA.test(commit.sha) ||
        commit.refused ||
        ['missing', 'moved', 'unresolved'].includes(commit.state))
    )
      throw new Error('Complete project inventory unavailable');
    const treeCachePath = requireComplete
      ? COMPLETE_TREE_CACHE_PATH
      : TREE_CACHE_PATH;
    if (commit.state === 'missing' || commit.state === 'moved') {
      return [];
    }
    // A listing asked with a token stays in this page's memory, for that identity only (see `IGithubAuth`).
    const commitKey =
      commit.sha && !session.auth.token
        ? `${session.org}/${session.repo}@${commit.sha}`
        : undefined;
    if (commitKey) {
      const hit = await this.store.getFile(commitKey, treeCachePath);
      const kept = hit?.text ? readCachedTree(hit.text) : undefined;
      if (kept) {
        return kept;
      }
    }
    const revision = commit.sha ?? session.ref ?? GITHUB_DEFAULT_BRANCH_REF;
    const out = await this.treeCall(
      `https://${GITHUB_API_HOST}/repos/${session.org}/${session.repo}/git/trees/${encodeURIComponent(revision)}?recursive=1`,
      !!commit.sha,
      session.auth,
    );
    switch (out.kind) {
      case 'ok': {
        const response = JSON.parse(out.text) as IGithubGitTreeResponse;
        const complete =
          response.truncated === false &&
          Array.isArray(response.tree) &&
          response.tree.every(isTreeEntry);
        if (requireComplete && !complete)
          throw new Error('Complete project inventory unavailable');
        const tree = (response.tree || []).map(({ path, type }) => ({
          path,
          type,
        }));
        if (commitKey) {
          // One call answers both listings: the complete one is kept too when GitHub gave it in full, so an inventory
          // that must be complete (the quick search) is not asked of GitHub a second time, now or on a later visit.
          const kept = { text: JSON.stringify(tree), bytes: out.bytes };
          await this.store.putFile(commitKey, TREE_CACHE_PATH, kept);
          if (complete) {
            await this.store.putFile(commitKey, COMPLETE_TREE_CACHE_PATH, kept);
          }
        }
        return tree;
      }
      case 'missing': {
        if (requireComplete)
          throw new Error('Complete project inventory unavailable');
        // A remembered commit that the listing does not know may be gone: ask again which commit it is.
        const outcome = commit.remembered
          ? await this.doubt(session, commit)
          : 'stands';
        if (outcome === 'moved') {
          return STALE;
        }
        // GitHub was not asked or did not answer, and the listing of the commit is not to be had: not an empty
        // project, a failed read (no fallback to `HEAD`: that is not the commit the rest of the visit reads).
        if (outcome === 'refused') {
          throw new Error(GITHUB_RATE_LIMIT_MESSAGE);
        }
        if (outcome === 'unanswered') {
          throw new GithubReadError('the project listing', [GITHUB_API_HOST]);
        }
        return [];
      }
      case 'moved':
        if (requireComplete)
          throw new Error('Complete project inventory unavailable');
        return [];
      case 'refused':
        throw new Error(GITHUB_RATE_LIMIT_MESSAGE);
      case 'too-large':
        throw new GithubFileTooLargeError(
          'the project listing',
          MAX_TREE_BYTES,
        );
      default:
        throw new GithubReadError('the project listing', [GITHUB_API_HOST]);
    }
  }

  /**
   * The listing call at `url`: shared by every reader that asks while it is on its way, and kept for the page when it
   * is at a commit (`pinned`) and GitHub answered it. Carries the user's token, when there is one.
   */
  private treeCall(
    url: string,
    pinned: boolean,
    auth: IGithubAuth,
  ): Promise<GithubOutcome> {
    const key = `${auth.identity}|${url}`;
    const known = this.treeCalls.get(key);
    if (known) {
      return known;
    }
    const call = githubGet(this.fetchFn, url, {
      maxBytes: MAX_TREE_BYTES,
      detectMoved: true,
      token: auth.token,
      memory: this.apiMemory,
      now: this.now,
    });
    this.treeCalls.set(key, call);
    void call.then((out) => {
      if (!pinned || out.kind !== 'ok') {
        if (this.treeCalls.get(key) === call) this.treeCalls.delete(key);
        return;
      }
      const pinnedUrls = [...this.treeCalls.keys()];
      while (
        this.treeCalls.size > MAX_PINNED_TREES_IN_MEMORY &&
        pinnedUrls.length
      ) {
        const oldest = pinnedUrls.shift() as string;
        if (oldest !== key) this.treeCalls.delete(oldest);
      }
    });
    return call;
  }

  /**
   * Lists the immediate children of `relativePath` (repo-relative to the
   * project's own folder, `""` for the project root) — folders AND files,
   * like the GitHub contents API, but computed from the one cached
   * recursive tree (see this class's own doc comment) rather than a fresh
   * `api.github.com` call every time. A path that doesn't exist in the repo
   * (e.g. this project has no `widgets/` folder at all) resolves to an
   * empty list, never an error — the caller's page renders its own empty
   * state (founder ruling item 2). A project at the repo root (`folder` is
   * empty) lists from the root of the repo.
   */
  public listDirectory(
    projectId: string,
    relativePath: string,
    options?: { readonly requireComplete?: boolean },
  ): Observable<IGithubDirEntry[]> {
    const { folder } = parseGithubProjectId(projectId);
    const base = [folder, relativePath].filter(Boolean).join('/');
    const prefix = base ? `${base}/` : '';
    return this.getTree(projectId, options?.requireComplete).pipe(
      map((tree) => {
        const children = new Map<string, 'file' | 'dir'>();
        for (const entry of tree) {
          if (!entry.path.startsWith(prefix) || entry.type === 'commit') {
            continue;
          }
          const rest = entry.path.slice(prefix.length);
          if (!rest) {
            continue;
          }
          const slashIndex = rest.indexOf('/');
          if (slashIndex === -1) {
            children.set(rest, entry.type === 'tree' ? 'dir' : 'file');
          } else {
            const childName = rest.slice(0, slashIndex);
            if (!children.has(childName)) {
              children.set(childName, 'dir');
            }
          }
        }
        return [...children.entries()]
          .map(([name, type]) => ({
            name,
            path: base ? `${base}/${name}` : name,
            type,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }),
    );
  }

  /** Metadata only: one pass over the complete selected-session tree, no per-directory probes. */
  public listDbServerDefinitionFiles(
    projectId: string,
  ): Observable<IGithubDbServerDefinitionFiles> {
    const { folder } = parseGithubProjectId(projectId);
    const prefix = folder ? `${folder}/dbs/` : 'dbs/';
    return this.getTree(projectId, true).pipe(
      map((tree) => {
        const drivers = new Set<string>();
        const definitions: IGithubDbServerDefinitionFiles['definitions'][number][] =
          [];
        for (const entry of tree) {
          if (entry.type === 'commit' || !entry.path.startsWith(prefix))
            continue;
          const relative = entry.path.slice(prefix.length);
          if (!relative) continue;
          const parts = relative.split('/');
          if (parts.length > 1 || entry.type === 'tree') drivers.add(parts[0]);
          if (entry.type !== 'blob') continue;
          if (parts.length === 2 && parts[1].endsWith('.dbserver.json')) {
            definitions.push({
              driver: parts[0],
              id: parts[1].slice(0, -'.dbserver.json'.length),
              path: `dbs/${relative}`,
            });
          } else if (
            parts.length === 3 &&
            parts[2] === '.datatug-dbserver.json'
          ) {
            definitions.push({
              driver: parts[0],
              id: parts[1],
              path: `dbs/${relative}`,
            });
          }
        }
        return { driverCount: drivers.size, definitions };
      }),
    );
  }

  /** One file's text at the session's commit, from memory, the cache, the file host or the mirror. */
  private readText(
    session: IGithubSession,
    path: string,
  ): Promise<string | undefined> {
    let read = session.files.get(path);
    if (!read) {
      const started = startRead<string | undefined>((r) =>
        this.loadText(session, path, r),
      );
      session.files.set(path, started);
      started.promise.catch(() => {
        if (session.files.get(path) === started) {
          session.files.delete(path);
        }
      });
      read = started;
    }
    return read.promise;
  }

  private loadText(
    session: IGithubSession,
    path: string,
    read: IGithubRead<string | undefined>,
  ): Promise<string | undefined> {
    return this.readAtCommit(session, read, (commit, epoch) =>
      this.loadTextAt(session, commit, path, epoch),
    );
  }

  private async loadTextAt(
    session: IGithubSession,
    commit: IGithubResolvedCommit,
    path: string,
    epoch: number,
  ): Promise<string | undefined | typeof STALE> {
    if (commit.state === 'missing' || commit.state === 'moved') {
      return undefined;
    }
    const { org, repo } = session;
    const currentIdentity = this.auth().identity;
    const generation = this.authorityGeneration;
    const immutableKey =
      commit.sha &&
      COMMIT_SHA.test(commit.sha) &&
      currentIdentity === session.auth.identity
        ? JSON.stringify([
            generation,
            currentIdentity,
            org.toLowerCase(),
            repo.toLowerCase(),
            commit.sha.toLowerCase(),
            path,
          ])
        : undefined;
    const current = () =>
      this.auth().identity === session.auth.identity &&
      this.authorityGeneration === generation &&
      session.epoch === epoch;
    const shared = () =>
      immutableKey && current()
        ? this.rememberedBytes(immutableKey)
        : undefined;
    const remember = (text: string) => {
      if (immutableKey && current()) this.rememberBytes(immutableKey, text);
    };
    const remembered = shared();
    if (remembered !== undefined) return remembered;
    // A visit read with a token neither reads nor writes the persistent cache: its commit may be of a private
    // repository (see `IGithubAuth`). The file host is not API-limited, so this costs no `api.github.com` call.
    const commitKey =
      commit.sha && !session.auth.token
        ? `${org}/${repo}@${commit.sha}`
        : undefined;
    if (commitKey) {
      const hit = await this.store.getFile(commitKey, path);
      if (hit) {
        if (typeof hit.text === 'string') remember(hit.text);
        return hit.text ?? undefined;
      }
    }
    // Another alias may have completed successfully while the disk lookup waited.
    const completed = shared();
    if (completed !== undefined) return completed;
    // Pinned: the commit. Not resolved: the ref as it is now (`HEAD` is the default branch, whatever it is called).
    const revision = commit.sha ?? session.ref ?? GITHUB_DEFAULT_BRANCH_REF;
    const raw = await githubGet(
      this.fetchFn,
      `https://${GITHUB_RAW_HOST}/${org}/${repo}/${encodeURIComponent(revision)}/${path}`,
      { maxBytes: MAX_PROJECT_FILE_BYTES },
    );
    const hosts = [GITHUB_RAW_HOST];
    let out = raw;
    if (raw.kind === 'refused' || raw.kind === 'down') {
      // A limit, a block, an outage: the same bytes from different infrastructure. Without a commit, jsDelivr's
      // unversioned address is the default branch (up to 12 hours old).
      hosts.push(GITHUB_MIRROR_HOST);
      const version = commit.sha ?? session.ref;
      out = await githubGet(
        this.fetchFn,
        `https://${GITHUB_MIRROR_HOST}/gh/${org}/${repo}${version ? `@${encodeURIComponent(version)}` : ''}/${path}`,
        { maxBytes: MAX_PROJECT_FILE_BYTES },
      );
      // Not when the visit has moved on meanwhile: the sources line is of the commit the visit is at.
      if (out.kind === 'ok' && session.epoch === epoch) {
        session.mirrorUsed = true;
      }
    }
    switch (out.kind) {
      case 'ok':
        remember(out.text);
        if (commitKey) {
          await this.store.putFile(commitKey, path, {
            text: out.text,
            bytes: out.bytes,
          });
        }
        return out.text;
      case 'missing':
        if (out !== raw) {
          // The file host would not answer and the mirror says no. At no commit that is no word on the file (it is
          // a different file, or none, as it is now). At a commit the mirror lags behind GitHub when a commit was
          // pushed a moment ago, so the file may well be there: for an optional file that is an absent file for this
          // visit, not kept; for the project file, which a project just created is about to be, it is a failed read
          // (asking again works).
          if (commit.sha && !isProjectFile(path)) {
            return undefined;
          }
          throw new GithubReadError(decodeURIComponent(path), hosts);
        }
        // Absent at a commit stays absent: remembered too, so a warm load asks for nothing. Not the project file: it
        // is the one file that a visitor is about to create, and the answer that it is not there is for this visit.
        if (!isProjectFile(path)) {
          if (commitKey) {
            await this.store.putFile(commitKey, path, { text: null, bytes: 0 });
          }
          return undefined;
        }
        // The project file is 404 at a commit that was only remembered: the repository may have been rewritten, or
        // the project created (pushed from elsewhere) after the answer was kept, whatever else was read at it. Ask
        // once more which commit it is. Not answered: the commit stands for the visit, and the file is absent.
        if (
          commit.remembered &&
          (await this.doubt(session, commit)) === 'moved'
        ) {
          return STALE;
        }
        return undefined;
      case 'moved':
        return undefined;
      case 'too-large':
        throw new GithubFileTooLargeError(
          decodeURIComponent(path),
          MAX_PROJECT_FILE_BYTES,
        );
      default:
        throw new GithubReadError(decodeURIComponent(path), hosts);
    }
  }

  /** The session and repo-relative path of one file read; throws for an invalid id or path, or a run past its limit. */
  private prepare(
    projectId: string,
    relativePath: string,
    options: IGithubReadOptions | undefined,
  ): { session: IGithubSession; path: string } {
    const id = readableId(projectId);
    const path = projectFilePath(id.folder, relativePath);
    options?.budget?.take(path);
    return { session: this.session(id), path };
  }

  /**
   * `GET`s and JSON-decodes one file at `relativePath` (project-folder-relative)
   * from the project's commit. A missing file resolves to `undefined`
   * (never an error) — most callers here treat that as "this project doesn't
   * have one", not a failure. An empty file (or one of white space only) is
   * `null`, which is what `HttpClient` made of it: callers keep their defaults.
   *
   * Lazy: nothing is read, and nothing counts against the run's budget, until
   * something subscribes, and every subscription reads again what failed (so
   * `retry()` works). A file already read in this visit is not read twice.
   */
  public getRawJson<T>(
    projectId: string,
    relativePath: string,
    options?: IGithubReadOptions,
  ): Observable<T | null | undefined> {
    return defer(() => {
      const { session, path } = this.prepare(projectId, relativePath, options);
      let parsed = session.json.get(path);
      if (!parsed) {
        const started = this.decodeJson(session, path);
        session.json.set(path, started);
        started.catch(() => {
          if (session.json.get(path) === started) {
            session.json.delete(path);
          }
        });
        parsed = started;
      }
      return from(parsed as Promise<T | null | undefined>);
    });
  }

  /** The decoded JSON of a file's text. */
  private async decodeJson(
    session: IGithubSession,
    path: string,
  ): Promise<unknown> {
    const text = await this.readText(session, path);
    if (text === undefined) {
      return undefined;
    }
    if (text.trim() === '') {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${decodeURIComponent(path)} is not valid JSON`);
    }
  }

  /** Same as {@link getRawJson}, but for a plain-text body (a query's `.sql`/`.tugql`/`.tugql.yaml`/`.http` sidecar). */
  public getRawText(
    projectId: string,
    relativePath: string,
    options?: IGithubReadOptions,
  ): Observable<string | undefined> {
    return defer(() => {
      const { session, path } = this.prepare(projectId, relativePath, options);
      return from(this.readText(session, path));
    });
  }

  // ---------------------------------------------------------------------
  // Environments
  // ---------------------------------------------------------------------

  /** Folder identities are authoritative; metadata files are optional. */
  public listEnvironmentIds(projectId: string): Observable<string[]> {
    return this.listDirectory(projectId, 'environments').pipe(
      map((entries) =>
        entries.filter((e) => e.type === 'dir').map((e) => e.name),
      ),
    );
  }

  public getEnvironmentSummary(
    projectId: string,
    envId: string,
  ): Observable<IGithubEnvironmentSummary> {
    return this.getRawJson<IGithubEnvFile>(
      projectId,
      `environments/${envId}/${envId}.env.json`,
    ).pipe(
      switchMap((file) =>
        file
          ? of(file)
          : this.listEnvironmentIds(projectId).pipe(
              map((ids): IGithubEnvFile => {
                if (!ids.includes(envId))
                  throw new Error(`Environment "${envId}" was not found`);
                return {};
              }),
            ),
      ),
      map((file) => {
        return {
          id: envId,
          title: file.title || envId,
          presentation: file.presentation,
          editionConnections: file.editionConnections,
          dbServers: file.dbServers?.map((s, i) => ({
            id: [s.driver, ...(s.catalogs || [])].join(':') || `server-${i}`,
            driver: s.driver,
            host: s.host || '',
            port: s.port,
            path: s.path,
            catalogs: s.catalogs,
          })),
        };
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Catalog tables (environment -> catalog -> tables/views)
  // ---------------------------------------------------------------------

  /**
   * `ICatalogTables`-shaped: the table/view identity list for one
   * environment's catalog, read from `dbmodels/<dbModel>/<schema>/{tables,
   * views}/<name>/` folder names — no column/key detail (this project's own
   * `main.<Table>.columns.json` files carry that, deliberately not fetched
   * here to keep this listing to a handful of requests; `EnvDbTablePageComponent`,
   * a table's row-level view, needs an agent anyway — see this task's PR body).
   */
  public getCatalogTables(
    projectId: string,
    envId: string,
    catalogId: string,
  ): Observable<IGithubCatalogTables> {
    return this.getRawJson<IGithubCatalogFile>(
      projectId,
      `environments/${envId}/catalogs/${catalogId}/${catalogId}.db.json`,
    ).pipe(
      switchMap((catalogFile) => {
        const dbModel = catalogFile?.dbModel;
        if (!dbModel) {
          return of<IGithubCatalogTables>({ tables: [], views: [] });
        }
        return this.catalogTablesForModel(projectId, dbModel);
      }),
    );
  }

  private catalogTablesForModel(
    projectId: string,
    dbModel: string,
  ): Observable<IGithubCatalogTables> {
    return this.listDirectory(projectId, `dbmodels/${dbModel}`).pipe(
      switchMap((entries) => {
        const schemas = entries
          .filter((e) => e.type === 'dir')
          .map((e) => e.name);
        if (!schemas.length) {
          return of<IGithubCatalogTables>({ tables: [], views: [] });
        }
        return forkJoin(
          schemas.map((schema) =>
            forkJoin({
              tables: this.listDirectory(
                projectId,
                `dbmodels/${dbModel}/${schema}/tables`,
              ),
              views: this.listDirectory(
                projectId,
                `dbmodels/${dbModel}/${schema}/views`,
              ),
            }).pipe(
              map(({ tables, views }) => ({
                tables: tables
                  .filter((e) => e.type === 'dir')
                  .map((e) => ({ schema, name: e.name, dbType: 'BASE TABLE' })),
                views: views
                  .filter((e) => e.type === 'dir')
                  .map((e) => ({ schema, name: e.name, dbType: 'VIEW' })),
              })),
            ),
          ),
        ).pipe(
          map((perSchema) => ({
            tables: perSchema
              .flatMap((r) => r.tables)
              .sort((a, b) => a.name.localeCompare(b.name)),
            views: perSchema
              .flatMap((r) => r.views)
              .sort((a, b) => a.name.localeCompare(b.name)),
          })),
        );
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Entities
  // ---------------------------------------------------------------------

  /** `entities/<id>/` directory names — the full entity list (deliberately not
   * `entities/entities-summary.json`, which only annotates a *subset* of entities
   * with a `note`, per demo-project-1: 2 of this project's 8 real entity folders). */
  public listEntityIds(projectId: string): Observable<string[]> {
    return this.listDirectory(projectId, 'entities').pipe(
      map((entries) =>
        [
          ...new Set(
            entries.flatMap((entry) =>
              entry.type === 'dir'
                ? [entry.name]
                : entry.name.endsWith('.entity.json')
                  ? [entry.name.slice(0, -'.entity.json'.length)]
                  : [],
            ),
          ),
        ].sort(),
      ),
    );
  }
  /** Resolve actual legacy layout before presenting a source link; ambiguous definitions fail closed. */
  public entityDefinitionPath(
    projectId: string,
    entityId: string,
  ): Observable<string> {
    if (!entityId || /[\\/]/.test(entityId))
      return throwError(() => new Error('Invalid entity identity.'));
    const { folder } = parseGithubProjectId(projectId),
      prefix = folder ? `${folder}/` : '';
    const candidates = [
      `entities/${entityId}/${entityId}.entity.json`,
      `entities/${entityId}.entity.json`,
    ];
    return this.getTree(projectId).pipe(
      switchMap((tree) => {
        const matches = candidates.filter((path) =>
          tree.some(
            (entry) => entry.type === 'blob' && entry.path === prefix + path,
          ),
        );
        if (!matches.length)
          throw new Error('The project entity definition is missing.');
        if (matches.length === 1) return of(matches[0]);
        const decoded = (value: unknown) =>
          JSON.stringify(value, (_key, item) =>
            item && typeof item === 'object' && !Array.isArray(item)
              ? Object.fromEntries(
                  Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
                )
              : item,
          );
        return forkJoin(
          matches.map((path) =>
            this.getRawJson<IGithubEntityFile>(projectId, path),
          ),
        ).pipe(
          map((definitions) => {
            const normalized = definitions.map((value) =>
              value ? { ...value, id: value.id || entityId } : value,
            );
            if (
              !normalized[0] ||
              decoded(normalized[0]) !== decoded(normalized[1])
            )
              throw new Error('The project entity definition is ambiguous.');
            return matches[0];
          }),
        );
      }),
    );
  }
  public getEntity(
    projectId: string,
    entityId: string,
  ): Observable<IGithubEntityFile> {
    return this.entityDefinitionPath(projectId, entityId).pipe(
      switchMap((path) => this.getRawJson<IGithubEntityFile>(projectId, path)),
      map((data) => {
        // Existing entity callers keep their neutral default for an empty JSON body.
        return data
          ? { ...data, id: data.id || entityId }
          : { id: entityId, fields: [] };
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Boards
  // ---------------------------------------------------------------------

  public getBoard(
    projectId: string,
    boardId: string,
    options?: { readonly requireExisting?: boolean },
  ): Observable<IGithubBoardFile & { id: string }> {
    return this.getRawJson<IGithubBoardFile>(
      projectId,
      `boards/${boardId}/board.json`,
    ).pipe(
      map((file) => {
        if (
          options?.requireExisting &&
          (!file || typeof file !== 'object' || Array.isArray(file))
        )
          throw new Error('Board metadata unavailable');
        return { id: boardId, title: boardId, ...file };
      }),
    );
  }

  /** Last commit touching this exact file at the same immutable revision as its contents. */
  public getFileModifiedAt(
    projectId: string,
    relativePath: string,
  ): Observable<string | undefined> {
    return defer(() => {
      const id = readableId(projectId);
      const path = decodeURIComponent(projectFilePath(id.folder, relativePath));
      const session = this.session(id);
      let calls = this.modificationCalls.get(session);
      if (!calls) {
        calls = new Map();
        this.modificationCalls.set(session, calls);
      }
      let pending = calls.get(path);
      if (!pending) {
        pending = (async () => {
          const commit = await session.commit;
          if (!('sha' in commit) || !commit.sha)
            throw new GithubReadError(path, [GITHUB_API_HOST]);
          const params = new URLSearchParams({
            path,
            sha: commit.sha,
            per_page: '1',
          });
          const response = await githubGet(
            this.fetchFn,
            `https://${GITHUB_API_HOST}/repos/${id.org}/${id.repo}/commits?${params}`,
            {
              maxBytes: 64 * 1024,
              detectMoved: true,
              token: session.auth.token,
              memory: this.apiMemory,
              now: this.now,
            },
          );
          if (
            this.auth().identity !== session.auth.identity ||
            this.session(id) !== session
          )
            throw new GithubReadError(path, [GITHUB_API_HOST]);
          if (response.kind === 'refused')
            throw new Error(GITHUB_RATE_LIMIT_MESSAGE);
          if (response.kind !== 'ok')
            throw new GithubReadError(path, [GITHUB_API_HOST]);
          const entries: unknown = JSON.parse(response.text);
          if (!Array.isArray(entries))
            throw new GithubReadError(path, [GITHUB_API_HOST]);
          if (!entries.length) return undefined;
          const date = entries[0]?.commit?.committer?.date;
          if (
            typeof date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T/.test(date) ||
            !Number.isFinite(Date.parse(date))
          )
            throw new GithubReadError(path, [GITHUB_API_HOST]);
          return date;
        })().catch((error) => {
          calls?.delete(path);
          throw error;
        });
        calls.set(path, pending);
      }
      return from(pending);
    });
  }

  // ---------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------

  /** File-name suffixes this reader recognizes as a query DEFINITION file
   * (as opposed to a sidecar body file like `.sql`/`.tugql`/`.http`, or a
   * body file that happens to share a definition's own stem, e.g. the
   * legacy `<id>.sql` next to `<id>.sql.json`). Deliberately wider than
   * datatug-cli's own `all_queries`/`get_query` (which only recognize
   * `.query.json` — `pkg/api/query_id.go`'s `QueryFileSuffix`): this
   * project's `albums`/`artists`/`tracks` folders only have the legacy
   * `<id>.sql.json` shape, and the founder's own ruling names all six
   * query folders (including those three) as pages that must load. */
  private static isQueryDefFile(name: string): boolean {
    return name.endsWith('.query.json') || name.endsWith('.sql.json');
  }

  /** Derives a definition file's own bare id from its name —
   * `<id>.query.json` -> `<id>`; `<id>.sql.json` -> `<id>` — see this
   * file's own tests for the exact filenames this was reverse-engineered
   * from (demo-project-1's real `queries/` tree). */
  private static defFileBareId(name: string): string {
    if (name.endsWith('.query.json')) {
      return name.slice(0, -'.query.json'.length);
    }
    return name.slice(0, -'.sql.json'.length);
  }

  /** The sidecar BODY file for one definition file — `<id>.sql.json` ->
   * `<id>.sql` (the legacy convention spells the body's own extension into
   * its "sql" segment); a TugQL `<id>.query.json` -> the one
   * body file {@link selectTugqlBodyFile} picks from the sibling file names;
   * otherwise `<id>.query.http` for HTTP and `<id>.query.sql` for the rest.
   */
  private static bodyFileFor(
    defFileName: string,
    type: string,
    siblingFileNames: ReadonlySet<string>,
  ): IQueryBodyFile {
    if (defFileName.endsWith('.sql.json')) {
      return { fileName: defFileName.slice(0, -'.json'.length) };
    }
    const stem = defFileName.slice(0, -'.json'.length);
    if (type === 'TugQL') {
      return selectTugqlBodyFile(stem, siblingFileNames);
    }
    return { fileName: `${stem}.${type === 'HTTP' ? 'http' : 'sql'}` };
  }

  /** The full, recursively-nested query folder tree under `queries/` — one
   * `IGithubWireQueryFolder` per subfolder (a query directly under `queries/`,
   * with no subfolder, lands under the root `"~"` folder's own `items`).
   * Every item's `text` (the query body) is deliberately left unset here —
   * matching datatug-cli's own `all_queries` (queries.service.ts's own doc
   * comment: "text is absent from all_queries' own response") — so this one
   * call stays cheap (one raw fetch per DEFINITION file only, no body
   * fetches). A body is read only through {@link getQuery}: by the query page,
   * and on demand by a query row's hover preview (one query at a time, after a
   * hover-intent delay, cached per project by `QueryTextPreviewService`). */
  public getQueriesFolder(
    projectId: string,
  ): Observable<IGithubWireQueryFolder> {
    return defer(() => {
      let directories = 0,
        queryDefinitions = 0;
      const readFolder = (
        folder: string,
        depth: number,
      ): Observable<IGithubWireQueryFolder> => {
        if (++directories > 128 || depth > 16)
          throw new Error(
            'The saved query folder catalog exceeds its read limit.',
          );
        return this.listDirectory(
          projectId,
          folder ? `queries/${folder}` : 'queries',
        ).pipe(
          switchMap((entries) => {
            const files = entries
              .filter(
                (entry) =>
                  entry.type === 'file' &&
                  GithubProjectReaderService.isQueryDefFile(entry.name),
              )
              .map((entry) => entry.name);
            queryDefinitions += files.length;
            if (queryDefinitions > 1000)
              throw new Error(
                'The saved query definition catalog exceeds its read limit.',
              );
            const children = entries.filter((entry) => entry.type === 'dir');
            const folders = children.length
              ? from(children).pipe(
                  mergeMap(
                    (entry) =>
                      readFolder(
                        folder ? `${folder}/${entry.name}` : entry.name,
                        depth + 1,
                      ),
                    8,
                  ),
                  toArray(),
                )
              : of([]);
            return forkJoin([
              this.loadQueryItems(projectId, folder, files),
              folders,
            ]).pipe(
              map(([items, folders]) => ({
                id: folder ? folder.slice(folder.lastIndexOf('/') + 1) : '~',
                ...(items.length ? { items } : {}),
                ...(folders.length
                  ? {
                      folders: folders.sort((a, b) => a.id.localeCompare(b.id)),
                    }
                  : {}),
              })),
            );
          }),
        );
      };
      return readFolder('', 0);
    });
  }

  private loadQueryItems(
    projectId: string,
    folderName: string,
    defFileNames: string[],
  ): Observable<IGithubWireQueryItem[]> {
    if (!defFileNames.length) {
      return of([]);
    }
    return forkJoin(
      defFileNames.map((fileName) => {
        const relPath = folderName
          ? `queries/${folderName}/${fileName}`
          : `queries/${fileName}`;
        return this.getRawJson<IGithubWireQueryItem>(projectId, relPath).pipe(
          map((def): IGithubWireQueryItem => {
            const bareId = GithubProjectReaderService.defFileBareId(fileName);
            return {
              id: def?.id || bareId,
              title: def?.title,
              createdAt: def?.createdAt,
              tags: def?.tags,
              type: def?.type || 'SQL',
              ...(def?.connectionId ? { connectionId: def.connectionId } : {}),
              ...(def?.semanticModel
                ? { semanticModel: def.semanticModel }
                : {}),
              ...(def && Object.hasOwn(def, 'comparison')
                ? { comparison: def.comparison }
                : {}),
              targets: def?.targets,
              parameters: def?.parameters,
              relationshipBindings: def?.relationshipBindings,
              recordsets: def?.recordsets,
              dbModel: def?.dbModel,
              draft: def?.draft,
            };
          }),
        );
      }),
    ).pipe(map((items) => items.sort((a, b) => a.id.localeCompare(b.id))));
  }

  /** The tree entry of the definition file of query `id` (bare or folder-qualified), if the project has one. */
  private static findQueryEntry(
    tree: readonly { readonly type: string; readonly path: string }[],
    queriesPrefix: string,
    id: string,
  ): { readonly type: string; readonly path: string } | undefined {
    const wantsFolder = id.includes('/');
    const wantFolderName = wantsFolder ? id.slice(0, id.lastIndexOf('/')) : '';
    const wantBareId = wantsFolder ? id.slice(id.lastIndexOf('/') + 1) : id;
    return tree.find((e) => {
      if (e.type !== 'blob' || !e.path.startsWith(queriesPrefix)) {
        return false;
      }
      const relFromQueries = e.path.slice(queriesPrefix.length);
      const slashIdx = relFromQueries.lastIndexOf('/');
      const folderName =
        slashIdx === -1 ? '' : relFromQueries.slice(0, slashIdx);
      const fileName =
        slashIdx === -1 ? relFromQueries : relFromQueries.slice(slashIdx + 1);
      if (!GithubProjectReaderService.isQueryDefFile(fileName)) {
        return false;
      }
      const bareId = GithubProjectReaderService.defFileBareId(fileName);
      return wantsFolder
        ? folderName === wantFolderName && bareId === wantBareId
        : bareId === wantBareId;
    });
  }

  /** Whether the project has a saved query `id`, from the cached tree (no file is read). */
  public hasQuery(projectId: string, id: string): Observable<boolean> {
    return this.getTree(projectId).pipe(
      map((tree) => {
        const { folder } = parseGithubProjectId(projectId);
        return (
          GithubProjectReaderService.findQueryEntry(
            tree,
            folder ? `${folder}/queries/` : 'queries/',
            id,
          ) !== undefined
        );
      }),
    );
  }

  /**
   * One query's full definition, body included — `id` may be bare
   * (`"customer-invoices"`) or folder-qualified (`"customers/customer-invoices"`,
   * the same convention `ResolveQueryID`/datatug-cli#219 use). Resolved against
   * the cached tree (no extra `api.github.com` call), then the definition +
   * sidecar body files are fetched from `raw.githubusercontent.com`.
   */
  public getQuery(
    projectId: string,
    id: string,
  ): Observable<IGithubWireQueryItem> {
    return this.getTree(projectId).pipe(
      switchMap((tree) => {
        const { folder } = parseGithubProjectId(projectId);
        const queriesPrefix = folder ? `${folder}/queries/` : 'queries/';
        const match = GithubProjectReaderService.findQueryEntry(
          tree,
          queriesPrefix,
          id,
        );

        if (!match) {
          return throwError(
            () => new Error(`Query not found in GitHub project: ${id}`),
          );
        }

        const relFromQueries = match.path.slice(queriesPrefix.length);
        const slashIdx = relFromQueries.lastIndexOf('/');
        const folderName =
          slashIdx === -1 ? '' : relFromQueries.slice(0, slashIdx);
        const fileName =
          slashIdx === -1 ? relFromQueries : relFromQueries.slice(slashIdx + 1);
        const defRelPath = folderName
          ? `queries/${folderName}/${fileName}`
          : `queries/${fileName}`;

        return this.getRawJson<IGithubWireQueryItem>(
          projectId,
          defRelPath,
        ).pipe(
          switchMap((def) => {
            const bareId = GithubProjectReaderService.defFileBareId(fileName);
            const type = def?.type || 'SQL';
            const siblingPrefix = `${queriesPrefix}${folderName ? `${folderName}/` : ''}`;
            const siblings = new Set(
              tree
                .filter(
                  (entry) =>
                    entry.type === 'blob' &&
                    entry.path.startsWith(siblingPrefix) &&
                    !entry.path.slice(siblingPrefix.length).includes('/'),
                )
                .map((entry) => entry.path.slice(siblingPrefix.length)),
            );
            let body: IQueryBodyFile;
            try {
              body = GithubProjectReaderService.bodyFileFor(
                fileName,
                type,
                siblings,
              );
            } catch (err) {
              return throwError(() => err);
            }
            const bodyDir = folderName ? `queries/${folderName}/` : 'queries/';
            // The tree names the body file, so no request is wasted. Only when the tree lists no TugQL body at all (a
            // truncated tree) is the YAML form probed after a 404 of the text form.
            const stem = fileName.slice(0, -'.json'.length);
            const probeYaml =
              type === 'TugQL' &&
              body.representation === 'text' &&
              !siblings.has(`${stem}.tugql`);
            return this.readQueryBody(
              projectId,
              bodyDir,
              probeYaml
                ? [
                    body,
                    { fileName: `${stem}.tugql.yaml`, representation: 'yaml' },
                  ]
                : [body],
            ).pipe(
              map((body): IGithubWireQueryItem => ({
                id: def?.id || bareId,
                title: def?.title,
                createdAt: def?.createdAt,
                type,
                text: body.text,
                ...(body.representation
                  ? { representation: body.representation }
                  : {}),
                ...(def?.connectionId
                  ? { connectionId: def.connectionId }
                  : {}),
                ...(def?.semanticModel
                  ? { semanticModel: def.semanticModel }
                  : {}),
                ...(def && Object.hasOwn(def, 'comparison')
                  ? { comparison: def.comparison }
                  : {}),
                targets: def?.targets,
                parameters: def?.parameters,
                relationshipBindings: def?.relationshipBindings,
                recordsets: def?.recordsets,
                federation: def?.federation,
                publicData: def?.publicData,
                dbModel: def?.dbModel,
                draft: def?.draft,
              })),
            );
          }),
        );
      }),
    );
  }

  /** The first candidate body that is not a 404 (`text` undefined when every one is). Any other failure fails the
   * read: the next candidate is tried only when this one is absent. */
  private readQueryBody(
    projectId: string,
    bodyDir: string,
    candidates: readonly IQueryBodyFile[],
  ): Observable<{
    readonly text?: string;
    readonly representation?: TugqlBodyRepresentation;
  }> {
    const [candidate, ...rest] = candidates;
    return this.getRawText(projectId, `${bodyDir}${candidate.fileName}`).pipe(
      switchMap((text) =>
        text === undefined && rest.length
          ? this.readQueryBody(projectId, bodyDir, rest)
          : of({ text, representation: candidate.representation }),
      ),
    );
  }
}

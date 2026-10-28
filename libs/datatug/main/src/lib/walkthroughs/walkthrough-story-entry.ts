/**
 * Pure admission helpers for one public story alias.
 *
 * `/stories/<storyId>/v/<revision>/cases/<chapter>` names one bundled
 * `WalkthroughStoryRegistryEntry`. This module only reads that closed entry and
 * its canonical project address: it makes no request, grants no public scope
 * and never falls back to a branch, `HEAD`, `latest` or another revision.
 *
 * The public proof, exact original-byte read and final
 * `admitWalkthroughStoryChapter` call live in `walkthrough-story-entry.service`;
 * this file is the part that can be reasoned about and tested without a
 * transport.
 */
import {
  formatGithubProjectId,
  parseProjectUrl,
} from '../nav/github-project-address';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { WALKTHROUGH_ID_PATTERN } from './walkthrough-declaration';
import {
  parseWalkthroughStoryRegistryEntry,
  type WalkthroughStoryRegistryEntry,
} from './walkthrough-envelope';

/** A documented initial presentation mode; no other query value is carried. */
export type WalkthroughStoryInitialMode = 'guided' | 'explore';

/** Why a bundled alias or its native project address cannot be used. */
export type WalkthroughStoryAliasFailureReason =
  | 'invalid-registry'
  | 'unknown-story'
  | 'invalid-chapter'
  | 'unsupported-pin'
  | 'invalid-project-url'
  | 'non-canonical-project-url'
  | 'project-ref-mismatch';

export interface WalkthroughStoryAliasFailure {
  readonly ok: false;
  readonly reason: WalkthroughStoryAliasFailureReason;
  readonly message: string;
}

/** The exact native project identity an alias pins. */
export interface WalkthroughStoryProjectTargetOk {
  readonly ok: true;
  readonly storeId: string;
  readonly projectId: string;
  readonly org: string;
  readonly repo: string;
  readonly folder: string;
  readonly commit: string;
}

/** The exact native project identity an alias pins, or the honest refusal. */
export type WalkthroughStoryProjectTarget =
  | WalkthroughStoryProjectTargetOk
  | WalkthroughStoryAliasFailure;

export interface WalkthroughStoryRegistryParse {
  readonly ok: boolean;
  readonly entries: readonly WalkthroughStoryRegistryEntry[];
}

function failure(
  reason: WalkthroughStoryAliasFailureReason,
  message: string,
): WalkthroughStoryAliasFailure {
  return { ok: false, reason, message };
}

/**
 * Runs every bundled entry through the one existing closed registry parser.
 * A malformed bundle is refused as a whole rather than guessed at: the list is
 * authored source, not a caller input.
 */
export function parseWalkthroughStoryRegistryEntries(
  entries: readonly Uint8Array[],
): WalkthroughStoryRegistryParse {
  const parsed: WalkthroughStoryRegistryEntry[] = [];
  for (const bytes of entries) {
    const result = parseWalkthroughStoryRegistryEntry(bytes);
    if (result.entry === undefined) {
      return { ok: false, entries: Object.freeze([]) };
    }
    parsed.push(result.entry);
  }
  return { ok: true, entries: Object.freeze(parsed) };
}

/** An exact story id and exact revision; no nearest or latest revision exists. */
export function findWalkthroughStoryEntry(
  entries: readonly WalkthroughStoryRegistryEntry[],
  storyId: string,
  revision: string,
): WalkthroughStoryRegistryEntry | undefined {
  return entries.find(
    (entry) => entry.storyId === storyId && entry.revision === revision,
  );
}

/**
 * The presentation a public story opens in when its alias names no documented
 * mode. A public story is a guided replay first: an alias URL is an invitation
 * to follow the story, not to browse it. This default belongs to the public
 * story entry only; an ordinary walkthrough address without `?mode=` keeps its
 * own existing behavior.
 */
export const WALKTHROUGH_STORY_DEFAULT_MODE: WalkthroughStoryInitialMode =
  'guided';

/** Only the two documented walkthrough modes may be carried from the alias. */
export function safeWalkthroughStoryInitialMode(
  value: string | null | undefined,
): WalkthroughStoryInitialMode | undefined {
  return value === 'guided' || value === 'explore' ? value : undefined;
}

/**
 * The mode a public story entry opens in. An explicit `guided`/`explore` is
 * kept exactly; an omitted or unknown value opens Guided rather than silently
 * falling through to the ordinary walkthrough's Explore default.
 */
export function walkthroughStoryEntryInitialMode(
  value: string | null | undefined,
): WalkthroughStoryInitialMode {
  return safeWalkthroughStoryInitialMode(value) ?? WALKTHROUGH_STORY_DEFAULT_MODE;
}

/**
 * Reads the alias's native project address with the app's one project-address
 * parser. The address is accepted only in its canonical short GitHub spelling,
 * for the project root, with an explicit `?ref=` that is exactly the immutable
 * commit of the content pin. Folder and ref are kept exactly as the address
 * spells them.
 */
export function walkthroughStoryProjectTarget(
  entry: WalkthroughStoryRegistryEntry,
): WalkthroughStoryProjectTarget {
  if (entry.contentPin.kind !== 'git') {
    return failure(
      'unsupported-pin',
      'This story is pinned to a digest-addressed source. A public alias needs one exact GitHub commit, so this source is not supported yet.',
    );
  }
  const commit = entry.contentPin.commit;
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    return failure(
      'unsupported-pin',
      'This story does not pin one exact lower-case 40-character commit.',
    );
  }
  const parsed = parseProjectUrl(entry.projectUrl);
  if (!parsed.ok) {
    return failure(
      'invalid-project-url',
      'This story does not name a native DataTug project address.',
    );
  }
  if (parsed.shape !== 'short' || !parsed.isCanonical) {
    return failure(
      'non-canonical-project-url',
      'This story does not name its project in the one canonical GitHub spelling.',
    );
  }
  if (parsed.rest !== '') {
    return failure(
      'non-canonical-project-url',
      'This story must name the project itself, not one of its pages.',
    );
  }
  const github = parsed.github;
  if (github === undefined) {
    return failure(
      'invalid-project-url',
      'This story does not name a GitHub project address.',
    );
  }
  if (github.ref === undefined || github.ref.toLowerCase() !== commit) {
    return failure(
      'project-ref-mismatch',
      'This story is pinned to a commit, but its project address names no commit (a branch, HEAD, latest or no ref is not an immutable alias).',
    );
  }
  // The ref may spell the commit in any case (the pin itself is lower-case):
  // the exact address must still round-trip, while the alias's canonical
  // chapter address uses the pin's normalized lower-case spelling.
  const exactProjectId = formatGithubProjectId({
    repo: github.repo,
    org: github.owner,
    folder: github.folder,
    ref: github.ref,
  });
  if (parsed.projectId !== exactProjectId) {
    return failure(
      'non-canonical-project-url',
      'This story project address does not round-trip to the same canonical project identity.',
    );
  }
  const projectId = formatGithubProjectId({
    repo: github.repo,
    org: github.owner,
    folder: github.folder,
    ref: commit,
  });
  return {
    ok: true,
    storeId: parsed.storeId,
    projectId,
    org: github.owner,
    repo: github.repo,
    folder: github.folder,
    commit,
  };
}

/**
 * The canonical native chapter address of the alias's entry. Built by the one
 * project URL builder (`projectPageHref`), then read back with the one project
 * address parser to prove the project identity, folder, commit ref and chapter
 * page survive exactly. The public story entry always names a mode, defaulting
 * to Guided; an ordinary walkthrough address is unaffected. Returns undefined
 * when no exact address exists.
 */
export function walkthroughStoryChapterHref(
  entry: WalkthroughStoryRegistryEntry,
  chapterId: string,
  initialMode: WalkthroughStoryInitialMode = WALKTHROUGH_STORY_DEFAULT_MODE,
): string | undefined {
  if (!WALKTHROUGH_ID_PATTERN.test(chapterId)) {
    return undefined;
  }
  const target = walkthroughStoryProjectTarget(entry);
  if (!target.ok) {
    return undefined;
  }
  const href = projectPageHref(
    { storeId: target.storeId, projectId: target.projectId },
    ['walkthrough', entry.walkthroughId, chapterId],
  );
  if (href === '/') {
    return undefined;
  }
  const parsed = parseProjectUrl(href);
  if (!parsed.ok || parsed.shape !== 'short' || !parsed.isCanonical) {
    return undefined;
  }
  if (
    parsed.storeId !== target.storeId ||
    parsed.projectId !== target.projectId ||
    parsed.rest !== `/walkthrough/${entry.walkthroughId}/${chapterId}` ||
    parsed.github?.ref?.toLowerCase() !== target.commit
  ) {
    return undefined;
  }
  return withQuery(href, `mode=${initialMode}`);
}

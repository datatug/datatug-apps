import type { IProjectRef } from '../core/project-context';
import {
  isValidGithubRefName,
  parseProjectUrl,
  readGithubProjectIdDetail,
} from '../nav/github-project-address';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { WALKTHROUGH_ID_PATTERN } from './walkthrough-declaration';
import {
  parseWalkthroughStoryRegistryEntries,
  walkthroughStoryProjectTarget,
} from './walkthrough-story-entry';

/** One recorded investigation the current project may open at its pinned Guided index. */
export interface RecordedInvestigationLink {
  readonly storyId: string;
  readonly revision: string;
  readonly label: string;
  readonly commit: string;
  readonly href: string;
}

interface GithubProjectIdentity {
  readonly org: string;
  readonly repo: string;
  readonly folder: string;
}

/**
 * The current project's GitHub owner/repository/folder, or nothing when the
 * project is not an exact canonical GitHub read. The ref is deliberately not
 * part of this identity: discovery compares content folders, while every
 * resulting link keeps the registry entry's own immutable pin.
 */
function githubProjectIdentity(
  ref: IProjectRef | undefined,
): GithubProjectIdentity | undefined {
  if (
    ref === undefined ||
    ref.storeId !== 'github.com' ||
    ref.spaceID !== undefined ||
    ref.projectApi !== undefined ||
    typeof ref.projectId !== 'string' ||
    ref.projectId.endsWith('@')
  ) {
    return undefined;
  }
  if (ref.branch !== undefined && !isValidGithubRefName(ref.branch)) {
    return undefined;
  }
  const reading = readGithubProjectIdDetail(ref.projectId);
  if (!reading.ok) return undefined;
  if (
    reading.id.ref !== undefined &&
    ref.branch !== undefined &&
    reading.id.ref !== ref.branch
  ) {
    return undefined;
  }
  return {
    org: reading.id.org,
    repo: reading.id.repo,
    folder: reading.id.folder,
  };
}

/** A readable presentation of an authored story id; the registry remains its owner. */
export function recordedInvestigationLabel(storyId: string): string {
  const words = storyId.split('-').filter(Boolean);
  return words.length
    ? words
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')
    : storyId;
}

/**
 * Lists the bundled recorded investigations that belong to the current GitHub
 * project folder. The closed registry parser validates the whole authored
 * bundle, and every address is built and read back through the canonical
 * project-page helpers. Nothing here performs I/O or claims public access; the
 * existing destination loader and admission remain authoritative.
 */
export function recordedInvestigationLinks(
  ref: IProjectRef | undefined,
  registry: readonly Uint8Array[],
): readonly RecordedInvestigationLink[] {
  const current = githubProjectIdentity(ref);
  if (current === undefined) return [];
  const parsed = parseWalkthroughStoryRegistryEntries(registry);
  if (!parsed.ok) return [];

  const links: RecordedInvestigationLink[] = [];
  const identities = new Map<string, string>();
  for (const entry of parsed.entries) {
    if (!WALKTHROUGH_ID_PATTERN.test(entry.walkthroughId)) continue;
    const target = walkthroughStoryProjectTarget(entry);
    if (
      !target.ok ||
      target.org !== current.org ||
      target.repo !== current.repo ||
      target.folder !== current.folder
    ) {
      continue;
    }
    const bareHref = projectPageHref(
      { storeId: target.storeId, projectId: target.projectId },
      ['walkthrough', entry.walkthroughId],
    );
    if (bareHref === '/') continue;
    const href = withQuery(bareHref, 'mode=guided');
    const readBack = parseProjectUrl(href);
    if (
      !readBack.ok ||
      readBack.shape !== 'short' ||
      !readBack.isCanonical ||
      readBack.storeId !== target.storeId ||
      readBack.projectId !== target.projectId ||
      readBack.rest !== `/walkthrough/${entry.walkthroughId}` ||
      readBack.github?.ref?.toLowerCase() !== target.commit
    ) {
      continue;
    }
    const identity = `${entry.storyId}\u0000${entry.revision}`;
    const previous = identities.get(identity);
    if (previous !== undefined) {
      if (previous !== href) return [];
      continue;
    }
    identities.set(identity, href);
    links.push({
      storyId: entry.storyId,
      revision: entry.revision,
      label: recordedInvestigationLabel(entry.storyId),
      commit: target.commit,
      href,
    });
  }
  return links;
}

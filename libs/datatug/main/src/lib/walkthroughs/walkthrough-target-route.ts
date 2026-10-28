import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import type { WalkthroughResolvedTarget } from './walkthrough-condition-evaluator';
import type { WalkthroughTarget } from './walkthrough-contract';

/**
 * The native address of one admitted walkthrough target, or the honest reason
 * this build has no owner contract for it.
 *
 * Every `href` here is the ordinary project page of the resolved project
 * (`projectPageHref`), so the project's source qualifiers and a
 * folder-qualified query id survive. Nothing in this module runs a query,
 * Check, request or target component method, and a missing native parameter,
 * record or panel contract refuses instead of silently dropping the authored
 * value.
 */
export type WalkthroughTargetRoute =
  | { readonly kind: 'href'; readonly href: string }
  | { readonly kind: 'none' }
  | {
      readonly kind: 'unavailable';
      readonly reason: string;
      readonly target: string;
    };

/** The visitor-words identity of a target, never an internal admission detail. */
export interface WalkthroughTargetIdentity {
  readonly kind: string;
  readonly source?: string;
  readonly table?: string;
  readonly queryId?: string;
  readonly boardId?: string;
  readonly cardId?: string;
  readonly provider?: string;
  readonly checkId?: string;
  readonly challengeId?: string;
  readonly revision?: string;
  readonly manifestCaseId?: string;
}

export function walkthroughTargetName(
  target: WalkthroughTargetIdentity,
): string {
  switch (target.kind) {
    case 'query':
      return `query "${target.queryId ?? ''}"`;
    case 'board':
      return `board "${target.boardId ?? ''}"`;
    case 'card':
      return `card "${target.cardId ?? ''}"`;
    case 'check':
      return `Check "${target.checkId ?? ''}"`;
    case 'challenge':
      return `challenge "${target.challengeId ?? ''}" v${target.revision ?? ''}`;
    case 'training-case':
      return `training case "${target.manifestCaseId ?? ''}"`;
    case 'table-record':
      return `table "${target.source ?? ''}/${target.table ?? ''}"`;
    case 'related':
      return `record "${target.source ?? ''}/${target.table ?? ''}"`;
    case 'log-source':
      return `log source "${target.source ?? ''}"`;
    case 'public-data-provider':
      return `public data provider "${target.provider ?? ''}"`;
    case 'incident':
      return 'incidents';
    default:
      return target.kind;
  }
}

const unavailable = (
  target: WalkthroughResolvedTarget,
  reason: string,
): WalkthroughTargetRoute => ({
  kind: 'unavailable',
  reason,
  target: walkthroughTargetName(target),
});

export function walkthroughTargetRoute(
  target: WalkthroughResolvedTarget,
  context: {
    readonly project: IProjectRef;
    readonly walkthroughId: string;
  },
): WalkthroughTargetRoute {
  const result = nativeTargetRoute(target, context);
  // projectPageHref's generic fallback is home, never a usable step target.
  // Check before navigation, including a query's appended ?id= value.
  return result.kind === 'href' && result.href.split(/[?#]/u)[0] === '/'
    ? unavailable(target, 'This target cannot be opened from this project.')
    : result;
}

function nativeTargetRoute(
  target: WalkthroughResolvedTarget,
  context: { readonly project: IProjectRef; readonly walkthroughId: string },
): WalkthroughTargetRoute {
  const page = (...segments: string[]): string =>
    projectPageHref(context.project, segments);

  switch (target.kind) {
    case 'query': {
      // The saved-query page reads its real id from `?id=`; a
      // folder-qualified id is one path segment and one query value.
      const href = withQuery(
        page('query', target.queryId),
        `id=${encodeURIComponent(target.queryId)}`,
      );
      return target.parameters.length === 0
        ? { kind: 'href', href }
        : unavailable(
            target,
            'The saved-query page has no address contract for authored parameter values.',
          );
    }
    case 'board': {
      const href = page('board', target.boardId);
      if (target.parameters.length > 0) {
        return unavailable(
          target,
          'The board page has no address contract for authored parameter values.',
        );
      }
      return {
        kind: 'href',
        href: target.tutorial
          ? withQuery(
              href,
              `mode=tutorial&walkthrough=${encodeURIComponent(
                context.walkthroughId,
              )}`,
            )
          : href,
      };
    }
    case 'card':
      return target.parameters.length === 0
        ? { kind: 'href', href: page('card', target.cardId) }
        : unavailable(
            target,
            'The card page has no address contract for authored parameter values.',
          );
    case 'table-record':
      // The native table route is `browser-db/:connectionId/table/:table`,
      // not `browser-db/:connectionId/:table`: the literal `table` segment is
      // part of the address and omitting it would open the connection page.
      return target.key.length === 0
        ? {
            kind: 'href',
            href: page('browser-db', target.source, 'table', target.table),
          }
        : unavailable(
            target,
            'The table page has no address contract for opening one keyed record.',
          );
    case 'related':
      return unavailable(
        target,
        'No native route opens a record with its Related panel selected.',
      );
    case 'log-source':
      return unavailable(
        target,
        'No generic project log reader route exists yet.',
      );
    case 'public-data-provider':
      return unavailable(
        target,
        'The public-data page has no address contract for one provider entry.',
      );
    case 'incident':
      return {
        kind: 'href',
        href:
          target.incident === null
            ? page('incidents')
            : page(
                'incidents',
                target.incident.storeId,
                target.incident.incidentId,
              ),
      };
    case 'check':
      return { kind: 'href', href: page('checks', target.checkId) };
    case 'none':
      return { kind: 'none' };
  }
}

const GIT_COMMIT_PATTERN = /^[0-9a-f]{40}$/u;
const CHALLENGE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const CHALLENGE_REVISION_PATTERN = /^(0|[1-9][0-9]*)$/u;

/**
 * The native address of one declared `/2` challenge target: the existing
 * challenge route of the resolved project, pinned to the exact commit the
 * challenge manifest and fixtures were admitted at. A missing or malformed pin
 * refuses instead of opening the mutable branch.
 */
export function walkthroughChallengeTargetRoute(
  target: Pick<WalkthroughTarget, 'challengeId' | 'revision'>,
  context: {
    readonly project: IProjectRef;
    readonly commit: string | undefined;
  },
): WalkthroughTargetRoute {
  const name: WalkthroughTargetIdentity = {
    kind: 'challenge',
    ...(target.challengeId === undefined
      ? {}
      : { challengeId: target.challengeId }),
    ...(target.revision === undefined ? {} : { revision: target.revision }),
  };
  const challengeId = target.challengeId ?? '';
  const revision = target.revision ?? '';
  if (
    !CHALLENGE_ID_PATTERN.test(challengeId) ||
    !CHALLENGE_REVISION_PATTERN.test(revision) ||
    revision === '0' ||
    Number(revision) > 1_000_000
  ) {
    return {
      kind: 'unavailable',
      reason: 'This challenge step does not name a valid pinned challenge.',
      target: walkthroughTargetName(name),
    };
  }
  if (context.commit === undefined || !GIT_COMMIT_PATTERN.test(context.commit)) {
    return {
      kind: 'unavailable',
      reason:
        'This challenge is not pinned to an exact commit, so its manifest and fixtures cannot be opened immutably.',
      target: walkthroughTargetName(name),
    };
  }
  const href = withQuery(
    projectPageHref(context.project, ['challenge', challengeId, 'v', revision]),
    `commit=${context.commit}`,
  );
  return href.split(/[?#]/u)[0] === '/'
    ? {
        kind: 'unavailable',
        reason: 'This challenge cannot be opened from this project.',
        target: walkthroughTargetName(name),
      }
    : { kind: 'href', href };
}

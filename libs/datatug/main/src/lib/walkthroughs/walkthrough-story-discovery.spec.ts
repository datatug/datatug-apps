import { describe, expect, it } from 'vitest';
import type { IProjectRef } from '../core/project-context';
import {
  recordedInvestigationLabel,
  recordedInvestigationLinks,
} from './walkthrough-story-discovery';

const COMMIT = 'a'.repeat(40);
const OTHER_COMMIT = 'b'.repeat(40);
const DIGEST = 'c'.repeat(64);
const PROJECT = 'datatug-demo-project@datatug@demo-project-1';

function projectUrl(commit: string, folder = 'demo-project-1'): string {
  return `/project/github.com/datatug/datatug-demo-project/${folder}?ref=${commit}`;
}

function registryEntry(overrides: Record<string, unknown> = {}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      storyId: 'sample-replay',
      revision: 1,
      projectUrl: projectUrl(COMMIT),
      walkthroughId: 'sample-walkthrough',
      contentPin: { kind: 'git', commit: COMMIT },
      declarationSha256: DIGEST,
      ...overrides,
    }),
  );
}

function expectedHref(
  commit = COMMIT,
  walkthroughId = 'sample-walkthrough',
): string {
  return `/project/github.com/datatug/datatug-demo-project/demo-project-1/-/walkthrough/${walkthroughId}?ref=${commit}&mode=guided`;
}

describe('recorded investigation discovery', () => {
  it.each([
    [
      'unpinned',
      {
        storeId: 'github.com',
        projectId: PROJECT,
      },
    ],
    [
      'a different commit ref',
      {
        storeId: 'github.com',
        projectId: `${PROJECT}@${OTHER_COMMIT}`,
      },
    ],
    [
      'a separate branch ref',
      {
        storeId: 'github.com',
        projectId: PROJECT,
        branch: 'release/demo',
      },
    ],
  ] satisfies readonly (readonly [string, IProjectRef])[])(
    'matches the canonical folder when the current project is %s',
    (_case, ref) => {
      expect(recordedInvestigationLinks(ref, [registryEntry()])).toEqual([
        {
          storyId: 'sample-replay',
          revision: '1',
          label: 'Sample Replay',
          commit: COMMIT,
          href: expectedHref(),
        },
      ]);
    },
  );

  it("uses only registry identities and each entry's own pin", () => {
    const links = recordedInvestigationLinks(
      {
        storeId: 'github.com',
        projectId: `${PROJECT}@${OTHER_COMMIT}`,
      },
      [
        registryEntry(),
        registryEntry({
          storyId: 'field-notes',
          revision: 3,
          walkthroughId: 'field-notes-tour',
          projectUrl: projectUrl(DIGEST.slice(0, 40)),
          contentPin: { kind: 'git', commit: DIGEST.slice(0, 40) },
        }),
      ],
    );

    expect(links.map((link) => link.label)).toEqual([
      'Sample Replay',
      'Field Notes',
    ]);
    expect(links.map((link) => link.href)).toEqual([
      expectedHref(),
      expectedHref(DIGEST.slice(0, 40), 'field-notes-tour'),
    ]);
  });

  it.each([
    [
      'another owner',
      {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@another-owner@demo-project-1',
      },
    ],
    [
      'another repository',
      {
        storeId: 'github.com',
        projectId: 'another-repository@datatug@demo-project-1',
      },
    ],
    [
      'another folder',
      {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@another-folder',
      },
    ],
  ] satisfies readonly (readonly [string, IProjectRef])[])(
    'never links an unrelated %s',
    (_case, ref) => {
      expect(recordedInvestigationLinks(ref, [registryEntry()])).toEqual([]);
    },
  );

  it.each([
    [
      'a Space project',
      {
        storeId: 'firestore',
        spaceID: 'space-1',
        projectId: 'demo-project-1',
      },
    ],
    [
      'a cloud project',
      {
        storeId: 'github.com',
        projectId: PROJECT,
        projectApi: 'cloud',
        branch: 'main',
      },
    ],
    [
      'a local project',
      {
        storeId: 'http-localhost:8989',
        projectId: PROJECT,
      },
    ],
    [
      'a GitHub ref carrying a cloud transport',
      {
        storeId: 'firestore',
        spaceID: 'space-1',
        projectId: PROJECT,
        projectApi: 'cloud',
        branch: 'main',
      },
    ],
    [
      'a non-canonical GitHub store alias',
      {
        storeId: 'github',
        projectId: PROJECT,
      },
    ],
  ] satisfies readonly (readonly [string, IProjectRef])[])(
    'never links %s',
    (_case, ref) => {
      expect(recordedInvestigationLinks(ref, [registryEntry()])).toEqual([]);
    },
  );

  it.each([
    [
      'a malformed project id',
      {
        storeId: 'github.com',
        projectId: 'not-an-address',
      },
    ],
    [
      'a project id with an empty ref segment',
      {
        storeId: 'github.com',
        projectId: `${PROJECT}@`,
      },
    ],
    [
      'an invalid folder segment',
      {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@..',
      },
    ],
    [
      'a branch conflicting with the project id ref',
      {
        storeId: 'github.com',
        projectId: `${PROJECT}@${COMMIT}`,
        branch: OTHER_COMMIT,
      },
    ],
    [
      'an empty branch',
      {
        storeId: 'github.com',
        projectId: PROJECT,
        branch: '',
      },
    ],
  ] satisfies readonly (readonly [string, IProjectRef])[])(
    'never links %s',
    (_case, ref) => {
      expect(recordedInvestigationLinks(ref, [registryEntry()])).toEqual([]);
    },
  );

  it('refuses a malformed registry entry rather than showing part of the bundle', () => {
    expect(
      recordedInvestigationLinks(
        { storeId: 'github.com', projectId: PROJECT },
        [new TextEncoder().encode('{')],
      ),
    ).toEqual([]);
    expect(
      recordedInvestigationLinks(
        { storeId: 'github.com', projectId: PROJECT },
        [registryEntry(), new TextEncoder().encode('{}')],
      ),
    ).toEqual([]);
  });

  it.each([
    [
      'an address pin that conflicts with the content pin',
      registryEntry({ projectUrl: projectUrl(OTHER_COMMIT) }),
    ],
    [
      'a digest content pin',
      registryEntry({ contentPin: { kind: 'digest', sha256: DIGEST } }),
    ],
    [
      'a non-canonical legacy project address',
      registryEntry({
        projectUrl: `/store/github.com/project/${PROJECT}@${COMMIT}`,
      }),
    ],
  ])('refuses %s', (_case, entry) => {
    expect(
      recordedInvestigationLinks(
        { storeId: 'github.com', projectId: PROJECT },
        [entry],
      ),
    ).toEqual([]);
  });

  it('refuses conflicting registry addresses for one story revision', () => {
    expect(
      recordedInvestigationLinks(
        { storeId: 'github.com', projectId: PROJECT },
        [
          registryEntry(),
          registryEntry({
            projectUrl: projectUrl(OTHER_COMMIT),
            contentPin: { kind: 'git', commit: OTHER_COMMIT },
          }),
        ],
      ),
    ).toEqual([]);
  });

  it('keeps the authored id readable without a business-specific branch', () => {
    expect(recordedInvestigationLabel('phantom-orders')).toBe('Phantom Orders');
    expect(recordedInvestigationLabel('sample-replay')).toBe('Sample Replay');
  });
});

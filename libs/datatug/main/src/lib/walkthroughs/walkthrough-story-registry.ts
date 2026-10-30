/**
 * The bundled, immutable public story aliases.
 *
 * Each entry is the exact closed JSON shape of
 * `parseWalkthroughStoryRegistryEntry` (see `walkthrough-envelope.ts`). The
 * route resolves `/stories/<storyId>/v/<revision>/cases/<chapter>` only to the
 * entry named here, at the entry's exact project commit and declaration
 * digest. There is no "latest" entry and no network registry.
 *
 * The one published revision is the six-case Phantom Orders story at the
 * immutable `datatug/datatug-demo-project` commit `37eb65c4…`. Its canonical
 * project address is the owner's folder address with that exact `ref`, and its
 * declaration digest is the SHA-256 of
 * `demo-project-1/walkthroughs/phantom-orders/walkthrough.json`
 * (14256 bytes). An unknown story, revision or chapter honestly reports that it
 * is unavailable; it never falls back to the newest walkthrough of a project.
 *
 * Entries are raw JSON bytes on purpose: the one existing closed parser
 * (`parseWalkthroughStoryRegistryEntry`) validates them, so this file cannot
 * drift into a second registry schema.
 */
const encoder = new TextEncoder();

/** The immutable public six-case story of the demo project. */
const PHANTOM_ORDERS_REVISION_1 = {
  storyId: 'phantom-orders',
  revision: 1,
  projectUrl:
    '/project/github.com/datatug/datatug-demo-project/demo-project-1?ref=37eb65c4b529574104b94dbad3ca7bd5f3592697',
  walkthroughId: 'phantom-orders',
  contentPin: {
    kind: 'git',
    commit: '37eb65c4b529574104b94dbad3ca7bd5f3592697',
  },
  declarationSha256:
    '86f29de725a5999412cc1196267695720a2f41445fda0ad5498fad4567a4d599',
} as const;

export const WALKTHROUGH_STORY_REGISTRY_ENTRIES: readonly Uint8Array[] =
  Object.freeze([
    encoder.encode(JSON.stringify(PHANTOM_ORDERS_REVISION_1)),
  ]);

/** The declared chapters of the published revision, in declaration order. */
export const PHANTOM_ORDERS_CHAPTER_IDS = Object.freeze([
  'duplicate-payments',
  'payment-impact',
  'failure-window',
  'retry-evidence',
  'root-cause',
  'prevention',
] as const);

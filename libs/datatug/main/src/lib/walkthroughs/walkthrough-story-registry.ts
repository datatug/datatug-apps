/**
 * The bundled, immutable public story aliases.
 *
 * Each entry is the exact closed JSON shape of
 * `parseWalkthroughStoryRegistryEntry` (see `walkthrough-envelope.ts`). The
 * route resolves `/stories/<storyId>/v/<revision>/cases/<chapter>` only to the
 * entry named here, at the entry's exact project commit and declaration
 * digest. There is no "latest" entry and no network registry.
 *
 * The production list stays empty until the six-case story content is
 * published with its immutable commit and declaration digests (Task 3). An
 * empty list means every `/stories/...` address honestly reports that it is
 * unavailable; it never falls back to the newest walkthrough of a project.
 *
 * Entries are raw JSON bytes on purpose: the one existing closed parser
 * (`parseWalkthroughStoryRegistryEntry`) validates them, so this file cannot
 * drift into a second registry schema.
 */
export const WALKTHROUGH_STORY_REGISTRY_ENTRIES: readonly Uint8Array[] =
  Object.freeze([]);

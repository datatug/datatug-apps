# Walkthrough /2 training conformance fixtures

These are byte-identical copies of the canonical Core training corpus. Do not
edit them here; change Core, then re-copy and update the provenance constants
together. The ordinary `/1` corpus stays in `../core-704501d/` at its own
original commit.

| | |
| --- | --- |
| Core repository | `datatug/datatug-core` |
| Core commit | `943053767769e9b44dda9eb701bd25703b03a574` |
| Core source root | `pkg/walkthrough/testdata/` |
| Copied paths | `testdata/corpus-v2.json`, `testdata/provenance-v2.json`, `testdata/declarations-v2/*` |
| Corpus format | `walkthrough-contracts-v2` |
| Base corpus format | `walkthrough-contracts-v1` |

`provenance-v2.json` records the SHA-256 of the training corpus, of every raw
fixture and of the unchanged base `/1` corpus. Each vector's `operation`
selects the explicit entry point: `training-declaration` uses
`parseWalkthroughTrainingDeclaration`, `checkpoint-envelope` uses
`parseWalkthroughCheckpointEnvelope` and `story-registry-entry` uses
`parseWalkthroughStoryRegistryEntry`. Tests re-hash the checked-in copies and
read only these bytes: no sibling checkout, network or implementation output
supplies them.

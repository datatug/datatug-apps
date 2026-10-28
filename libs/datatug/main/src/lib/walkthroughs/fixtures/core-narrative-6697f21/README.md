# Walkthrough narrative/catalogue/closure conformance fixtures

These are byte-identical copies of the canonical Core
narrative/catalogue/closure corpus. Do not edit them here; change Core, then
re-copy and update the provenance constants together. The ordinary `/1` corpus
and the earlier a2 training corpus stay in their own fixture directories at
their own original commits.

| | |
| --- | --- |
| Core repository | `datatug/datatug-core` |
| Core commit | `6697f2190ba8d16ec1cc7083bf3035d6664bee6a` |
| Core source root | `pkg/walkthrough/testdata/` |
| Copied paths | `testdata/corpus-v3.json`, `testdata/provenance-v3.json`, `testdata/narrative/*` |
| Corpus format | `walkthrough-contracts-v3` |
| Base corpus format | `walkthrough-contracts-v2` |

`provenance-v3.json` records the SHA-256 of the narrative corpus, of every raw
fixture and of the unchanged a2 training corpus. Each vector's `operation`
selects the explicit entry point: `narrative-sidecar` uses
`parseWalkthroughNarrativeSidecar`, `message-catalogue` uses
`parseWalkthroughMessageCatalogue`, `locale-selection` uses
`selectWalkthroughNarrativeLocale` and `narrative-admission` builds a declared
test-double owner snapshot and calls `admitWalkthroughNarrative`. Tests re-hash
the checked-in copies and read only these bytes: no sibling checkout, network or
implementation output supplies them.

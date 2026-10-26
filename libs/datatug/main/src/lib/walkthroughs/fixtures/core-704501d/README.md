# Walkthrough /1 conformance fixtures

These are byte-identical copies of the canonical Core corpus. Do not edit them
here; change Core, then re-copy and update the provenance constants together.

| | |
| --- | --- |
| Core repository | `datatug/datatug-core` |
| Core commit | `704501dd1b46b2da330574b6bf8aa53a07a25a4d` |
| Core source root | `pkg/walkthrough/testdata/` |
| Copied paths | `testdata/corpus.json`, `testdata/provenance.json`, `testdata/declarations/*` |
| Corpus format | `walkthrough-contracts-v1` |
| Corpus SHA-256 | `36afb9f3b454b27fc1c351a5cab255c15fade2560fe4cbb5ec3d0de491316b20` |

`provenance.json` is copied from Core and records the SHA-256 of the corpus and
of every declaration file. `walkthrough-parity.spec.ts` re-hashes the checked-in
copies and fails if any byte differs. Tests read only these checked-in bytes:
no sibling checkout, network or implementation output supplies them.

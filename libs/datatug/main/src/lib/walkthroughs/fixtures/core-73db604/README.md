# Walkthrough /1 conformance fixtures

These are byte-identical copies of the canonical Core corpus. Do not edit them
here; change Core, then re-copy and update the provenance constants together.

| | |
| --- | --- |
| Core repository | `datatug/datatug-core` |
| Core commit | `73db604504fae84905ff3b1ce38944fffd490bf4` |
| Core source root | `pkg/walkthrough/testdata/` |
| Copied paths | `testdata/corpus.json`, `testdata/provenance.json`, `testdata/declarations/*` |
| Corpus format | `walkthrough-contracts-v1` |
| Corpus SHA-256 | `b10844efba0234e8968baa121a7796cef85b3ca878681d1e8d4a7eccb22f7576` |

`provenance.json` is copied from Core and records the SHA-256 of the corpus and
of every declaration file. `walkthrough-parity.spec.ts` re-hashes the checked-in
copies and fails if any byte differs. Tests read only these checked-in bytes:
no sibling checkout, network or implementation output supplies them.

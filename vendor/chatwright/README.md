# Vendored `@chatwright/player-core`

This directory contains one immutable, already-accepted Chatwright artifact.
It is a normal local file dependency, not copied TypeScript sources and not a
machine temporary path.

|                                        |                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------ |
| Package                                | `@chatwright/player-core`                                                |
| Version                                | `0.1.0`                                                                  |
| File                                   | [`chatwright-player-core-0.1.0.tgz`](./chatwright-player-core-0.1.0.tgz) |
| Size                                   | `44131` bytes                                                            |
| SHA-256                                | `71e8bf8e275f8ec9a691ba002e7d479cf4e3e43c089152b8dc493214b1f4e46d`       |
| Source repository                      | `chatwright/studio`                                                      |
| Source directory                       | `packages/player-core`                                                   |
| Source commit                          | `3692f4988530c62438711ba373d2ee1fcdb863da`                               |
| Licence                                | Apache-2.0 (`LICENSE` and `NOTICE` are inside the tarball)               |
| Runtime / peer / optional dependencies | none                                                                     |

The artifact is the accepted Task1 packed build. It is copied byte-for-byte;
this repository did not rebuild or regenerate it. The copy was verified against
the accepted SHA-256 above before the dependency was installed. Do not edit the
tarball in place and do not replace it with copied `dist/` output.

## Reproducing the artifact

From a clean `chatwright/studio` checkout at the pin above:

```sh
git checkout 3692f4988530c62438711ba373d2ee1fcdb863da
pnpm --filter @chatwright/player-core build
pnpm --filter @chatwright/player-core pack --pack-destination <output-directory>
sha256sum <output-directory>/chatwright-player-core-0.1.0.tgz
```

The Task1 proof command is `pnpm prove:player-core` from the Studio repository
root; its packed runtime and declaration proofs run against the tarball alone.
A future Chatwright change must be pinned, reviewed and re-vendored as a new
pinned artifact; this repository performs no npm registry publication and uses
no registry credentials.

## Consumption

`package.json` declares the dependency as:

```json
"@chatwright/player-core": "file:vendor/chatwright/chatwright-player-core-0.1.0.tgz"
```

The public entry point is the package root only. DataTug imports the published
compiled ESM and declarations; it does not import package-private files.

# Vendored libsignal dependency

`libsignal-6.0.0.tgz` is a historical vendored copy of WhiskeySockets/libsignal-node 6.0.0. It is retained for compatibility with older rollback snapshots, but it is no longer part of the active dependency tree.

The portal now pins Baileys 7.0.2, which resolves the patched `libsignal@6.0.1` package from the npm registry. The lockfile is regenerated and checked in CI whenever this runtime version is changed.

Do not restore the old local tarball as the active dependency. If the Baileys version changes again, update the package manifest and lockfile together and verify the resolved libsignal version.

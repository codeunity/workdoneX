# 0002 · Update from GitHub Releases with one signing key

Accepted 2026-12-23

## Decision

Installed apps read `latest.json` from the newest release of the public repository codeunity/workdoneX.
The Tauri updater installs only files signed with our updater key, and only if they were signed for the
announced version (`requireSignedVersion`). The shell owns the check and the installation. The webview
gets no network access and no updater permissions.

## Evidence and tradeoffs

The address and the public key are part of every installed app. Renaming the repository, making it private
or losing the key cuts off installed apps. The key does not replace code signing by Apple or Microsoft.

## Revisit

Revisit when releases move or code signing is added. To change the key or the address, first publish an
update that contains the new value and is signed with the old key. When the key changes,
`scripts/release.mjs` must check that one release against the old public key.

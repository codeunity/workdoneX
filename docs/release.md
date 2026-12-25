# Releases and updates

The app checks `latest.json` of the newest published GitHub release once per start and again after a
failed installation. Settings → About shows the version, the commit date of the build and the update.
**Update** downloads the signed file, installs it and restarts the app.

## Once: create the updater key

Every installed app accepts only updates signed with this key. If it is lost, installed apps can never
update again. If it leaks, someone else can sign updates.

1. Run `npx tauri signer generate -w ~/.tauri/workdonex.key` and choose a password.
2. Copy the content of `~/.tauri/workdonex.key.pub` to `plugins.updater.pubkey` in
   `src-tauri/tauri.conf.json` and commit it.
3. Store both files and the password in the password manager. Copy `workdonex.key` to `~/.tauri` on the
   second build machine. Copy the file itself, because an added line break makes it unusable. Never
   commit the private key.

The repository must be public. Otherwise the app cannot read the releases.

## Every release

Use an Apple Silicon Mac and a Windows x64 machine with the `gh` CLI signed in.

1. Raise the version in package.json, run `npm run sync-version` and merge to main.
2. On both machines, one after the other, check out the current main without local changes or untracked
   files. Run `npm ci`, then `npm run release`. It asks for the key password, unless
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is set. Each run uploads to the same draft release. The second one
   adds `latest.json` when all files are there. If a run fails, run it again.
   On the Mac, allow the terminal to control Finder when asked. It lays out the DMG window.
3. Wait for the message that the draft is complete. Until then it is called "(incomplete)" and marked as
   a pre-release, which installed apps ignore. Then publish it on GitHub as a normal release. Apps see the
   update from now on.

To build a version again before it is published, delete the draft if main has changed.
Never replace files of a published release. Publish a new version instead.

## First installation

The app is not code-signed yet. On macOS, move it to Applications, then use Privacy & Security → Open
Anyway. On Windows, use More info → Run anyway.

Rehearse the installation locally with [release-proof](release-proof.md).

# Local installer and updater rehearsal

Use an x64 Windows machine or an Apple Silicon Mac with Node 24, npm 11.19.1 in the 11.x series,
rustup, and Tauri platform prerequisites. On the Mac install Xcode command line tools. Work in a
graphical login session so the DMG can be assembled. Use the native arm64 Node and Rust toolchains.

1. Run `npm ci`, then `npm run release-proof`. Leave the terminal running. This uses a fresh temporary
   directory, a disposable updater key, an ephemeral loopback port and the separate app identifier
   `de.codeunity.workdonex.proof`. Keep both builds from the same run together. The key is deleted
   after signing. The proof builds are for local testing only.
2. Open the printed directory. Install **0.1.1** using its NSIS installer on Windows or copy
   **workdoneX Proof.app** from the 0.1.1 DMG to Applications on macOS and eject the DMG.
   The macOS build is ad-hoc signed. Check it with
   `codesign --verify --deep --strict "/Applications/workdoneX Proof.app"`.
   Use Privacy & Security → Open Anyway only for your own locally built app if required.
3. Launch the installed copy. Both versions first run an IPC smoke test in the webview. Version
   0.1.1 then automatically checks the local latest.json and installs the signed update.
   Expect a manifest request and a download in the terminal. The Windows payload is NSIS.
   The Mac payload is the signed `target/release/bundle/macos/workdoneX Proof.app.tar.gz`.
   Reopen the app if it did not restart automatically.
4. Check Settings → About for **0.1.2**. After a few seconds expect `IPC passed 0.1.2`
   in `%LOCALAPPDATA%\de.codeunity.workdonex.proof\proof.txt` or
   `~/Library/Caches/de.codeunity.workdonex.proof/proof.txt`. Quit, stop the server with Ctrl+C,
   and uninstall the test app. Discard its temporary installers. Never distribute these builds.

The regular app has no update endpoint or test key. The proof feature and loopback HTTP configuration
are confined to this exercise. A production signing key, release channel and updater UI remain future work.

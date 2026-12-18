# 0001 · Pin Rust and generate the IPC contract with tauri-specta

Accepted 2026-12-18

## Decision

Pin Rust 1.100.1, tauri-specta 2.0.0-rc.30, specta 2.0.0-rc.29 and specta-typescript
0.0.16. Use the same command registration for Tauri and TypeScript generation. Commit the
generated bindings and compare them with fresh output in the Rust tests.

## Evidence and tradeoffs

On Rust 1.92.0, specta 2.0.0-rc.28 failed with E0658 at `fmt::from_fn`
(`debug_closure_helpers`). The same crate compiled on 1.100.1. With the pinned release
candidates, the Windows installer rehearsal exercised generated commands, progress channels
and cancellation across the webview boundary. Generating commands as well as data types removes
a manual list of invoke names and argument mappings. The release candidates can still change
their generated API, so upgrades require a deliberate review of the diff.

## Revisit

Revisit when tauri-specta v2 stabilizes, a toolchain or security update is needed, or a new
IPC shape cannot be represented. Apply the dependency grace period, regenerate with
`npm run bindings`, inspect the contract, run `npm run check` and repeat the IPC smoke test
on Windows and macOS.

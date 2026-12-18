# workdoneX

Read [product](docs/product.md) and [architecture](docs/architecture.md) first.
Use Node 24, npm 11.19.1 or later in 11.x, rustup and the platform Tauri prerequisites.
Run `npm ci`, `npm run setup` (local pre-push hook), then `npm run tauri dev`.
Build core alone with `cargo build --locked -p workdonex-core`.

- Keep application logic, adapters and SQL in crates/core with no Tauri dependencies. The shell
  resolves OS paths and owns IPC, permissions and packaging. React owns presentation, translation
  and interaction. Use generated contracts at the boundary.
- Style components with Tailwind utilities using semantic tokens exposed by `@theme inline` in
  `src/style.css`. Define light and dark values together by scheme. Keep shared control styles in React
  wrappers. Reserve CSS for global defaults and effects that utilities cannot express clearly, such
  as the layered gradients in theme previews.
- Keep both lockfiles. Wait seven days after publication for npm and crates.io versions, including
  transitive ones. Downgrade with `cargo update -p NAME --precise VERSION` where necessary.
  Security fixes only may use dependency-exceptions.json with ecosystem, package, exact version,
  advisory and expiry (UTC). For npm also set min-release-age-exclude for that name.
- Use short branches from main, Conventional Commits and small squash PRs. Request second review for
  identity, migrations, privacy, auth and posting. Record hard-to-reverse decisions in docs/decisions.
  Choose SemVer by hand in package.json and run `npm run sync-version`.
- Done means acceptance criteria, normal and failure tests with synthetic data only, current docs,
  migrations and bindings, and `npm run check` passing locally. Verify OS-specific behavior on each
  target, and UI in German and English, light and dark, by keyboard. Avoid sensitive logging and
  unplanned network access. No CI workflows.

Regenerate IPC commands and DTOs with npm run bindings after changing Rust wire types. Keep the typed adapter in src/ipc.ts and never edit src/bindings.ts by hand.

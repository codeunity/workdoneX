# workdoneX — tech stack and architecture

Status: draft, 2026-12-18. Settled with GPT Astra 6.3 (high) in two rounds, plus Christoph's decisions. Peer
claims were checked against the code and the installed CLIs.

---

## Stack

| Area | Choice | Reversal |
|---|---|---|
| Shell | Tauri 2 (stable v2; v3 is alpha). WebView2 on Windows, WKWebView on macOS. | moderate to expensive |
| Domain logic | Rust core crate, independent of Tauri (decided; Electron + TS was the alternative) | expensive |
| UI | React 19, TypeScript, Vite, Tailwind 4, Base UI primitives (own styling), TanStack Query, react-i18next + Intl | cheap to moderate |
| Timeline | SVG with HTML labels; lane layout as a pure function; Canvas only if measured | cheap |
| Storage | Two SQLite databases: durable app-local data, and a rebuildable index/cache | moderate |
| Git | installed git CLI, argument arrays, bounded concurrency, network only to fetch on request | cheap |
| Releases | GitHub Releases, built and published locally, Tauri updater (`latest.json` with notes) | signing keys: one-way door |
| Tooling | npm; oxfmt + oxlint (no ESLint/Prettier); rustfmt + clippy | cheap |
| Dependencies | 7-day grace period before adopting a new package version (npm and Cargo), except security patches | cheap |
| Checks | **No CI.** All checks run locally (one check command); Rust + frontend tests, synthetic fixture stores, few WebdriverIO E2E flows | cheap |

Rejected: Bun sidecar (extra runtime, process, signing and IPC boundary for little gain), Wails (Go), Avalonia/MAUI
(rebuild the web UI), libgit2/gitoxide (only if spawning git is a measured bottleneck), public plugin system
(premature), custom updater from workdone (Tauri does it signed).

## Shape

```text
React UI
   │ typed commands, queries, progress channels (types generated for TS)
Tauri shell (thin: IPC, permissions, packaging)
   │
Core crate
   ├── Application services: scope queries · assignment · index coordinator · summaries · reporting queue
   ├── Domain: evidence · projects · day context · reports
   └── Adapters: Git · Claude Code · Codex · T3 Code · (later: activity, calendar)
                 summary writers · Keycloak + codeunity time · SQLite · OS credential store
```

Data flow: discover → observe → deduplicate → assign → query by scope → preview + summarize → edit report →
persist submission → post → reconcile receipt.

Layout: `src/` (React), `src-tauri/` (shell), `crates/core/`, `fixtures/`. One repo, Cargo + npm, no monorepo
tooling, no CI workflows.

## Sources and integrations

- Built-in adapters behind one contract. A source:
  1. reports availability and capabilities;
  2. discovers candidate projects and locations;
  3. reads changes since a checkpoint (cancellable, with progress);
  4. returns normalized observations with provenance, IDs and deletions;
  5. loads details or selected content on demand.
- Two output kinds: **project evidence** and **day context**. Day context shares scheduling and storage, never
  enters assignment, summaries or duration hints.
- Integrations (codeunity time) and summary writers have their own contracts.
- Three layers: **observation** (what a reader found) → **evidence** (canonical item, one or more observations) →
  **assignment** (manual decision or rule result). Assignments live in the durable DB, so rebuilding the index never
  loses them. Manual wins; zero or several matching projects → Unassigned, with the reason kept.
- Readers know their format only. They never assign projects or decide what is billed.
- Git is read live, without an index: 61 repositories take about 1.5 s for a scan and 1 s for the commits of a
  month, with 8 processes at once. Line counts (`--numstat`) would take 6 s. So they are read, like the rest of
  the message, only for a commit whose row is opened, which takes about 30 ms.
- Later, with agent sessions: an incremental index, not read-on-demand. `~/.claude/projects` alone is ~1000
  files, ~2 GB.

### Reading other apps' stores

- SQLite: `mode=ro`, query-only, short transactions, respect WAL; never `immutable=1`, never checkpoint, never
  copy only the main file. Check tables/columns first; an unknown schema disables that reader with a clear message.
  Bundled SQLite ≥ 3.51.3.
- JSONL: checkpoint = file identity + byte offset + mtime. Handle partial last lines, truncation, replacement.
- Codex: `state_5.sqlite` has thread-level times only. Per-turn times come from the rollout files
  (`threads.rollout_path`, `.jsonl` or `.zst`; some paths are missing).

### Repositories

- `crates/core/src/git.rs` runs the installed git. It removes inherited `GIT_` variables, so a hook cannot
  redirect it, but keeps those for the user's configuration files, ssh program and certificates. It never looks
  above the repository. All calls but the fetch only read and block every transport, so git cannot download
  anything.
- A repository is stored by the path of its main checkout. The scan stops at a `.git` entry and skips links,
  hidden folders, `node_modules`, `dist`, `build` and the application data in the home folder.
- Fetching uses the remotes, mappings and access that git already has, and never asks for a password. It
  updates the branches of the remotes and removes those that are gone there, so that after a squash merge only
  the squash commit shows. Tags and `FETCH_HEAD` stay as they are, and git's automatic cleanup does not run.
- If a remote is mapped to anything outside `refs/remotes`, such as local branches, the app refuses to
  fetch the repository and leaves it untouched. A fetch would replace or delete local work there.
- Only the user starts a fetch. In the background it would weaken `git push --force-with-lease`, which compares
  with the branches that a fetch updates.
- `refs/prefetch`, where git puts its own background fetches, does not help. A push does not update it, so
  rebased commits would show twice.
- The core says why a repository was not fetched: refused because of such a mapping, not finished after two
  minutes, or failed. The view shows this in one line and keeps the details in the tooltip.
- After two minutes the app stops waiting, but git is not killed. It could leave a lock in the repository.
  So "not finished" is final for the app, while git may still succeed. The commits show with the next reading.
- The next fetch does not wait for such a leftover git, as one that hangs forever would block the repository.
  So more than 8 can run, and a late one can bring back an older or deleted branch of a remote, or drop its
  reflog. Another fetch normally corrects the branch. Like any fetch, a late one weakens
  `git push --force-with-lease`.
- The shell opens the folder picker. The webview has no dialog or file system permission.

### Commits

- Placed at **author date** in the timezone of the computer. Commits add no duration. Deduplicated
  by full object ID; every repository association kept.
- `--since` filters by committer date, and git sorts by it. A rebase renews that date, so compare author dates
  and leave only the start of a range to git.
  It also stops at the first older commit: newer ones behind a branch tip with an old committer date are missed.
  `--since-as-filter` (git 2.37) finds them but reads the whole history.
- Known misses: work on an amend day, effort of a cherry-pick, hosted squash merges (the original commit dates
  are lost; the squash shows on one day).

### Session activity and de-duplication

- A thread's lifetime is not work time (threads can span weeks). Activity comes from turns/messages:
  - Claude Code: per-entry `timestamp`; session = `sessionId` (= file name).
  - Codex: rollout events (`task_started`, `task_complete`, `turn_aborted`); session = `threads.id`.
  - T3 Code: `…_provider_turns.started_at/completed_at`, message `created_at`.
- Interval rule: prefer completed turns, else message events; merge gaps ≤ **10 min** within a native session;
  isolated timestamps have zero length; never extend an unfinished turn to "now"; clip to local days; union per
  project and day for the duration hint. The hint estimates agent activity and stays advisory.
- Same session in T3 and Claude/Codex: join `(provider, nativeId)` from T3
  `orchestration_v2_projection_provider_threads.payload_json → $.nativeThreadRef.nativeId` (attempts:
  `run_attempts.payload_json → $.nativeThreadId`) against Claude `sessionId` / Codex `threads.id`. Verified on
  local metadata: all matched. Never merge by title, folder or nearby time. T3's `thread_id` stays the grouping
  identity (one T3 thread can hold several native sessions).

## Local data

| Durable (app-local data dir) | Rebuildable (cache dir) |
|---|---|
| projects, mappings, identities, rules | observations, provenance |
| manual overrides, identity aliases | timestamps, display metadata |
| settings, saved scopes | source checkpoints, health |
| edited summaries + citations | derived assignments |
| account-scoped links, drafts | cached time reads |
| pending submissions, receipts | |

- Store `data/workdonex.sqlite` under the app-local data directory and `cache/index.sqlite` under
  the app cache directory. Windows can resolve both roots to the same location. Only the cache
  subdirectory is disposable. Pre-release roaming data is left untouched.
- Tracked repositories and git identities are one JSON value in `settings`, like the preferences. Changes are
  sent as differences and applied in one transaction, so an outdated window cannot overwrite the rest.
- Versioned transactional migrations; back up before destructive ones. No transcripts stored by default.
- Instants in UTC; reporting timezone kept; time-record dates are calendar dates.
- Links, drafts, submissions and caches are scoped by time environment and account. Unfinished reports keep their
  original destination after a relink.
- One-way doors before first distribution: app identifier (bundle ID), durable evidence identity, account scoping.

## Summary writers

- Writer contract: immutable, previewed request; streaming; cancellation; model-specific options (no fake
  universal "effort"); structured citations to local evidence IDs; edited text kept separate from generated text.
- **Decided: local CLIs, no API keys** — as T3 Code does it (verified in the installed T3 Code bundle):
  - Claude through the Claude Agent SDK, which spawns the user's installed `claude` binary under their own login
    (binary path configurable). workdoneX's core is Rust, so it drives `claude -p` with stream-json directly —
    the same protocol the SDK wraps.
  - Codex through `codex app-server` (JSON-RPC over stdio), with configurable binary, `CODEX_HOME` and launch
    arguments.
  - **Two writers, not three:** Claude (Claude Code) and Codex (GPT models). "GPT" is a model choice inside the
    Codex writer, as in T3 Code.
  - Per writer in Settings → Summaries: binary path, model list read from the CLI, effort where the model has it.
  - Provider APIs stay possible later behind the same writer contract.
  - Claude Code 2.1.352 (verified flags): `claude -p --safe-mode --restricted --tools "" --strict-mcp-config
    --disable-slash-commands --no-session-persistence --system-prompt <ours> --output-format stream-json`, with
    `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, empty temp cwd, input via stdin. Not `--bare` (skips OAuth). Managed
    settings/hooks can remain. Anthropic's terms allow a user signing in to the unmodified binary with their own
    subscription; never handle their credentials.
  - Codex 0.179.0: `codex exec --ignore-user-config --ignore-rules --ephemeral --sandbox read-only --json …` plus
    feature disables (or the equivalent app-server thread config). Weaker isolation: no universal tools-off flag;
    global `CODEX_HOME/AGENTS.md` still loads.
- Preview wording: "This is what workdoneX passes to <writer>. The CLI may add its own instructions, environment
  information and organization-managed context." Show our instructions too. Titles and paths count as sent data.

## codeunity time

- Keycloak 26.7.2: separate **public** desktop client per environment, auth code + PKCE S256, system browser.
  Redirect `http://127.0.0.1/callback` registered without port; listener on `127.0.0.1:0` (RFC 8252 §7.3,
  supported by 26.7.2).
- "Require DPoP bound tokens" on, as for time's web client; the time API takes the access token as plain Bearer
  and doesn't check the binding. Access token in memory; refresh token + DPoP key in Keychain / Windows protected storage.
  Serialized refresh; revoke and clear on sign-out.
- Small hand-written Rust HTTP adapter, contract-tested against time's OpenAPI.
- Keycloak clients `workdonex-dev` / `workdonex-prod`, set up by Christoph (see "Keycloak setup" below).
- Durations in hundredths of an hour (0.5 h = 50). Reserved and invoiced records are locked. Filter existing
  records to the current user (privileged users see others).
- **Posting** — codeunity/time#431, merged 2026-12-21 in time#432 (`timerecords.create-multiple` stays unchanged):
  - `POST /api/timerecords.create`, **one record per request**, idempotent by a client-generated
    `idempotencyKey` (uuid). Request: `{ idempotencyKey, date, projectId, duration, description, onSite }`, all
    required. Records are independent; no all-or-none, no batch.
  - First call and every repeat → `200 { idempotencyKey, id }`. The `id` is a receipt of the creation, not a
    promise the record still exists. Same key + same content returns the original `id`, also after the record was
    edited, moved or deleted in time (it doesn't come back), after its project was deleted, or after access was
    lost, as long as it's the same active account. Same key + different content → `409` (client bug: stop and
    show it).
  - A key belongs to one tenant, one user and the operation. Keys are kept without expiry for now and deleted with
    their user or tenant; a later cleanup may use a long window (e.g. one year). Don't rely on retries older than
    that. Repeats of the same key wait for the first attempt, so a resend during a slow first call gets its `id`.
  - `timerecords.get` doesn't return the key. No reading first: resending the stored request is the
    reconciliation.
- **Submission rule in workdoneX:**
  - One key per record. Persist the exact request (key + payload) and the account it belongs to before sending.
    A submitted record is frozen; a different record gets a new key. Never reuse a key for another record; never
    resend an unanswered record under a new key.
  - Final answers: `200` (store `id` as receipt); `400`, `403`, `404`, `409` **only** as time's
    `application/problem+json`, and `403` only without the no-access type `tag:codeunity.de,2026:time/no-access`.
  - Everything else is unclear: network errors, 5xx, 401, a no-access 403, any 4xx without time's problem body
    (e.g. a time version without the endpoint). Sign in again if needed and resend the same request under the
    same account. If it keeps failing, show it; never drop it.
  - **Open for M5:** what the dialog shows after a `409` or a partial success; whether retries run automatically
    or on user action; what happens to pending sends on account or environment switch. Pending sends never move
    silently to another account (a deleted and recreated user with the same email is a different account) and
    never become a new send.

## Distribution

- **Decided: unsigned at first** (team-internal). Windows x64 NSIS installer, macOS arm64 DMG (ad-hoc signed,
  which Apple Silicon requires). First launch needs "More info → Run anyway" (SmartScreen) or "Open Anyway" in
  macOS Privacy & Security. Later: Azure Artifact Signing (~$10/month) and Apple Developer ID + notarization
  ($99/year).
- Supported: macOS 13+ (Apple Silicon), Windows 10/11 x64. Christoph builds releases on his Mac and Windows
  machine. Windows arm64 / Intel Mac only if the team needs them.
- Bundle identifier `de.codeunity.workdonex` (fixed). Licence MIT when public.
- Tauri updater signing key (free, separate from code signing) is needed from the first release: protected and
  backed up; losing it strands installed apps. Publish a release only when all artifacts and `latest.json` exist.
  Save drafts before installing (the Windows updater quits the app).
- **Decided: the repo becomes public** (like workdone) just before the first release, so the updater reads public
  GitHub releases without a token.

## Keycloak setup (per environment, `<env>` = `dev` | `prod`) — done by Christoph, 2026-12-18

Same as the `time-<env>` app client in time's `docs/keycloak.md`, minus what a desktop app doesn't need.

- Clients → Create client: OpenID Connect, Client ID `workdonex-<env>`, Name `workdoneX (<env>)`
- Capability config: Client authentication off · Standard flow on · Direct access grants off · Require PKCE on,
  `S256` · Require DPoP bound tokens on
- Login settings: Valid redirect URIs `http://127.0.0.1/callback` (no port, no wildcard) · Valid post logout
  redirect URIs empty · Web origins empty · Login theme `time`
- Client scopes tab: `offline_access` stays Optional (workdoneX requests it → 30 days idle / 60 days max)
- `workdonex-<env>-dedicated`: Audience mapper (`audience`, custom audience `time-api-<env>`, access token on,
  ID token off) · Scope tab: Full scope allowed off · no `permissions` mapper
- Check a decoded access token: `aud` exactly `time-api-<env>`, `azp` `workdonex-<env>`, `email`,
  `email_verified`, `cnf.jkt`; no `client_id`, no `permissions`

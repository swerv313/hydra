# Hydra Butler project state

Updated 15 December 2026 (Sydney). Read [AGENTS.md](../AGENTS.md), the [development guide](butler-development.md) and [engine registration notes](toolkit-engines.md). Entries below the current milestone are historical snapshots.

## Butler Test 313 verified; next findings presentation milestone

Build 313 (da550312) passed [Windows validation and publication](https://github.com/swerv313/hydra/actions/runs/49243232446) and [protocol validation](https://github.com/swerv313/hydra/actions/runs/49243232190). Owner reported all 9 manual checks passed. World Tamer screenshot: 102/102 discovered source scripts read, 102/102 discovered compiled scripts inspected (RPC2), 2 named screen files without a standard Gallery declaration, 2 compiled files with gallery evidence, 0 candidate codes and analysis/retention limit warning. Existing compatibility checks remain read-only; no inference about actual unlock state.

Next milestone separates discovered-file coverage, finding retention and cross-file trace limits; adds aggregate named label and mixed API/screen indicators; groups retained source/compiled references by exact normalized path stem and finding category while preserving every original retained location. Search and filters use existing native styling. This is presentation-level grouping, not removal of evidence before the 100-result cap, and does not establish equivalence or expand code discovery. Three synthetic regression tests added. Windows CI and runtime verification pending; no local checkout available. No changes to save operations, code storage, engine registry, updater or beta.

## Butler Test 312 owner verification and next scanner milestone

Build 312 (commit e3f03a1f) passed the [Windows build and publication](https://github.com/swerv313/hydra/actions/runs/49119122806) and [protocol validation](https://github.com/swerv313/hydra/actions/runs/49119122889). Owner reported 10/10 manual checks passed, including installation, personal code add/reveal/hide/copy, persistence, per-game isolation, removal, existing scans and save profile visibility. Encryption implementation uses Windows safeStorage; runtime behavior was owner-tested, ciphertext was not independently inspected.

Next milestone: aggregate compatibility evidence for standard gallery declarations, custom gallery/memories screens and replays, compiled gallery expression coverage and RPC2 versus legacy format counts. Distinguish discovered files, limit skips, read/format failures, linked paths and directory traversal limits. Incremental directory enumeration keeps the existing scan bounds. Additional compiled string token types are checked for access warnings only; no new candidate extraction or protection bypass. Three synthetic regression tests added. No local checkout available; Windows CI and owner runtime verification pending. No changes to the registry, personal code storage, saves, updater or beta.

## Next toolkit milestone

Owner reported all nine manual regression checks for 311 passed (automatic update, Library/settings, toolkit, Ren’Py detection, scan, diagnostics, save profile visibility, switching games and launch). The next change adds engine-neutral encrypted personal code management, with per-Library-game isolation, masked display, explicit reveal/copy and removal, no automatic application or plaintext fallback. Standard Gallery API evidence is improved and additional compiled seen-content expressions are recognised; compiled analysis is still expression-only. Whole-file access indicators also exclude legacy literal candidates. No protected codes, game files or saves modified. Synthetic regression coverage added; Windows encryption, UI and CI validation pending. No local Codex environment available. Beta unchanged.

## Butler Test 311 published

The reviewed engine foundation fast-forwarded into `feature/itch-butler-connection` at [65f005b61](https://github.com/swerv313/hydra/commit/65f005b61cd4bbe12cde3ae6f38fcdbec0bcaaed). The [normal Windows workflow](https://github.com/swerv313/hydra/actions/runs/49116512766) passed in 11 min, including 126/126 validation tests and 27/27 catalogue checks, type checking, packaging and publication. Protocol validation passed separately. All 1,319 Yarn archives restored. Dependency installation took 281 s and Windows packaging took 236 s.

Verified the live `test.yml` version `4.4.2-test.311`, the downloadable blockmap and the installer’s size and SHA-512. Beta branch and beta manifest were unchanged. Installed Windows update, real-game toolkit and profile UI checks remain for the owner. No new engine scanner beyond Ren’Py.

## Engine review corrections

The owner reported that independent architecture review passed. The Windows Butler validation job now includes `renpy-engine.test.ts`. Loose-script searches that exceed 1,000 entries or skip eligible directories beyond depth three without finding evidence now return `limited`. This blocks fallback dispatch even when a different nested layout looks valid. Intentionally ignored directories do not cause a depth warning.

Both new regression tests failed before the fix. On Linux with Node 22.21.0, `npm run test:renpy` passed 59/59 in 8.9 s. Running the updated workflow’s Node validation command locally passed 125/126 in 13.9 s, with the Windows-only 7-Zip test skipped. Targeted strict TypeScript checks for the engine and layout tests and their dependencies passed. Review branch only. No Windows run, merge or publication.

## Multi-engine foundation for independent review

Review branch `codex/toolkit-engine-foundation` starts at `feature/itch-butler-connection` commit `9b86fa3ba7bae22cf77183cc89b7cb910f8912f9`. Verified the [Windows run list](https://github.com/swerv313/hydra/actions/workflows/itch-butler-windows.yml) reported success for build 310 and the live test manifest returned `4.4.2-test.310`. The beta tip remained `6f86e3963`. This milestone is review only. No merge, Windows build, installer or feed change.

- The shared toolkit now detects an engine from a verified managed installation. Ren’Py is the first and only scanner. The Windows Unity marker reports unsupported, RPG Maker remains unimplemented. Unknown, ambiguous, unreadable and limited results do not dispatch a scanner.
- The existing toolkit route shows the detected engine, evidence and capabilities. The legacy scan endpoint and Ren’Py report shape remain available. Profile handling, restore confirmations, backups and access-control exclusions remain engine-specific. No updater, workflow, app identity or channel settings changed.
- Owner feedback on 310 reported two possible menu files, two input/action indicators, two in-menu warnings and zero resolved links for World Tamer. Treat this as read-only compatibility evidence. Access requirements remain unverified. No real game files were used for this milestone.

### Local evidence

Linux, two CPUs, Node 22.21.0, existing dependencies and isolated Electron watcher. Timings are elapsed wall time with concurrent watcher rebuilds and overlapping TypeScript checks. Suites overlap, so do not add their counts.

| Check | Result | Time |
| --- | --- | --- |
| `npm run test:renpy` before changes | 49 passed | 8.3 s |
| `npm run test:renpy` after changes | 57 passed, including 8 new tests | 10.8 s |
| `npm run test:butler` | 123 service/metadata and 27 renderer tests passed, 1 Windows-only archive test skipped | 63.8 s |
| `npm run typecheck:node` | Main and preload passed | 76.6 s |
| `npm run typecheck:web` | Renderer passed | 146.6 s |

The nine new TypeScript and TSX files passed ESLint and Prettier. The new registry suite also passed through the repository’s ts-node loader. Local smoke checks used a simulated Library and receipt store for invalid inputs, locks, receipt changes and legacy response parity, and a simulated renderer bridge in JSDOM for unsupported state, retry, detection, profile visibility and report rendering. Those one-off checks are separate from the committed synthetic suite. Early type checks caught unsupported shared subpath aliases, replaced with relative type imports.

Next step is independent review. Native Windows receipts, live library/download interactions, installation via updater and real-game UI remain untested here. Review the [branch comparison](https://github.com/swerv313/hydra/compare/feature/itch-butler-connection...codex/toolkit-engine-foundation) before any later integration. A push to the active feature branch can publish a public test build.

## Build 309 owner verification and next milestone

Build 309 passed Windows build, validation, protocol and publication. World Tamer owner screenshot confirmed two possible unlock-menu files, two input/action indicators, both files excluded and zero resolved links. This does not establish the gallery's entitlement requirements. The next change reports aggregate warning placement (inside identified menu, elsewhere, uncertain), keeps protected/ambiguous files excluded and adds synthetic negative tests. No code extraction from excluded files or access changes. Windows CI and real-game verification pending. Build 309 restored all 1,319 Yarn archives but dependency installation took 294 s, with approximately 10m58s total processing versus 9m55s for build 308. Warm cache has not improved end-to-end duration; keep local watcher as the preferred development route.

## Next scanner milestone

Build 308 passed Windows packaging, validation (111/111), catalogue regression tests (27/27) and test publication. The owner confirmed a World Tamer scan with 102 readable sources, 102/102 compiled scripts, 5/5 archive indexes, 100 displayed references and zero code candidates. Full compiled control flow is not established. This change prioritises unlock references within bounded result lists and adds aggregate menu/input/action diagnostics, with protected and unsupported source exclusions retained. No actual game code or access checks resolved. Added synthetic regression tests; Windows CI and owner verification pending. Build 308 was the first cold archive-cache run (1,319 Yarn archives populated); a warm-cache comparison is still needed.

## First local feature after workflow changes

Gallery Manager → Scan gallery compatibility now compares the game folder and AppData when both persistent files can be read and the location is unambiguous. It checks whole-file equality and lists differing comparable literal field names from recognized persistent states. It reuses the existing scan, keeps hashes and values local to main and writes nothing. Results clear on restore. No real-game or packaged Windows verification yet.

Local Linux timing from the initial test start through the retest was 68 seconds. Baseline 39/39 in 15 s, implementation 39 s and retest 42/42 in 14 s. The three new synthetic tests cover equality, differing candidates, trailing bytes, missing and unsupported inputs. Timing excludes separate TypeScript checks and packaging.

## Gallery screen discovery

The installed-source scanner now links a screen-local text input to a literal comparison and a single guarded gallery or replay button. It only reports a possible code. No game code runs and no save is modified. The Ren’Py suite passed 44/44 in 4.8 s, including a synthetic installed folder and negative cases for mismatched inputs, protected or unrelated effects, other screens and additional actions. The scanner edit and retest took 28 s after inspection. Targeted TypeScript checks passed for the comparison and scanner. No World Tamer scan, unlock, Windows package or release was performed.

## Feature priorities

The immediate goal is to determine how existing Ren’Py saves or persistent profiles affect gallery availability, starting with World Tamer. Test known profiles on verified copies, preserve story slots and keep a recoverable backup. No gallery unlock or safe direct flag edit is established. Refine existing cheat and gallery detection across more games. Later extend the toolkit with separate engine support for Unity Mono/IL2CPP and potentially RPG Maker.

## Verified checkpoint

| Branch in swerv313/hydra | Evidence |
| --- | --- |
| `feature/itch-butler-connection` at `b587e277b` | Static gallery menu tracing. Windows test 307 and protocol validation 311 passed. Live `butler-test-channel/test.yml` read back as `4.4.2-test.307`. Separate PR lint failed. |
| `codex/speed-up-butler-ci` at `2324ea196` | One commit ahead, two workflow files changed. No push, PR or dispatch run found at review. |
| `release/itch-beta` at `6f86e3963` | Separate beta identity, data, OAuth and `itch-beta-channel`. Owner reported beta 4 passed 10/10 including callback, restart persistence, owned games, updates and test isolation. Fresh-PC and friends testing deferred. |

The cloud workspace started on a main-based checkout. Local work on `local/butler-workflow` uses the optimization commit as its base. No remote merge, push, release or beta modification. The test package uses `Hydra Butler Test` data and `4.4.2-test.N` versions. The CI-only packaging script depends on literal anchors in index.ts and constants.ts.

## Workflow milestone

- Fixed a local watcher race where a second rebuild removed the Electron entry during restart. Local watch mode retains compiled files and batches rapid saves. Two consecutive Linux main-process rebuilds restarted Electron with the entry present and Hydra Launcher reopened. Release build settings are unchanged.

- The base optimization runs validation and packaging in parallel, cancels superseded work before publishing, caches Electron earlier and uses compressed Yarn archives. Postinstall retains the native Electron load check. Manual dispatch and feature code pushes remain enabled.
- Added isolated development watch mode, a Windows launcher and focused test command. Added mirror counts and a locked comparison with the published test version. Older or repeated runs skip upload. Missing or malformed state stops publication.
- Focused Ren’Py checks passed 39/39 twice with the development app open on Linux. End-to-end local command times were 13.8 s and 10.4 s. Use the focused watch command for edits and keep broader release checks intact. No benchmark builds requested.
- Linux with Node 22.21.0 and prepared dependencies passed 132 Butler checks. One Windows 7-Zip test skipped. Electron loaded the native addon. A disposable packaging rewrite preserved test identity and updater settings. Eight simulated publication cases covered ordering, repeats, missing or malformed manifests, stable release rejection and failed uploads. A one-package Yarn 1.22.22 fixture populated the mirror and installed offline with a fresh cache.
- Local timings on two Linux CPUs with dependencies installed and other checks running in parallel. Watcher start to Electron spawn took 76.9 s with a fresh profile and 75.0 s on repeat. These runs lacked a display and did not measure UI readiness. A focused OAuth test file took 1.50 s and 1.35 s. The broader Butler suite took 43.2 s and full type checking passed in 279.6 s. Keep the watcher running between edits.
- A separate interactive cloud Linux run opened the Hydra Launcher window with the watcher. The example API endpoints are empty, so connected requests produced invalid URL errors. No authenticated flows or game data were tested.
- Handoff timings for build 307 were 95 s expanded cache restore, 154 s install, 66 s ZIP validation, 36 s type checks, 50 s compile and 129 s NSIS. These individual steps are historical. No new Windows speedup measured.
- Next verify the launcher on Windows, compare first and repeat CI runs and confirm installed test updates. The guarded workflow cannot package on the optimization branch. Integration into the feature branch triggers public test publication. Coordinate that step with the owner. Keep beta separate.

## Functional baseline from the handoff

- Native itch catalogue and details include artwork, metadata, galleries, six feeds, filters, persisted tags, scrolling and paging beyond 1,000 items. Embedded WebContentsView supports navigation and persistent sessions. Login and optional Butler connection remain user-specific.
- Authorized background ZIP downloads support progress, cancellation, history, queueing, extraction, executable detection, import and manual fallback, Library integration, transfer and uninstall. Preserve preferred folder, platform and language. World Tamer large archives worked via 7-Zip. Duplicate translation uploads remain ambiguous.
- Updates recover release identity, verify receipts and stage replacements with the same library ID. Recognized Ren'Py saves and persistent data are preserved. AppData stays untouched. Synthetic update and backup tests passed previously. Real-game update compatibility and custom save layouts remain unverified.
- Toolkit route `/itch-connection?toolkit=1` uses `renpy-workspace.tsx` and `renpy-toolkit.tsx` under the itch-connection page. Services live in `src/main/services/itch-butler/`. IPC spans main events, preload and renderer declarations.
- Build 303 synthetic profiles passed 8/8. Build 304 owner checks passed 9/9 including launch, loading, restore and safety backup. Origin-labelled copies use checksummed manifests and staged replacement. Unknown origins cannot restore automatically. Interrupted restores retain safety copies and may leave added files. Playable fixture export worked, SDK runtime untested.
- Build 306 scanner recognized both World Tamer locations. Owner confirmed a screenshot only. Persistent-only capture and activation need runtime testing. Global preferences and progress may merge across locations. Matching protocol 5 persistent bytes and an observed boolean do not establish gallery access. Trailing data has unknown integrity semantics.
- Build 307 adds bounded cross-file static menu and action traces. RPA2/3 and RPC2 support is partial, compiled expressions lack complete control flow. Real-game tracing remains unverified. The owner observed a gallery input UI, no code verified. The existing renpy-source-scan.ts already flags literal gameplay cheat candidates alongside gallery references. The owner confirmed cheat discovery was part of the work already underway. Distinguish candidates from verified developer-provided gameplay features. Unity and RPG Maker support remain separate proposals.

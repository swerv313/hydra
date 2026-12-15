# Hydra Custom — itch.io Windows beta readiness

Status: release preparation, not a public-beta approval. The stable channel is untouched.
Baseline: test build 289. The project owner reported 16/16 manual fixture tests passing.
The fixture validates the update pipeline on synthetic files; it is not proof of real-game
save compatibility or successful launches.

## Scope and safety

- Windows x64 test package; separate app identity, user-data directory and update feed.
- itch.io public listing browsing and authorized downloads only; use each user's own account.
- One-click game updates are experimental and limited to verified, matching Windows
  Ren'Py archive releases. Other engines, ambiguous version identities, unsupported
  layouts, and changed save-directory identifiers are not supported.
- Real updates have an explicit confirmation. Back up important saves separately.
  Before deleting the old installation, Hydra copies and verifies migrated local data
  into its user-data folder under `itch-update-save-backups/<objectId>/update-*/`.
  The manifest records relative paths and SHA-256 digests. The backup is not a whole
  game and does not claim to cover arbitrary custom save paths, mods or external saves.
  External AppData saves are untouched. Backups are retained until the user removes them.
  Updates stop if backup verification fails or the migrated data exceeds 1 GiB or 10,000 files.
- If a cleanup is interrupted, do not delete the remaining folder without checking saves;
  further updates may be blocked. Never import an interrupted update as a new installation.
- Test fixture features are only enabled in the isolated packaged Windows test identity.
  They must remain inaccessible in a public beta/stable package.
- Full archive updates require temporary extra disk space. Successful cleanup should
  leave one installed game, plus small retained local-data backups.
- The test installer is unsigned. Do not present it as an official upstream Hydra release.
  Do not instruct testers to disable antivirus or system protections.

## Gate A — reproducible build (CI)

- [ ] Latest Windows test build and protocol validation green; typecheck and ZIP tests green.
- [ ] Installer published to the independent test feed only.
- [ ] Verify installer download and SHA-256 against a release checksum; confirm app version.
- [ ] Review third-party package notices, runtime integrity and release artifact contents.
  Preserve upstream MIT notice. Review applicable service/platform terms before distribution.

## Gate B — clean install (a fresh Windows account or disposable VM)

Use a separate Windows user/VM, not by deleting an existing user's data.
- [ ] Install from the fork's test release, launch and restart.
- [ ] Stable Hydra remains installed, with its own settings, Library and update feed.
- [ ] Test Hydra has a fresh Library, settings and history; no owner's credentials are included.
- [ ] Connect to itch.io using the tester's own account; check sign-out and restart.
- [ ] Browse/search/filter; load multiple pages; install a small permitted free game.
- [ ] Play the game, close it, restart Hydra; Library and artwork persist.
- [ ] Test simultaneous downloads, cancellation, extraction and uninstall on disposable games.
- [ ] Install the next test build using Check for updates, preserving the test Library.

## Gate C — existing test-build migration

Back up the test user-data folder while Hydra is closed; do not copy account secrets to anyone.
- [ ] Upgrade a pre-update-detection test build (e.g. 283) with installed games to the candidate.
- [ ] Existing games, launch paths, favourites, playtime, tags, preferences and history persist.
- [ ] Managed installation receipts remain valid after upgrade and folder transfer.
- [ ] Old games without reliable version evidence remain unknown, not falsely current.
- [ ] A known older version is recovered when there is sufficient local evidence.
- [ ] Incomplete jobs are not resumed after restart; update history directs users to retry Update game.
- [ ] Regular Hydra downloads, Library and unrelated sources still work.

## Gate D — real game update (disposable, legitimately obtained Ren'Py versions)

Use a developer-provided older and newer release with the same archive family/language.
Create actual in-game saves, verify they load, and independently back them up.
- [ ] Update detected from public listing; no platform/translation mismatch.
- [ ] Cancel the experimental-update warning; no download or file changes.
- [ ] Confirm update; download/extract without browser or installation prompts.
- [ ] Real game launches; in-game saves and persistent unlocks actually load.
- [ ] Existing Library ID, favourites, playtime, artwork remain unchanged.
- [ ] Verify backup manifest and local files; original archive/program folder not duplicated.
- [ ] Test repeated updates, cancel during download/extraction, insufficient space,
  corrupt archives and an unsupported save layout.
- [ ] Test abrupt close/restart on a disposable fixture; check retained folders and recovery messaging.
- [ ] Test on at least two independently packaged real games, including one with AppData saves.
  Record exact versions and results; fixture success alone does not satisfy this gate.

## Gate E — beta distribution

- [ ] Select a separate beta package identity, data path and release feed; do not use stable latest.
- [ ] Confirm fixture controls and fixture IPC operations disabled in that package.
- [ ] Provide fork-specific installation guide, known limitations, rollback/recovery guidance,
  privacy-safe bug reporting instructions and installer verification details.
- [ ] Invite a small group for a private trial; collect clean-install/migration evidence and
  issue reports for several days. No save-loss or destructive bugs may remain.
- [ ] Decide whether to publish a public beta only after these checks. Keep main/stable untouched.

Bug reports should include app version, Windows version, game listing (if safe to share),
steps, expected/actual behavior and redacted screenshots. Never share passwords, tokens,
cookies, private game saves, full user-data directories, or personal paths. If an update
has a problem, stop and preserve both the old/new files and backup until verified.

# Working on Hydra Butler

Read [project state](docs/project-state.md) first. Update it after each milestone with the branch, evidence, unresolved risks and next step. Keep these instructions durable. Check the current remote tips, Actions results, release manifest and local changes before relying on a snapshot. The default checkout can be far behind Butler development.

## Daily work

- Coordinate a single implementation owner per branch. Preserve uncommitted work, review diffs before committing and avoid concurrent edits from other sessions.
- Use the [local workflow](docs/butler-development.md) in a persistent checkout. Prefer the isolated watcher, targeted tests and relevant type checks. Reserve installer cycles for packaging, updater or Windows integration checks. Keep development inside Hydra. Separate engine SDKs and playable fixtures are optional developer tools.
- Measure first and repeat runs to the same endpoint. Label platform, cache state and concurrent load. Separate implementation, automated validation, publication and owner verification. Report short, specific manual checks only where local automation cannot answer the question.
- Follow Hydra's native pages, top filters and `hydra-custom-button` style. Reuse existing navigation. Keep renderer declarations, preload and main IPC aligned.

## Distribution boundaries

- Preserve the installed test app's automatic updates and Settings → General → Check for updates. Discuss changing push publication with the owner first. Keep manual dispatch available. Never run the CI package rewriter in a working checkout.
- Keep stable, test, beta and local development identities, data and feeds separate. Respect existing OAuth registration constraints. Never promote to beta or publish production without explicit authorization.
- Preserve frozen dependencies, native build and Electron load test, type checks, Windows ZIP and catalogue tests, official Butler checksum and dependency verification. Publish only after validation and packaging succeed. Under the test publish lock, reject stale versions and upload the installer and blockmap before the manifest.

## Accounts and game data

- Keep per-user authentication, ownership and purchase checks, sandboxing, context isolation and disabled browser Node integration. Never commit credentials, account details or save contents.
- Preserve verified managed receipts, bounded paths, staged updates, library identity and recognized saves. Do not assume custom save layouts are supported. Require confirmation, a closed game, verified origin and a full safety backup for automatic restoration. Retain unlisted files and other save locations.
- Keep scans local, bounded and read-only. Never execute untrusted Python or pickle payloads, upload game sources, infer access from a flag, edit signed bytes or bypass protected codes, payment, entitlements, authentication or integrity checks. Prefer documented gameplay features and developer-authorized synthetic examples. Label partial or ambiguous evidence and avoid game-specific guesses.

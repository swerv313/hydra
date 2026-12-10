# Hydra Beta — Windows testing guide

Hydra Beta is an experimental build of the swerv313 fork, not an official upstream Hydra release.
It is intended initially for invited testers. The GitHub repository and prerelease are public,
so this is not an access-controlled private release.

## Install and update

- Download the Windows installer for `4.4.2-beta.N` from
  https://github.com/swerv313/hydra/releases/tag/itch-beta-channel.
- Compare its SHA-256 with `SHA256SUMS.txt` attached to that release. The build is unsigned;
  the checksum verifies the downloaded file against the published file, not publisher identity.
  Do not disable system protections.
- Hydra Beta has a distinct application ID, executable, desktop shortcut, user-data and
  browser-session directory (`%APPDATA%\Hydra Beta`), and update metadata (`beta.yml`).
  No test or stable Library/account data is imported automatically. Choose separate game
  installation folders when testing; actual game folders and Downloads are not sandboxed.
- Use **Check for updates** in Beta for subsequent beta builds. Development builds stay
  on the existing test feed; stable remains on its existing feed.
- Sign in to itch.io with your own account in your default browser. The dedicated Hydra Beta
  OAuth application uses the registered `hydracustombeta://itch-oauth-callback` URI.
  Approve Hydra Beta and select Open Hydra Beta at the browser prompt, then refresh accounts.
  This flow needs real Windows verification. Other integrations and OS deep links may require
  further compatibility work before broader release.

## Safety and feedback

- Use a small authorised free game first. Independently back up important saves before
  testing real-game updates; compatibility is limited to matching standard Ren'Py layouts.
- The test fixture is disabled in beta. For synthetic update tests use the development build.
- **Report a bug** opens a GitHub issue draft with version and empty reproduction fields.
  Review it before submitting; no diagnostic logs, credentials or saves are attached by the
  report option. GitHub issues may be public. **Beta help** offers a copyable template for
  sending reports privately, including if the issue tracker is not enabled.
- Never upload tokens, cookies, private saves, full logs, personal paths or private game details.
- Stop testing if save loss or unexpected deletion occurs. Preserve all remaining folders
  and save backups. See [release readiness](itch-beta-readiness.md).

## Promotion

The beta branch is `release/itch-beta`. Only builds on that branch can publish to
`itch-beta-channel`. The beta branch starts from the owner-tested build 290; changes to
the development branch do not automatically reach beta. Promote reviewed changes with
an explicit update to the beta branch. No stable release or existing test feed is modified.

The first beta is a candidate for clean-install testing, not a declaration of public release
readiness. Test independent installation, restart, welcome persistence, bug report privacy,
account login, catalogue, download/install/launch and update isolation on a clean Windows
account. An upgrade from one beta to the next requires two successfully published beta versions.

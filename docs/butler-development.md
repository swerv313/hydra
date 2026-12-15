# Fast Butler development

Keep one checkout with its dependencies and build outputs between sessions. Use a branch containing this workflow. The default branch may lack Butler code.

## First setup

Use Node 22.21.0, Corepack with the pinned Yarn Classic 1.22.22 and the repository's Rust/native build prerequisites. On Windows use MSVC build tools with the Windows SDK. Reuse a prepared environment. From the repository root in PowerShell, initialize only missing configuration and dependencies.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
corepack yarn install --frozen-lockfile
```

Postinstall builds and loads the native addon in Electron, installs app dependencies and prepares Ludusavi and Legendary. Do not skip scripts. Repeat installation after dependency changes. With the app stopped, use `corepack yarn build:native` for native changes. Empty example endpoints limit connected features. Keep credentials out of environment files and source control.

## Edit and verify

Double-click **Butler-Dev.cmd** or run `npm run dev:butler`. Leave the terminal open. Renderer edits hot reload where supported, main edits restart Electron and preload edits reload the renderer. Stop with Ctrl+C. Restart for environment or build configuration changes.

The watcher uses `%LOCALAPPDATA%\Hydra Butler Dev` on Windows and a dedicated folder under the home directory elsewhere. It overrides the API-testing profile, leaves the installed protocol handler alone and runs unpackaged. Use disposable game folders and synthetic data. Profile isolation does not isolate external files or game saves. Use the packaged channel to verify OAuth callbacks or automatic updates.

| Change | Local check |
| --- | --- |
| One service, for example OAuth | `node --experimental-strip-types --test src/main/services/itch-butler/oauth.test.ts` |
| Ren’Py scanner, profiles and saves | `npm run watch:renpy` during edits or `npm run test:renpy` once |
| Butler services and catalogue | `npm run test:butler` |
| Main or preload | `npm run typecheck:node` |
| Renderer | `npm run typecheck:web` |
| Shared types or before integration | `npm run typecheck` and applicable regression tests |

## Full Windows test build

A code push to `feature/itch-butler-connection` still publishes after successful checks. For an explicit build choose **Actions → Hydra Butler Windows test build → Run workflow** and select that feature branch. Dispatching on an optimization branch skips the guarded jobs. Publication is public. Use the [test app updater](itch-windows-test.md) after publication. Beta stays independent.

Compare first and repeat Windows runs using workflow start to manifest upload, the slower of parallel validation and build, archive counts before and after install, cache hits and packaging times. Never add overlapping job durations. If the existing manifest is missing or malformed, inspect the last good release and restore a verified matching manifest under controlled recovery before retrying. Never guess a lower version.

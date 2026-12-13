# Toolkit engine adapters

The toolkit at `/itch-connection?toolkit=1` checks the selected Library game before showing engine-specific controls. Detection reads installation evidence only. The scan button requests a fresh detection followed by one read-only scan. A previous result never grants access to a folder or a profile operation.

## Boundaries

- `src/shared/toolkit.ts` defines the request, detection, capability, diagnostic and failure types. `EngineReports` maps supported engine IDs to their own report types. The engine tag narrows the scan payload. The full Ren’Py result lives in `src/shared/renpy-report.ts`.
- Main handles `itch:toolkit-inspect` after the existing sender check. Only a Library ID and a detect or scan operation cross from the renderer. `engines/installed.ts` owns Library lookup, transfer exclusion and managed receipt verification before and after the operation. It passes only the verified folder and executable to the registry. The older `itch:renpy-scan` contract still returns a message and, on success, the original report.
- `engines/registry.ts` rejects missing, linked or out-of-root paths. It collects matches before dispatch. A detector returns no match, a blocking failure or a match with evidence. Multiple matches block scanning regardless of order. A detected engine without a scanner reports unsupported. An empty match set reports unknown. The scan closure stays in main.
- `engines/renpy.ts` reuses the existing layout and scanner. Detection walks directory entries incrementally with the existing depth and entry limits. Existing runtime and loose-script evidence, archive limits, warning classifications and protected-source exclusions remain in effect. A report can be partial, capped or contain exclusions. A result never proves that a candidate works in-game.
- The Windows Unity marker requires a sibling player DLL and the matching executable's data directory with a global metadata file. It cannot scan, load or run Unity. Other layouts may remain unknown. RPG Maker has no detector.
- `toolkit-workspace.tsx` owns game selection, request status and native controls. `engine-views.tsx` registers engine-specific report and profile components. Profile capability describes what an engine can support. Existing Ren’Py IPC still enforces its own path, origin, game-idle, checksum, confirmation, safety backup and restore checks. No generic writer or restore endpoint exists.

## Adding a supported engine

1. Add a serializable report type and a key in `EngineReports`. Remove the detection-only ID if promoting one. Keep parsing, constants and size limits in that engine's module.
2. Implement `EngineAdapter<"your-id">` under `src/main/services/itch-butler/engines/`. Bound all traversal and reads. Reject links and indeterminate evidence. Do not execute content. Provide evidence and a deferred scan returning the matching engine, capabilities, message, diagnostics and typed report.
3. Register the detector once in `engines/index.ts`. Replace its marker if applicable. Add its view to `engine-views.tsx`. Keep the shared chooser, coordinator and IPC request unchanged.
4. Only advertise save profiles after a separate, reviewed implementation can enforce the backup and restore safeguards. Keep save format handling engine-specific.
5. Test a positive fixture, missing and conflicting evidence, limits, read-only behavior and parity with the direct scanner. Use `npm run test:renpy` for the existing adapter and registry fixtures, then the broader checks in [Butler development](butler-development.md). No game installation or engine SDK is needed for synthetic tests.

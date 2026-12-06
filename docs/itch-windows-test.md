# Windows test package

The workflow builds an isolated Hydra Butler Test installer, not a public release. It uses a separate app ID, executable and data directory and disables normal updater operations. It shares the registered hydracustom OAuth callback scheme with the regular app: close the regular app before testing, and reopen the regular app after exiting the test to restore its protocol registration. Do not run both together. Test with an ordinary trusted owned game and an empty dedicated install folder. No live account or game tests run in CI.

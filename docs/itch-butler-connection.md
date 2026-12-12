# Experimental itch.io connection

This branch adds a manual connection diagnostic, not a download source. It uses the official Butler daemon protocol documented at https://itch.io/docs/butler/launcher-integration.html.

- No automatic binary download: select a trusted official Butler executable using the native file picker.
- A dedicated database is created under Hydra's user-data directory, not the official itch app database.
- Only loopback connections are accepted. The per-daemon secret never leaves the main process.
- The diagnostic stops the daemon when the handshake completes or times out.
- No account credentials, catalogue discovery, downloads or game execution are implemented.

Manual validation: build the branch, open the itch.io connection page, select a current official Butler binary, and verify the connection succeeds. Cancel and invalid binary paths should show a helpful message. A real Butler handshake and Windows packaging remain to be tested.

Future general-purpose owned-library work requires an itch.io OAuth application with PKCE, profile handling, and separately reviewed install/launch lifecycle and permissions. Keep the existing downloader, updater and source repository independent.

# Owned library prototype

The itch.io connection page now retrieves a read-only page of the selected account's owned games through Butler. It validates a saved profile in the same daemon session before requesting Fetch.GameRecords with source owned. It returns only IDs, titles and installed status; no credentials, keys, artwork, marketplace scraping or download URLs. Library results stay in renderer memory and are not published to GitHub. Each page is limited to 50 records. See https://docs.itch.zone/butlerd/master/ and https://itch.io/docs/butler/launcher-integration.html.

The dedicated validation workflow runs offline unit tests with fictional data and does not publish releases. It does not replace a full Windows build/typecheck or live OAuth/Butler test. A user must select an official Butler executable and sign in with their own account. Installation, launch and update operations are not implemented. The experimental branch is intentionally not merged into the release branch.

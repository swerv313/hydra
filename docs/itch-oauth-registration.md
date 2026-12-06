# Register Hydra Custom

Register a public OAuth application at https://itch.io/user/settings/oauth-apps with the redirect URI `hydracustom://itch-oauth-callback`. Set only the public application client ID in CLIENT_ID in src/main/services/itch-butler/oauth.ts. Never commit a personal key, password, cookies, client secret or tokens. Each player authorizes their own account using PKCE and a unique random state. Butler saves credentials in its own local database; Hydra returns only profile IDs and display names to its renderer. The executable must currently be selected again after restart. No library retrieval or installs yet. This experimental branch needs typechecking, Windows packaging and live authorization testing before merging. See https://itch.io/docs/butler/launcher-integration.html.

The maintainer has registered the public OAuth application and configured its client ID in the experimental branch. No account credentials were added. Live sign-in still requires validation.

# OAuth scope correction

Live test 1 authenticated to the local Butler daemon, but the authorization endpoint returned invalid scope for scope=itch. Use the public third-party OAuth scopes profile:me profile:owned game:view:uploads, as documented at https://itch.io/docs/api/oauth. The existing client ID, PKCE and registered redirect remain unchanged. The user must approve the request and complete live login. No token or password is included in source. The scoped CSS also gives all itch connection buttons readable white text and disabled/focus styles.

# M0 sign-in smoke test

Run `npm run auth-spike` in a private terminal on Windows or macOS with Node 24.22 or later in 24.x.
Sign in to the dev client in your system browser. Return to the terminal after the callback.
Press Ctrl+C to cancel. A three-minute timeout also closes the listener.

The spike requests `openid email offline_access` for `workdonex-dev` at
`https://login.codeunity.de/realms/codeunity`. It uses a random localhost port on 127.0.0.1,
checks the returned state and exchanges the code with PKCE S256. Both the initial exchange
and immediate refresh use fresh ES256 DPoP proofs from one ephemeral key.
See [native app redirects](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3),
[PKCE](https://www.rfc-editor.org/rfc/rfc7636.html#section-4) and
[DPoP](https://www.rfc-editor.org/rfc/rfc9449.html#section-5).

Expect two claim summaries, each with only `time-api-dev` as audience, `azp` equal to
`workdonex-dev`, your email, true verification status and the same `cnf.jkt` matching the key.
The check also rejects `permissions` or `client_id`. Keep the output private because it contains
your email. Token contents are decoded for inspection only. No JWT signature validation, account
session, API call to time, credential storage or revocation is implemented here. An offline grant
may remain in Keycloak. Remove it in account management if desired.

This is a disposable Node CLI. Replace it for M4 with the Rust adapter and OS storage.
Automated tests use a synthetic loopback callback and a fake token endpoint.

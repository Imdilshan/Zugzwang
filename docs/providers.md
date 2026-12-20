# Provider integrations

## Lichess

Open **Account → Link Lichess account**. After consent, import a game from Account or My games using its eight-character ID or URL. Both players must have linked their own identities and joined the matching ladder. A link is one-to-one. There is no self-service reassignment or automatic background sync.

The default browser origin is `http://localhost:4173`. Set `WEB_ORIGIN` to the canonical browser origin without a trailing slash when serving elsewhere. Only HTTPS and loopback development HTTP are accepted. Serve the React application at `/lichess/callback`, including on direct navigation, and forward `/api/*` to Nest with the prefix stripped. The OAuth redirect goes to the browser. Keep callback query strings out of proxy logs.

All routes below use an active Zugzwang bearer session. Paths are relative to Nest.

| Route | Contract |
| --- | --- |
| GET /lichess | Returns the caller's linked ID or null. |
| POST /lichess/start | Returns an authorization URL. Open it in the same browser. |
| POST /lichess/complete | Submit the returned code and state once, using the original session. |
| POST /lichess/import | Submit a gameId. A successful retry returns the existing report. |

The [Lichess OpenAPI specification](https://github.com/lichess-org/api/blob/master/doc/specs/lichess-api.yaml) defines the [authorization request](https://github.com/lichess-org/api/blob/master/doc/specs/tags/oauth/oauth.yaml), [token exchange](https://github.com/lichess-org/api/blob/master/doc/specs/tags/oauth/api-token.yaml), [account identity](https://github.com/lichess-org/api/blob/master/doc/specs/tags/account/api-account.yaml) and [game export](https://github.com/lichess-org/api/blob/master/doc/specs/tags/games/game-export-gameId.yaml). The backend generates a public client ID per callback URL, requests no additional scopes and uses S256 PKCE. A random verifier lives in Redis under a session and state key for ten minutes. Completion consumes it atomically. The provider access token is used only for the account lookup and is never persisted. Exports are public. A shared Redis lease serializes requests and a 429 starts a one-minute cooldown.

### Import semantics

- Use the provider's standard variant, rated flag, two user IDs, result and real-time clock. Accept mate, resignation, stalemate, timeout, draw, out-of-time and insufficient-material-claim endings. Unsupported or incomplete records fail closed. Use the exported lastMoveAt timestamp as the game time. It may differ from when a player resigned or flagged.
- The importer must be a participant. Convert the winner to that player's perspective and derive the category locally. Lock the canonical pair, reserve a unique source ID, apply the daily pair limit and write both histories, ratings, report and outbox in one transaction. A verified game needs no further opponent confirmation.
- Reconcile manual evidence by Lichess link or identical finish time. A timestamp entered at minute precision also matches that minute for an import. Check colors, outcome and clock. A matching pending report becomes confirmed. A confirmed match only gains the provider reference. Conflicting, ambiguous, disputed, void and expired matches return 409. A deliberately altered manual timestamp with no evidence link can still defeat matching.

The [provider test](../apps/api/test/providers.integration.spec.mjs) starts a second Nest process with a test-only HTTP fixture. It uses live PostgreSQL and Redis and checks PKCE, ownership, retries, overlap and Glicko-2 agreement. The regular server does not load the fixture.

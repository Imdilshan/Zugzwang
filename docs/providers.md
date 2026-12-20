# Provider integrations

## Lichess

Open **Account → Link Lichess account**. Linking queues the last 30 days of rated standard games. Existing links get the same window from migration time. A link is one-to-one. There is no self-service reassignment. **Sync now** requests a complete incremental scan. My games shows results and game links.

The default browser origin is `http://localhost:4173`. Set `WEB_ORIGIN` to the canonical browser origin without a trailing slash when serving elsewhere. Only HTTPS and loopback development HTTP are accepted. Serve the React application at `/lichess/callback`, including on direct navigation, and forward `/api/*` to Nest with the prefix stripped. The OAuth redirect goes to the browser. Keep callback query strings out of proxy logs.

All routes below use an active Zugzwang bearer session. Paths are relative to Nest.

| Route | Contract |
| --- | --- |
| GET /lichess | Returns lichessId, syncedAt (last successful scan cutoff), syncSkipped and pending for the current account. |
| POST /lichess/start | Returns an authorization URL. Open it in the same browser. |
| POST /lichess/complete | Submit the returned code and state once, using the original session. |
| POST /lichess/sync | Queue a scan for the caller. Requires a linked account. Repeated manual requests within 30 seconds return 429. |

The [Lichess OpenAPI specification](https://github.com/lichess-org/api/blob/master/doc/specs/lichess-api.yaml) defines the [authorization request](https://github.com/lichess-org/api/blob/master/doc/specs/tags/oauth/oauth.yaml), [token exchange](https://github.com/lichess-org/api/blob/master/doc/specs/tags/oauth/api-token.yaml), [account identity](https://github.com/lichess-org/api/blob/master/doc/specs/tags/account/api-account.yaml) and [game export](https://github.com/lichess-org/api/blob/master/doc/specs/tags/games/game-export-gameId.yaml). The backend generates a public client ID per callback URL, requests no additional scopes and uses S256 PKCE. A random verifier lives in Redis under a session and state key for ten minutes. Completion consumes it atomically. The provider access token is used only for the account lookup and is never persisted. Exports are public. A shared Redis lease serializes requests and a 429 starts a one-minute cooldown.

### Automatic sync

BullMQ schedules linked, active users every five minutes. All replicas use one job ID per account. Failed scans retry after 61 and 122 seconds and retain their previous cursor. The scheduler can recover missed work. The [Lichess user export](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/games/api-games-user-username.yaml) returns NDJSON. Request rated games in ascending creation order in pages of 100 with an overlapping boundary. Include ongoing games to retain the earliest unfinished start time. Sort completed games by last move, then game ID. Keep one minute of overlap after successful scans. Imports are appended in that order to existing history without rewriting earlier ratings.

Sync processes wins, draws and losses together. Manual sync accepts no game selection. There is no longer a single-game import endpoint. A PostgreSQL advisory lock and unique provider ID prevent duplicate ratings. The skipped count covers limits and conflicts during the latest scan, including the overlap.

### Import semantics

- Use the provider's standard variant, rated flag, two user IDs, result and real-time clock. Accept mate, resignation, stalemate, timeout, draw, out-of-time and insufficient-material-claim endings. Unsupported or incomplete records fail closed. Use the exported lastMoveAt timestamp as the game time. It may differ from when a player resigned or flagged.
- Only accept games that include the linked identity. Convert the result to the importer’s perspective, derive the category locally and join both local participants to that ladder. A verified game needs no opponent confirmation. Sync uses the same transactional Glicko-2 calculation as manual games.
- For an unlinked opponent, store the public Lichess ID and game-time rating with estimated RD 500 when provisional and 110 otherwise. The [Lichess player schema](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/schemas/GamePlayerUser.yaml) supplies no historical RD. These estimates are Zugzwang rules. Only the registered participant receives a rating, ladder entry and history row.
- When both identities are linked, use both local ratings. If a later link finds a previously imported game in its own window, add the missing side using the original reporter’s stored pregame strength. Leave the original history unchanged. The first five results per pair per UTC game day count across categories. Prior external games still count after linking.
- Reconcile manual evidence by Lichess link or identical finish time. A timestamp entered at minute precision also matches that minute for an import. Check colors, outcome and clock. A matching pending report becomes confirmed. A confirmed match only gains the provider reference. Conflicting, ambiguous, disputed, void and expired matches return 409. A deliberately altered manual timestamp with no evidence link can still defeat matching.

The [provider test](../apps/api/test/providers.integration.spec.mjs) starts a second Nest process with a test-only HTTP fixture. It uses live PostgreSQL and Redis and checks PKCE, ownership, retries, overlap and Glicko-2 agreement. The regular server does not load the fixture.

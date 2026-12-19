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

## External judge

This is an inbound verdict protocol. An external judge or its adapter must know the contest ID and the attempt sequence returned by the submission API. The judge runs separately. Zugzwang does not execute submitted code.

1. Generate an Ed25519 key pair in the external judge. Keep the private key there. Use one key pair per contest. In **Organizer panel → External judge**, the contest owner enters the public JWK's x value, the 32 raw public key bytes encoded as unpadded base64url. The API is PUT `/contests/{id}/judge-key` with a publicKey field. Use null to disable. A replacement immediately invalidates the previous key.
2. Send POST `/contests/judge/webhook` directly to the API or `/api/contests/judge/webhook` through the web proxy with Content-Type application/json. Sign the exact UTF-8 JSON bytes with Ed25519 and send the 64 signature bytes as unpadded base64url in `X-Judge-Signature`. Use plain uncompressed JSON. The provider does not receive a user JWT. See [Node signature verification](https://nodejs.org/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback).
3. Include exactly the following fields. Use a current UTC timestamp and a globally unique UUID for each logical delivery.

```json
{
  "contestId": "11111111-1111-4111-8111-111111111111",
  "attemptSequence": 7,
  "expectedRevision": 0,
  "decision": "AC",
  "deliveryId": "22222222-2222-4222-8222-222222222222",
  "signedAt": "2026-12-19T12:00:00.000Z"
}
```

The signed time must be within five minutes of API time. The attempt sequence is the original submission's contest event number. Revision zero means no prior judgment. Valid decisions are PENDING, AC, WA, TLE, MLE, RTE and CE.

A 200 returns deliveryId, revision and the verdict event sequence. After a timeout, retry the same logical payload with the same ID. Refresh signedAt and sign again if needed. A duplicate returns its original acknowledgment even after subsequent rejudging, provided the key remains authorized. A changed judgment requires a new delivery ID and the latest revision. A stale revision, conflicting reuse or new verdict after finalization returns 409. Invalid signatures, stale timestamps and disabled keys return 401. The webhook uses the owner's authority, records source webhook, and rechecks the key under the contest lock. Scoring, public freeze and replay are identical to manual judging.

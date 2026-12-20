# Product requirements

## Problem and scope

Zugzwang ranks standard chess games played elsewhere. It supports manual verification and Lichess imports. Hosting games, variants and correspondence are outside scope.

## Accounts and access

| User | Acceptance criteria |
| --- | --- |
| Player | Registers, joins ladders, reports games, confirms or disputes results, links Lichess and views rating history. |
| Admin | Can manage users, moderate, and resolve chess disputes. Privileged decisions are auditable. |
| Spectator | Views public ladders and profiles and subscribes to read-only live updates. |

Global roles are `PLAYER` and `ADMIN`. Registration grants only `PLAYER`. Store Argon2id password hashes and hashed, rotating refresh tokens. Users can list their active sessions and revoke them individually or together. Replaying a used refresh token revokes that session. Validate requests and limit auth traffic by IP and, where applicable, account.

## Chess ladders

- Start each category at rating 1500, RD 500, and volatility 0.09. Use Glicko-2 with tau 0.75 and clamp RD to 45–500. Rate one verified game at a time with fractional inactivity at 0.21436 rating periods per day. See the pinned calculator and Lila behavior in [Architecture](Architecture.md#lichess-rating-reference).
- Mark a rating provisional when effective RD ≥ 110, including exactly 110. Display provisional players in Zugzwang ladders with a `?` and record each committed rating update for the category and graph. [Lichess rating model](https://raw.githubusercontent.com/lichess-org/scalachess/18.1.1/rating/src/main/scala/glicko/model.scala)
- Calculate estimated seconds as base seconds plus 40 times increment seconds.

| Category | Estimated seconds |
| --- | ---: |
| UltraBullet | Less than 30 |
| Bullet | 30 to less than 180 |
| Blitz | 180 to less than 480 |
| Rapid | 480 to less than 1500 |
| Classical | 1500 or more |

[Lichess time-control FAQ](https://lichess.org/faq#time-controls)

- Manual reports identify both players, colors, a win/draw/loss, game finish time, clock settings, and optional PGN or evidence link. Only the opponent can confirm or dispute a pending report. Void untouched reports 24 hours after receipt. Disputes enter an admin queue for approval of the reported result or voiding.
- Confirmation or admin approval updates both category ratings and both histories exactly once in one transaction. Reject self-play and duplicate game identities. The cap is five rated games per unordered pair per UTC game day across categories. The cap applies at rating time, including dispute approvals.
- Zugzwang links Lichess accounts via OAuth and imports eligible rated games through the Lichess API. Sync the last 30 days on link and every five minutes afterward, with a manual sync option. Include wins, draws and losses in chronological order. Deduplicate by Lichess game ID. Use local ratings for linked players and the Lichess game rating plus estimated RD 110 (established) or 500 (provisional) for external players. See [sync rules](providers.md). Zugzwang owns its ratings and history.

## Real-time

A verified game updates the public ladder. Reconnecting clients recover a current snapshot. Private evidence and session details stay out of room messages.

## Success metrics

Require exactly one history entry per rated local participant per game, including after concurrent retries. Target 500 spectators and 100 HTTP requests per second for ten minutes with 90% reads. Keep p95 below 250 ms for reads, 500 ms for writes and one second from commit to visible rating update. Target fewer than 1% failed requests. See the [load test](load-test.md).

## Private chess leagues

A player can create a league and becomes its owner and first member. Ownership applies to that league alone. A player can join multiple leagues. There is no public directory. Only members can read the roster, which shows handles, join dates and ownership.

The owner can create, replace or revoke one reusable seven-day invitation link. A signed-in recipient can preview the name and owner before explicitly joining. Joining twice creates one membership. Invalid, expired or revoked invitations cannot grant access. Members can leave. Owners remain members and can remove others, revoking the current invitation in the same operation.

Membership does not change global ratings or expose private reports.

## League competition

Every member starts at 1500 with RD 500 and volatility 0.09 in each of five independent league time controls. Use the global Glicko-2 rules and provisional threshold with league-specific inputs. A verified result counts once in every league shared by both players at its recorded finish time. Include join time and exclude departure time. Both manual confirmations and Lichess sync qualify. A single linked participant cannot create a league result against an external opponent.

Approval order determines rating order. Delayed results can update former members’ stored ratings. Only active members can see current standings. Leaving hides the player, rejoining preserves their rating and games during membership gaps do not count. Equal ratings share rank. Changes refresh live standings without exposing league information on public ladders.

## Seasons and championships

Only the league owner can schedule a season. A name and end time are required. Omit the start to begin immediately. Playing windows in the same league cannot overlap. Dates are fixed on creation. An adjacent season may begin during the previous season’s verification window.

Each league season starts every member at 1500, RD 500 and volatility 0.09 in each of the five time controls. Use the existing Glicko-2 rules and verification order. A result must qualify for the league and finish at or after season start and strictly before season end. It can be verified until, but excluding, the instant 24 hours after the end. Manual report expiry still applies. Later approvals can still affect lifetime league and global ratings, but cannot change the season.

Use the end-of-play roster for final standings. Only current members have access to the league page. Each time control awards a championship to the highest unrounded rating among players with at least ten verified games in that time control. Exact ties share the title. Other players keep their ranks but cannot win the title. If nobody qualifies, leave the title vacant.

Show the verification deadline, standings, previous champions and read-only archives on the league page. Retain the original handles, ratings, game counts and ranks after membership and account changes.

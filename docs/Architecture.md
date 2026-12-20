# Architecture

## System

```mermaid
flowchart LR
  Web[React] -->|HTTPS| API[NestJS replicas]
  Web <-->|Socket.IO| API
  API -->|Prisma| PG[(PostgreSQL)]
  PG -->|Committed outbox| Relay
  Relay -->|XADD| R[(Redis)]
  R -->|Streams and BullMQ| Workers
  Workers -->|Domain transactions| PG
  Workers -->|Lua projections| R
  R <-->|Rank reads and room adapter| API
  Providers[Lichess and judge] <--> API
```

Run a modular monolith with workers in the API service. NestJS and TypeScript compile to CommonJS for server modules. React functional components and Vite use ESM for the web. Prisma manages PostgreSQL transactions and migrations, with parameterized `$queryRaw` for complex ranks and history. Zod validates injected configuration and nestjs-zod validates DTOs. Argon2id protects passwords and @nestjs/jwt signs access tokens. Swagger exposes OpenAPI contracts.

One module owns a shared ioredis command client per process and duplicates connections for subscriptions and blocking consumers. BullMQ schedules work. Socket.IO's Redis adapter distributes room events across replicas. Use sticky routing if polling is enabled. [BullMQ connections](https://docs.bullmq.io/guide/connections) · [Socket.IO adapter](https://socket.io/docs/v4/redis-adapter/)

Pino provides redacted logs. Prometheus tracks latency, errors, projection lag and job failures. Health checks process liveness and readiness checks PostgreSQL and Redis. OpenTelemetry is optional. Compose runs postgres, redis, api and web. GitHub Actions checks changes and k6 measures load.

## Lichess rating reference

Checked 2026-12-18. Lila selects scalachess 18.1.1. Start at 1500, RD 500 and volatility 0.09 with tau 0.75. Clamp RD to 45–500. A rating is provisional when effective RD ≥ 110, matching Lichess. [Dependency](https://raw.githubusercontent.com/lichess-org/lila/master/project/Dependencies.scala) · [Model](https://raw.githubusercontent.com/lichess-org/scalachess/18.1.1/rating/src/main/scala/glicko/model.scala) · [Lila settings](https://raw.githubusercontent.com/lichess-org/lila/master/modules/rating/src/main/Glicko.scala)

Store post-game RD and rating time. For each player preview effective RD as 173.7178 × √((RD / 173.7178)² + t × volatility²), then clamp. Use t = elapsed milliseconds × 0.21436 / 86400000, zero before the first game. Preview on reads without persisting drift. Apply one game from both previews with zero additional period growth. Use standard color advantage 11.782457 in expected scores. [Calculator](https://raw.githubusercontent.com/lichess-org/scalachess/18.1.1/rating/src/main/scala/glicko/impl/RatingCalculator.scala) · [Game update](https://raw.githubusercontent.com/lichess-org/lila/master/modules/round/src/main/PerfsUpdater.scala)

Apply Lila's positive-delta factors from the reviewed raw source (1.010 for UltraBullet, Bullet and Blitz, 1.025 Rapid, 1.020 Classical), then limit change to ±700, floor rating at 400 and cap volatility at 0.1. Version these inputs with history because upstream factors change. Preserve full precision. [Regulator](https://raw.githubusercontent.com/lichess-org/lila/master/modules/rating/src/main/RatingRegulator.scala) · [Performance storage](https://github.com/lichess-org/lila/blob/master/modules/rating/src/main/Perf.scala)

The standard advantage is split equally between the two colors with opposing signs. The P2 numerical test checks the equal-player White win before regulation against [scalachess results](https://github.com/lichess-org/scalachess/blob/18.1.1/rating/src/main/scala/glicko/impl/results.scala) and [reference fixtures](https://github.com/lichess-org/scalachess/blob/18.1.1/test-kit/src/test/scala/rating/glicko/GlickoCalculatorWithColorAdvantageTest.scala).

## Commands

1. Manual ResultSource normalizes colors, clock and finish time. Require both players to join the category and reject self-play. Insert a pending report with unique canonical pair and finish instant, evidence, expiry and outbox event. Enforce the 24-hour deadline under lock. A recurring BullMQ worker expires overdue rows in batches every ten seconds. The Lichess adapter verifies linked identities and rated standard games, reserving provider IDs and reconciling manual matches before rating.
2. Lock report, pair-day counter and both category rows in consistent ID order. Check actor, state, database time and cap under lock. A dispute routes to admin. Confirmation or admin approval uses server approval time for rating order. Commit status, counter, both ratings, two history rows and one ladder event together. Roll back on calculation failure. Retries return the recorded outcome.
3. Lock contest, verify membership and problem, then timestamp the attempt with database time in [start, end). Append a sequenced pending attempt and outbox event. Deduplicate by actor and request ID.
4. Manual VerdictSource checks assignment and expected revision. Append each decision with actor and time. The webhook maps authenticated judge deliveries through this port with unique delivery IDs. Replay latest revisions in original submission order using the pure PRD scorer, including rejudges that remove an AC.
5. Serialize freeze with contest writes. Replay events strictly before the cutoff for public totals and markers. Keep unresolved counts and add later attempts on publicly unsolved cells regardless of hidden verdicts. Enforce cutoff on reads and broadcasts even if jobs lag. End closes attempts. Once judging completes after end, manual or scheduled reveal publishes a complete final snapshot and locks verdicts. Retry a due reveal after outstanding decisions.

## Prisma outline and ERD

Use UUID IDs, UTC instants, foreign keys and database uniqueness on parenthesized keys. Keep immutable contest settings and rosters at start alongside the sequenced log for replay.

```mermaid
erDiagram
  User ||--o{ Session : owns
  Session ||--|{ RefreshToken : rotates
  User ||--o{ Rating : joins
  User ||--o{ Report : participates
  Rating ||--o{ History : records
  Report ||--o{ History : produces
  User ||--o{ Contest : owns
  Contest ||--o{ Assignment : authorizes
  User ||--o{ Assignment : receives
  Contest ||--o{ Team : admits
  Team ||--|{ Member : includes
  User ||--o{ Member : enters
  Contest ||--o{ Problem : defines
  Team ||--o{ Attempt : submits
  Problem ||--o{ Attempt : receives
  Attempt ||--o{ Verdict : revises
```

| Models | Fields and constraints |
| --- | --- |
| User, Session, RefreshToken | (normalizedEmail), handle, passwordHash, role, status. Session has user, expiry and revocation. Token has session, (digest), expiry and consumption time. |
| Rating, History | (user, category), rating, RD, volatility, ratedAt, version. History stores (ratingId, reportId), before/after values, algorithm version and time. |
| Report, PairDay | (lowUser, highUser, finishedAt), white, reporter, outcome, base, increment, evidence, status, expiry, resolution actor/reason, optional unique provider ID. Counter keyed by (pair, UTC date). |
| Contest, Assignment | Owner, title, start, end, freeze, reveal, state, sequence, schedule version. (contest, user), permission. |
| Team, Member, Problem | (contest, teamName), (contest, user) with team, (contest, label) with statement. Enforce same-contest references. |
| Attempt, Verdict | Contest sequence and recordedAt on both. Attempt has team, problem, actor, request ID, link and note. Verdict has (attempt, revision), actor/source, decision and delivery ID. |
| Outbox | (aggregate, version), event ID, schema version, kind, payload, createdAt, publishedAt. Retain event data for reconstruction. |

## Delivery and recovery

Relay committed outbox entries in aggregate order to the internal append-only Stream `zz:events`. Mark published after XADD. Consumer groups reclaim stalled deliveries and acknowledge after processing. Deduplicate event IDs, reject stale versions and replay gaps from PostgreSQL. Rebuild lost streams from retained entries. Reconcile delayed jobs at startup and periodically.

- BullMQ schedules expiry at receipt + 24h, start, freeze, end, optional reveal and P8 round ticks. Key jobs by entity, action and schedule version. Under lock skip stale or completed work and catch up overdue transitions in order.
- Use `zz:{ladder:category}` and `zz:{contest:id:audience}` prefixes with rank ZSET, row HASH and version keys. Ladder scores use full ratings. Contest members use equal scores and fixed-width lexical tuples of inverted solves, penalty, last solve and stable team ID. Compute shared ranks from the first three fields. Lua checks version, removes previous tuples and updates rows and ranks atomically. Rebuild into a fresh generation and swap only after catching up. Fall back to PostgreSQL on missing or stale data. Use maintained sets or SCAN.
- Authenticate handshake and joins with access JWT or a short-lived public-only guest ticket. Server selects `ladder:category`, `contest:id:public` or staff-only `contest:id:live`. Recheck staff grants, disconnect expired or revoked sessions and allow subscription commands only. Emit audience-specific changes after projection. Give public updates independent versions so hidden verdicts produce no signal. Reconnects and gaps fetch authorized snapshots.

## Live API

Connect Socket.IO on the API origin using the WebSocket transport. Supply the access JWT in `auth.token` or obtain a ten-minute read-only token from `GET /realtime/ticket`. Reconnect with fresh credentials after expiry.

Send `subscribe` with an acknowledgement callback. A ladder subscription takes `type=ladder` and `category`. A contest subscription takes `type=contest`, `id` and optional `live=true` for authorized staff. The acknowledgement contains room, version and snapshot or an error. Ladder snapshots include the first 100 rows. Use the paginated HTTP endpoint for other ranges.

Listen for `changed` with room and version. Treat versions as opaque equality tokens. Request a fresh snapshot on a changed version or reconnect. Send `unsubscribe` with the room name when leaving. Contest fingerprints cover only the selected audience's visible snapshot. Hidden verdicts cannot change a frozen public fingerprint.

Owners and assigned organizers use `POST /contests/:id/freeze` and `POST /contests/:id/reveal`. Reveal requires an ended contest with all attempts judged and finalizes the results. Staff can reconstruct live standings through an inclusive event sequence using `GET /contests/:id/replay?sequence=N`. Omitting the sequence replays through the latest committed event.

## Planned tree

Braces group sibling files. Each API feature owns its module, controller, DTOs and service where applicable.

```text
README.md
docs/{prd,Architecture,rules,phases,design,memory}.md
package.json, package-lock.json, tsconfig.base.json, eslint.config.mjs
Dockerfile, docker-compose.yml, .dockerignore, .gitignore
.github/workflows/ci.yml
load/{http.js,observe.mjs,run.sh,compose.yml}
apps/api/
  package.json, tsconfig.json
  prisma/schema.prisma, prisma/migrations/
  src/
    main.ts, app.module.ts
    common/{config,prisma,redis,outbox,errors,logging,health,metrics}/
    auth/{sessions,tokens,guards,throttle}/
    users/, admin/{users,disputes}/
    chess/{results,ladders,history,sources}/
    chess/domain/{glicko,time-control}.ts
    contests/{teams,problems,attempts,verdicts,sources}/
    scoreboard/{projections,replay}/
    scoreboard/domain/icpc.ts
    realtime/{gateway,rooms,adapter}.ts
    jobs/{expiry,lifecycle,relay,rounds}.ts
    common/redis/{ladder,contest,swap}.lua
    integrations/{lichess,judge}/
    elimination/
  test/{auth,chess,contests,realtime,recovery,integrations}.integration.spec.ts
apps/web/
  package.json, tsconfig.json, index.html
  src/{main,App}.tsx
  src/shared/{api,socket,ui}/
  src/styles/{tokens,global}.css
  src/features/{auth,ladder,results,profile,contests,scoreboard,organizer,admin,elimination}/
```

Place unit specs beside pure modules and reusable component CSS beside its component. Add each folder in its owning phase.


## P6 operational behavior

- Liveness is independent of stores. Readiness shares one in-flight database and Redis probe across callers, returns 503 after 1,500 ms, and includes no infrastructure details.
- Metrics require an active admin session. Scrape each instance separately with a bearer token. Request counters use HTTP status only. Histograms report duration and outbox creation to completed projection in seconds. A replay of old events increases the projection histogram. The [load test](load-test.md) separately measures commit to subscriber visibility.
- Redis fixed windows last 60,000 ms from the first request. Authentication allows 60 requests per source IP and 10 per normalized email. Outside auth, authenticated writes allow 120 per account or 1,200 for an organizer judging at contest speed. Report submissions have a further 20 per account limit. Invalid submissions count. Socket subscription attempts allow 60 per connection per minute, including invalid requests. The existing 20-room cap applies independently. These are initial operational limits. The local web proxy shares its source IP across users.
- Public reads obtain a database version before consulting Redis. The public contest version includes database-time visibility and ordered problem labels. Concurrent public cache misses share a single in-flight read for the same version. Staff reads always perform their own permission checks. A repeatable-read fallback recomputes current standings using the latest eligible revision per attempt. Contest writes allow up to ten seconds for transaction acquisition and ten seconds in the transaction. Expected revisions still reject concurrent stale writes.
- Rating deletion, handle changes and account disable or re-enable trigger an outbox event in PostgreSQL using the same advisory lock as normal ladder writes. A stale Redis generation cannot satisfy a newer database version. Normal joins and rating changes keep producing application events.


## P7 integrations

[Provider contracts](providers.md) describe the user flows, signing, error handling, source references and retry semantics. User.lichessId is nullable and unique. Contest.judgeKey stores only an Ed25519 public key. Report.sourceId and Verdict.deliveryId retain the original unique constraints. Provider imports implement ResultSource and enter the same transactional ReportsService as manual games. ExternalJudge implements VerdictSource and uses the same contest lock and revision log as human judges. The active key is checked again inside the locked transaction.

## Elimination rounds

Elimination stores locked scoring settings, a round number, a database deadline, lifecycle state and an event version. Entrant has one row per series and user with an optional elimination round. RoundSheet is unique per series and round. The immutable result array is stored separately from its settlement timestamp.

- GET `/eliminations` lists public series with skip and take pagination. GET `/eliminations/{id}` returns the roster, current state, last settled standings and winner. GET `/eliminations/{id}/replay` scores only closed sheets against the original roster. It derives survivors without reading elimination flags.
- Organizer POST `/eliminations` takes title, startAt, roundMinutes and optional placementPoints, killPoints and cutPercent. Registration opens immediately. Authenticated POST `/eliminations/{id}/join` is idempotent and checks database time. Only the owner can POST `/eliminations/{id}/rounds/{round}/results` with a results array of userId, placement and kills. Reordering the same sheet is a safe retry.
- The contest clock uses BullMQ jobs keyed by series, round and deadline. Round zero opens play. Committed outbox events schedule deadlines, and startup plus ten-second reconciliation recovers missing jobs. A database row lock serializes transitions, registration and submissions. Stale round numbers and premature jobs do nothing. A missing sheet moves RUNNING to WAITING. Settlement closes the sheet, records cuts, starts the next round or marks FINISHED, and publishes an outbox event in the same transaction.
- Spectators subscribe with type elimination and the series id. The room name is `elimination:{id}`. Changes carry only the room and version. Snapshot, HTTP and replay never include early result rows. The standings are small enough to score from the latest closed PostgreSQL sheet without a second mutable leaderboard.

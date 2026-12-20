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
  Providers[Lichess] <--> API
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

3. The [sync worker](providers.md#automatic-sync) tracks a PostgreSQL cursor per linked account. It reads public exports outside database transactions. Each verified game locks its provider ID before reconciliation. Create missing ladder memberships in the same transaction as the rating change. External participants have no user row. Store their public identity, rating and estimated RD on Report. Write one history entry and ladder change per local player. Later linking only adds the missing history entry if the game is in scope.

## Prisma outline and ERD

```mermaid
erDiagram
  User ||--o{ Session : owns
  Session ||--|{ RefreshToken : rotates
  User ||--o{ Rating : joins
  User ||--o{ Report : participates
  Rating ||--o{ History : records
  Report ||--o{ History : produces
```

| Models | Fields and constraints |
| --- | --- |
| User, Session, RefreshToken | (normalizedEmail), handle, passwordHash, role, status. Session has user, expiry and revocation. Token has session, (digest), expiry and consumption time. |
| Rating, History | (user, category), rating, RD, volatility, ratedAt, version. History stores (userId, reportId), before/after values, algorithm version and time. |
| Report, PairDay | (lowUser, highUser, finishedAt), white, reporter, outcome, base, increment, evidence, status, expiry, resolution actor/reason, optional unique provider ID and optional external opponent snapshot. Counter keyed by (pair, UTC date). |
| Outbox | (aggregate, version), event ID, schema version, kind, payload, createdAt, publishedAt. Retain event data for reconstruction. |

## Delivery and recovery

Relay committed outbox entries in aggregate order to the internal append-only Stream `zz:events`. Mark published after XADD. Consumer groups reclaim stalled deliveries and acknowledge after processing. Deduplicate event IDs, reject stale versions and replay gaps from PostgreSQL. Rebuild lost streams from retained entries. Reconcile delayed jobs at startup and periodically.

Use the latest committed ladder event version to validate reads. Under `zz:{ladder:CATEGORY}`, stage a sorted set of negative ratings and a hash of rows. Lua validates both counts and swaps complete generations atomically. Read through PostgreSQL on a stale or missing generation. Equal ratings share rank and use user ID for stable ordering. A successful projection sends the room and version to subscribers.

## Live API

Connect Socket.IO on the API origin using the WebSocket transport. Supply the access JWT in `auth.token` or obtain a ten-minute read-only token from `GET /realtime/ticket`. Reconnect with fresh credentials after expiry.

Send `subscribe` with an acknowledgement callback. A ladder subscription takes `type=ladder` and `category`. The acknowledgement contains room, version and snapshot or an error. Ladder snapshots include the first 100 rows. Use the paginated HTTP endpoint for other ranges.

Listen for `changed` with room and version. Treat versions as opaque equality tokens. Request a fresh snapshot on a changed version or reconnect. Send `unsubscribe` with the room name when leaving.

## Repository map

- `apps/api/prisma` holds the schema and migration chain. The chess-only migration archives populated retired tables in a separate schema, preserves accounts and rating data and maps non-admin users to PLAYER.
- `apps/api/src` holds auth, users, common infrastructure, jobs and realtime. Chess owns the pure Glicko-2 calculator, ladders, reports, expiry, disputes and [Lichess import](providers.md). Both result sources use the same rating transaction.
- `apps/api/test` runs integration tests against isolated PostgreSQL and Redis.
- `apps/web/src` contains routing, the API client, styles and auth and chess features.
- `load` contains the isolated k6 workload and Socket.IO observer.

## Operations

- Liveness is independent of stores. Readiness shares one in-flight database and Redis probe across callers, returns 503 after 1,500 ms, and includes no infrastructure details.
- Metrics require an active admin session. Scrape each instance separately with a bearer token. Request counters use HTTP status only. Histograms report duration and outbox creation to completed projection in seconds. A replay of old events increases the projection histogram. The [load test](load-test.md) separately measures commit to subscriber visibility.
- Redis fixed windows last 60,000 ms from the first request. Authentication allows 60 requests per source IP and 10 per normalized email. Outside auth, authenticated writes allow 120 per account. Report submissions have a further 20 per account limit. Invalid submissions count. Socket subscription attempts allow 60 per connection per minute, including invalid requests. The existing 20-room cap applies independently. These are initial operational limits. The local web proxy shares its source IP across users.
- Rating deletion, handle changes and account disable or re-enable trigger an outbox event in PostgreSQL using the same advisory lock as normal ladder writes. A stale Redis generation cannot satisfy a newer database version. Normal joins and rating changes keep producing application events.

## Private leagues

All league routes require a current session. POST and GET /leagues create and list the caller’s leagues. GET /leagues/{id} filters by membership before returning a paginated roster. League.ownerId is independent of global roles. Creating the League and its first LeagueMember is one nested write. A composite primary key on leagueId and userId prevents duplicate membership.

POST /leagues/{id}/invite generates a random 256-bit token, replacing the prior SHA-256 digest and expiry. DELETE revokes it. The raw value is returned once. Share it in a URL fragment. The client posts it in the body to /leagues/preview or /leagues/join. The preview returns only the league name and owner handle. Joining checks expiry against PostgreSQL time and locks the same League row as replacement, revocation and membership changes.

DELETE /leagues/{id}/members/{userId} permits self-removal or removal by the league owner. The owner cannot leave. Owner-initiated removal also clears the invite so the removed player cannot reuse it. Membership changes have no rating side effects.

## League ratings and private standings

The same PostgreSQL transaction handles manual approval, verified imports and a later link that identifies the missing opponent. Once both local IDs are available, rateSharedLeagues looks up membership at Report.finishedAt. It unions current LeagueMember rows with closed LeagueTerm intervals. The membership delete trigger records the original join and departure together. Acquire eligible league rows in UUID order. Glicko-2 reads independent pregame values per league and category. Commit both new values, two immutable LeagueHistory rows, a league revision and a transactional outbox event. A unique key on league, report and user prevents repeat application. Global history is calculated separately.

GET /leagues/{id}/standings/{category} checks active membership before any cache read. The cache uses zz:{league:ID:CATEGORY} and the current league revision. A cold or outdated generation is rebuilt from a repeatable-read PostgreSQL snapshot using rank() and the existing atomic Lua swap. Current members without a game have virtual initial ratings. Store rows only after their first eligible game. Membership, handle and account visibility changes advance the revision and enqueue invalidations.

Subscribe with a session JWT, type league and a league UUID in id. The server assigns a per-user room. The relay targets current members through the Socket.IO Redis adapter. Notifications contain no rankings. Removal sends a refresh signal to the departing member. The client reloads standings and roster over authenticated HTTP on changes and reconnects, with polling as a fallback.

## Seasons

The authenticated owner schedules a season with POST /leagues/{id}/seasons. The service locks the league before checking for overlapping play intervals. A database constraint fixes the deadline at the end plus 24 hours. The client submits ISO timestamps and displays the schedule in local time. The playing interval is start-inclusive and end-exclusive.

Eligible manual and Lichess results reach rateSharedLeagues in the same transaction as lifetime ratings. For each shared league, the recorded finish time selects a season. The rating timestamp must precede its deadline. SeasonRating is keyed by season, user and category. Missing records represent 1500, RD 500 and volatility 0.09. Each rating transaction updates both players together and reuses the existing league history uniqueness checks and private change notification.

BullMQ runs the season clock every ten seconds. It locks one due league at a time with SKIP LOCKED, then rechecks finalization. Active and past membership intervals reconstruct the roster at season end. A PostgreSQL window query ranks everyone and identifies the maximum rating among eligible players, including ties. One transaction snapshots every time control into SeasonResult, sets finalizedAt and emits an outbox event. Retrying or restarting cannot finalize the same season twice.

GET /leagues/{id}/seasons lists open and upcoming seasons. Add archived=true for completed seasons with champion handles. GET /leagues/{id}/seasons/{seasonId}/standings/{category} reads live scores or the stored archive. Both lists and standings accept skip and take. Current membership is required even for old seasons. Archived ranks never depend on current handles or ratings.

# Zugzwang

Zugzwang runs private chess leagues and global ladders. Join a time-control ladder, report a game for opponent confirmation or sync your rated Lichess games. Follow live rankings and track your Glicko-2 history.

```mermaid
flowchart LR
  Browser["React · Socket.IO"] -->|HTTP and WebSocket| API["NestJS API"]
  API -->|domain writes and outbox together| DB[(PostgreSQL)]
  DB --> Delivery["Outbox relay"]
  Delivery --> Stream["Redis Streams"]
  Stream --> Project["Projection worker"]
  Project --> Ranks["Redis sorted sets"]
  API -->|versioned reads| Ranks
  API -->|authoritative reads| DB
  Project --> Rooms["Public ladder and private league rooms"]
  Rooms -->|change notifications| Browser
  Jobs["BullMQ expiry and season closure"] --> DB
```

## Run locally

Use Docker Compose with a random URL-safe PostgreSQL password and a 32-byte hex JWT key. For a fresh, disposable project, run these commands once in the same terminal. Keep the same values across restarts of an existing database.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose up --build --wait
```

Open [Zugzwang](http://localhost:4173) or [Swagger](http://localhost:3000/docs). The API applies migrations at startup. The Compose web service uses Vite preview with same-origin API and socket proxies for local use. New accounts are players.

## Private leagues

Open [Leagues](http://localhost:4173/#leagues), create a league and select **Create invite link**. Copy the link before leaving the page. You can replace it at any time. Anyone with the link can sign in and join for seven days. Removing a member revokes the active link. Open a league to follow live standings in each time control. Ratings start at 1500 independently of global ladders. Verified games count in each league both players belonged to at game finish.

## League seasons

Owners can open **Schedule a season** on the league page. Every player starts at 1500 per time control. Play ten verified games in a time control to qualify for its championship. Games must finish before the season ends. Verification stays open for another 24 hours. The highest qualifying rating wins, exact ties share the title, and past standings remain available under **Past champions and archives**.

## Verify

Use Node 22 and npm for the workspace checks. Run integration tests against an isolated Compose database and Redis instance. The tests create accounts, exercise concurrent writes and remove test data.

```sh
npm ci
npm run generate
npm run lint
npm run typecheck
npm test
npm run build
docker compose exec -T api npm run test:integration -w apps/api
```

## Providers

[Link Lichess](docs/providers.md) to automatically sync the last 30 days and new rated games every five minutes, even against unregistered opponents. Manual reports work without a linked account.

## Operations

- [Liveness](http://localhost:3000/health) checks the API process. [Readiness](http://localhost:3000/ready) checks PostgreSQL and Redis with a 1.5 second deadline. Unavailability returns HTTP 503.
- `GET /metrics` requires an admin bearer token. It exports Prometheus text for HTTP counts by status, duration, projection lag, failed job attempts and uptime. Durations are in seconds. Metrics are per API process.
- [Chess load test](docs/load-test.md) describes the isolated 10-minute run and what its measurements cover.

## Project guides

[Requirements](docs/prd.md) · [Architecture](docs/Architecture.md) · [Engineering rules](docs/rules.md) · [Phases](docs/phases.md) · [Design](docs/design.md) · [Memory](docs/memory.md)

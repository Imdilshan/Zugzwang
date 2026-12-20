# Zugzwang

Zugzwang runs rated chess ladders and ICPC-style contests. Players confirm results, organizers judge attempts, and spectators follow public standings. The public contest board hides verdicts during a freeze. Players can link Lichess and import rated games. Organizers can judge manually or connect an external judge. Organizers can also run scheduled elimination series with placement and kill scoring.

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
  Project --> Rooms["Public and staff rooms"]
  Rooms -->|change notifications| Browser
  Jobs["BullMQ clock and expiry"] --> DB
```

## Run locally

Use Docker Compose with a random URL-safe PostgreSQL password and a 32-byte hex JWT key. For a fresh, disposable project, run these commands once in the same terminal. Keep the same values across restarts of an existing database.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose up --build --wait
```

Open [Zugzwang](http://localhost:4173) or [Swagger](http://localhost:3000/docs). The API applies migrations at startup. The Compose web service uses Vite preview with same-origin API and socket proxies for local use. New accounts are players. Organizer and admin roles require a trusted database operator. Contest owners can assign judges.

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

[Link Lichess or configure a signed judge webhook](docs/providers.md). The default OAuth callback uses the local Compose web origin. Both manual workflows remain available.

## Elimination rounds

Open **Eliminations** to enter or follow a series. Organizers use **New series** to set the start, round length, points and cut percentage. Submit a complete result sheet each round. Scores stay private until the deadline. The public board shows who advanced, the winner and replay for all completed rounds. See [scoring and lifecycle](docs/prd.md#elimination-rounds).

## Operations

- [Liveness](http://localhost:3000/health) checks the API process. [Readiness](http://localhost:3000/ready) checks PostgreSQL and Redis with a 1.5 second deadline. Unavailability returns HTTP 503.
- `GET /metrics` requires an admin bearer token. It exports Prometheus text for HTTP counts by status, duration, projection lag, failed job attempts and uptime. Durations are in seconds. Metrics are per API process.
- [Load test and results](docs/load-test.md) describes the isolated 10-minute run and what its measurements cover.

## Project guides

[Requirements](docs/prd.md) · [Architecture](docs/Architecture.md) · [Engineering rules](docs/rules.md) · [Phases](docs/phases.md) · [Design](docs/design.md) · [Memory](docs/memory.md)

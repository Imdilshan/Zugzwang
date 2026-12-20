# Chess load test

## Reproduce

Use a fresh disposable Docker Compose project with port 3000 free. The observer requires an empty user table and PostgreSQL commit tracking. Run from the repository root with Bash and OpenSSL.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export JWT_SECRET="$(openssl rand -hex 32)"
export COMPOSE_PROJECT_NAME=zugzwang-chess-load
export COMPOSE_FILE=docker-compose.yml:load/compose.yml
docker pull grafana/k6:1.4.2
docker compose --env-file /dev/null up --build --wait api
bash load/run.sh
```

For a short check use `bash load/run.sh 20` instead. The duration accepts 10–600 seconds. After collecting both summaries, remove only this disposable project with `docker compose --env-file /dev/null -p zugzwang-chess-load down --volumes` in the same shell.

## Workload

Twenty synthetic players join Blitz. k6 issues 90 public reads per second, split evenly between the ladder and individual history, and starts five games per second. Each game requires an authenticated report and an opponent confirmation. Historical game times are spaced an hour apart to respect pair limits. The observer maintains 500 spectator sockets and refreshes their tickets during longer runs.

One subscriber fetches the ladder on change. For each history entry the observer measures time from PostgreSQL commit to the first observed matching or newer player version. It checks two history rows per game and continuous spectator count. Observer traffic is separate from k6.

## Local smoke run, 2026-12-20

Docker Compose with one API replica, PostgreSQL 18, Redis 7 and k6 1.4.2. In 20 seconds k6 made 2,003 requests with zero failures or dropped iterations. Read p95 was 6.98 ms and write p95 was 20.46 ms. All 500 spectators stayed connected. The observer verified 101 games and 202 rating entries with p95 visibility of 259 ms. The ten-minute target remains unverified for this workload.

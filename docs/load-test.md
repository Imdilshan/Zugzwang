# P6 load test

## Reproduce

Use an empty, disposable Compose project with the default service names and port 3000 free. The observer creates and promotes synthetic users, runs real contests and leaves their history in the test volumes. Use Docker Compose v2, Bash and OpenSSL. Run from the repository root.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export JWT_SECRET="$(openssl rand -hex 32)"
export COMPOSE_PROJECT_NAME=zugzwang-p6
export COMPOSE_FILE=docker-compose.yml:load/compose.yml
docker pull grafana/k6:1.4.2
docker compose --env-file /dev/null up --build --wait api
bash load/run.sh
```

After recording both summaries, remove only this disposable project with `docker compose --env-file /dev/null -p zugzwang-p6 down --volumes` in the same shell. Start fresh for each trial. Keep the machine awake. The observer needs about 20 seconds before traffic and stays active for 610 seconds to cover k6 startup and the full run.

## Workload

- [k6 HTTP](../load/http.js) schedules 90 reads and 10 authenticated writes each second for 600 seconds. Reads alternate between the Blitz ladder and public standings. Writes cycle through 20 attempts with alternating AC and WA revisions for 5,200 writes, then exercise 800 idempotent ladder joins across the reveal. Latency uses k6 HTTP request duration, excluding connection setup. Dropped iterations fail the run.
- [Socket.IO observer](../load/observe.mjs) runs in the API container. It subscribes 250 spectators to each public room, renews tickets with overlapping connections and tracks the minimum number subscribed. One contest observer reads the public board after notifications. Other sockets consume notifications without simulated UI rendering. Setup, checkpoint and observer requests are additional to the k6 schedule.
- A nine-minute contest freezes for its final four minutes and reveals ten seconds after the end. One team submits 20 problems. A single organizer rejudges them. Three accounts join Blitz. Five games each receive two concurrent confirmation requests. The observer requires exactly two history entries per game.
- PostgreSQL commit timestamp tracking is enabled only by the [benchmark override](../load/compose.yml). For each public pre-freeze revision of problem A, the observer matches its commit timestamp to the first notified HTTP snapshot with the new solve state before the next change or freeze. A missing sample fails the run. The nearest-rank p95 includes notification, HTTP and JSON parsing. Browser rendering and external network transit are outside this measurement.
- Each k6 reader compares frozen rows to its first frozen snapshot. The observer compares frozen HTTP and reconnected socket rows with the same baseline and checks replay at the last visible verdict and at finalization. This fixture adds no attempts after freezing, so pending counts stay constant. Integration tests separately cover new hidden attempts.
- The workload exercises sustained revision history, socket fan-out and visibility boundaries on small boards. It does not establish capacity for large rosters, many simultaneous contests or 500 browsers fetching every change.

## Recorded run, 2026-12-19

The observer reached 500 subscribers at 08:30:49 UTC. Docker Desktop on ARM64 exposed 8 logical CPUs and 3.82 GiB RAM. One API container ran Node 22.24.0 and the observer alongside PostgreSQL 18.7, Redis 7.4.12 and grafana/k6 1.4.2 on the same Compose network. k6 preallocated 300 virtual users across both scenarios. HTTP went directly to the API. Only the test database enabled commit timestamps.

| Measurement | Target | Observed |
| --- | --- | --- |
| Minimum subscribed spectators | 500 | 500 |
| Scheduled HTTP traffic | 100/s for 10 minutes | 60,001 requests, 100.004/s |
| Read p95 | <250 ms | 7.30 ms |
| Write p95 | <500 ms | 15.25 ms |
| Commit to visible p95 | <1,000 ms | 265 ms over 150 changes |
| Unexpected HTTP failures | <1% | 0 of 60,001 |
| Dropped iterations | 0 | 0 |
| Frozen row changes | 0 | 0 over 11,252 reads |
| Double-applied results | 0 | 0 over five duplicate-confirmation races |
| Exact replay | Both checkpoints | Frozen and final matched |

The observer received 277,016 change notifications across sockets, with zero observer errors. Peak commit-to-visible delay was 283 ms. The slowest read took 1.55 s and the slowest write took 1.61 s. The p95 figures do not bound individual requests.

After the run, the stream contained 5,244 events with zero pending. Stopping Redis returned 503 on readiness while health, the Blitz ladder and the contest list returned 200. After restart, readiness returned 200 and the stream retained all 5,244 entries.

### Earlier trials

The first trial was interrupted by host sleep. A subsequent trial dropped 436 iterations and applied only 5,009 of 5,200 verdict revisions. A missed revision caused follow-on conflicts. The final run used database version reads outside Redis waits, coalesced concurrent public misses, longer contest transaction budgets and more k6 workers. Changes were tested together, so their individual effects are unknown.

An earlier k6 comparison serialized parsed maps with unstable key ordering. Twenty reads of an unchanged board gave twenty strings using the k6 JSON helper and one with direct JSON parsing. The recorded run compares directly parsed responses and independently checks replay.

The recorded workload preceded the final logging-only change. A redaction regression test found that Pino could copy an error message into its default log message. The final logger filters structured fields before Pino formats the record. The ten-minute benchmark was not repeated for that change.

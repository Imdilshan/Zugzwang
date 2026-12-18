# Build phases

Confirm each phase separately before implementation. Update memory at every task boundary.

| Phase and goal | Deliverables | Definition of done |
| --- | --- | --- |
| P0 Reproducible foundation | Monorepo, NestJS CommonJS, React/Vite ESM, validated config, Prisma, Redis module, Compose and GitHub Actions | Four services start, invalid config fails early, CI runs lint, typecheck, unit tests and build. |
| P1 Secure accounts | Users, Argon2id, JWT, rotating sessions, RBAC, auth limits, global errors, redacted logs and OpenAPI | Integration tests cover registration, login, rotation races, reuse, revocation, forbidden access and throttle windows. |
| P2 Rated chess | Pure Glicko-2, time controls, manual source, expiry, disputes, pair cap, outbox, ladders and history | Unit fixtures cover source calculations, inactivity and boundaries. Integration tests prove concurrent confirmation rates once, rollback affects neither player and expired games stay void. |
| P3 Reproducible contests | Pure ICPC scorer, contest setup, teams, attempts, manual verdict source, revisions and HTTP board | Unit tests cover minute boundaries, CE, unsolved runs, ties and first AC. Integration tests verify permissions and rejudges. Enforce freeze cutoff on reads. |
| P4 Live delivery | Socket.IO rooms, Redis adapter, Streams, Lua, lifecycle jobs, freeze, reveal and replay | Two replicas pass reconnect, delayed job, duplicate delivery, frozen visibility and Redis rebuild tests. Replay matches snapshots. |
| P5 Player and staff UI | Auth, ladder, reports, profile graph, contest list, entry, attempts, live board, organizer panel and admin queue | Each role completes its flows against the API. Keyboard access, reconnect and frozen views work. |
| P6 Hardening | Abuse controls, health, readiness, Prometheus, k6 scripts, recorded results and README diagram | Record environment, workload and measured percentiles against [targets](prd.md#success-metrics). Meet targets and verify recovery, redaction and access controls. |
| P7 Provider verification | Lichess OAuth and import, external judge webhook | Integration tests cover linked identities, invalid signatures, duplicates, retries and agreement with manual scoring. |
| P8 Stretch elimination | Placement and kill scoring, scheduled BullMQ ticks, cuts and winners | After core phases pass, agree weights, rounding and ties. Replay and duplicate ticks produce identical survivors and winners. |

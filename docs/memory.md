# Project memory

After every task, update this file before replying. Move finished work to Completed, record checks and gaps, date decisions with reasons, and refresh active work, next steps and unresolved items. Keep secrets out.

## Completed

2026-12-18 — Created six planning documents and the README. Reviewed Lichess and ICPC primary sources.

2026-12-18 — Scaffolded P0 with npm workspaces, NestJS, Prisma, ioredis, Zod, React/Vite, Compose and CI. Prisma generation, lint, typecheck, both configuration tests, builds, invalid startup rejection, web preview and YAML parsing passed locally.

2026-12-19 — P0 passed local Compose verification. PostgreSQL, Redis, API and web were healthy. The web served Zugzwang and the API returned the expected 404 at /. Removed the isolated test stack. Reviewed the original leaderboard ZIP as reference only.

2026-12-19 — P1 accounts, sessions, RBAC, Zod DTOs, Redis throttling, errors, Pino request logging and Swagger implemented. Lint, typecheck, unit tests, builds, fresh Compose migration and HTTP integration tests passed, including concurrent refresh, reuse revocation, ownership, role checks, expiry and OpenAPI response schemas.

2026-12-19 — P2 completed. Added category ladders, Glicko-2, manual reporting and disputes, daily pair limits, rating history, BullMQ expiry and transactional outbox records. Lint, typecheck, builds, five unit tests and both Docker integration suites passed. Verified simultaneous confirmations, forced transaction rollback, admin approval and voiding, cross-category cap and expiry.

2026-12-19 — P3 implemented contest drafts, scheduling, staff, rosters, solo entry, sequenced attempts and verdict revisions, pure ICPC scoring and public/staff HTTP boards. Lint, typecheck, builds, eight unit tests and three Docker integration suites passed. Verified concurrent duplicate attempts, conflicting revisions, rejudging and frozen visibility after end.

2026-12-19 — P4 completed. Implemented authenticated Socket.IO rooms, audience-specific snapshot versions, Streams delivery, atomic Lua rank swaps, lifecycle jobs, manual freeze/reveal and staff replay. Lint, typecheck, builds, eight unit tests and four Docker integration suites passed. Two API processes verified cross-instance notifications, reconnect, revocation, freeze isolation, replay, duplicate transitions and delayed jobs. After isolated stream loss Redis recovered all ten retained outbox entries with zero pending.

2026-12-19 — P5 completed. Built React auth and sessions, chess ladders, reports, disputes, profile graphs and tables, contest entry, attempts, judging, replay, and separate staff and public standings. Added scoped API reads and same-origin Compose proxying. Lint, typecheck, builds, eight unit tests and four Docker integration suites passed. Chrome checks covered desktop and mobile layouts, keyboard navigation, registration, confirmation, admin resolution, contest scheduling, entry, judging, frozen public counts, reveal and offline recovery. Advanced the disposable contest end time for reveal. Removed the test stack.

2026-12-19 — P6 completed. Added abuse limits, visibility invalidation, public cache improvements, health and readiness, protected Prometheus metrics, structured log filtering, README diagram and [benchmark results](load-test.md). The 10-minute run sustained 500 spectators and 60,001 HTTP requests with no failures or drops. Read/write p95 measured 7.30/15.25 ms and commit-to-visible p95 was 265 ms. Replay, duplicate confirmation and freeze checks passed. Redis restart retained 5,244 events. Fixed a synthetic error-message leak after the benchmark. Lint, typecheck, builds, eight unit tests and seven integration tests passed. Final Compose verification rebuilt the logger on the local benchmark API image and reused the P5 web image after a base download stalled. Removed test containers and volumes.

2026-12-19 — P7 completed. Added Lichess PKCE linking, participant-verified game imports, manual overlap handling, signed Ed25519 verdict delivery, organizer key rotation and [provider documentation](providers.md). Verified the live public export of q7ZvsdUF and checked cancellation and URL cleanup in Chrome. OAuth exchange and identity lookup used test fixtures. Lint, typecheck, builds, nine unit tests and eight integration tests passed. Verified signature rejection, duplicate deliveries, rejudging, key rotation, replay, overlapping reports and atomic rating changes. Removed the isolated Compose project.

2026-12-20 — P8 completed. Added scheduled elimination series, owner-only result sheets, live public rooms, atomic round cuts and winner replay. Lint, typecheck, builds, 12 unit tests and nine integration tests passed. Reran the elimination integration test after making failed jobs removable for reconciliation. Verified two browser registrations, early result privacy, a 10-point tie resolved by placement, replay and mobile spectator view. Advanced the disposable series start for browser verification. Removed the isolated stack.

## In Progress

No active phase. Hosted GitHub Actions execution remains unverified.

## Next

All planned phases through P8 are implemented.

## Decisions Made

- 2026-12-20 — Approved configurable placement points 10/6/5/4/3/2/1/1, one point per kill, a 25% cut rounded up with one guaranteed survivor, better placement as tiebreaker and per-round resets. Wait for complete results. Bound each series to 512 entrants for single-request result submission. Lock each complete sheet on receipt for deterministic replay.

- 2026-12-19 — Use a one-to-one Lichess link and explicit imports by game ID. No persistent provider token is needed for public exports. Use lastMoveAt for matching and pair limits. Since no judge vendor was specified, use per-contest Ed25519 public keys so signing secrets remain with the judge. Keep the original auth limit during integration tests by waiting for its window when needed.

- 2026-12-19 — Keep readiness separate from liveness so a Redis outage removes an instance from rotation without forcing a restart. Restrict metrics to admins. Keep PostgreSQL commit tracking in the benchmark override only. See Architecture.md for initial operational limits.

- 2026-12-19 — Keep bearer tokens in memory and serialize refresh rotation with browser locks. Use same-origin API and WebSocket paths for host-bound cookies. Resolve profile names from public ratings and expose only the caller’s contest entry and assignments.

- 2026-12-19 — Use WebSocket transport and ten-minute spectator tickets. Socket changes carry opaque audience-specific versions. Clients resubscribe to retrieve authorized snapshots. See Architecture.md for the live API.

- 2026-12-19 — Restrict registration to scheduled contests before start and prevent staff from competing in the same contest. P3 derives active state and visibility from database time. P4 will persist scheduled transitions. Public reads use only pre-cutoff verdict revisions until finalization.

- 2026-12-19 — Require both players to join the category before reporting. Enforce expiry at 24 hours using database time and sweep due rows every ten seconds through BullMQ for recovery after downtime. P4 owns outbox delivery.
- 2026-12-19 — Keep phase summaries brief, omit code and include the suggested Git commit message.

- 2026-12-19 — P1 uses 15-minute JWTs, live database authorization and 30-day sessions for immediate revocation. Same-origin login and refresh require X-CSRF set to 1 and use a Secure HttpOnly refresh cookie. Serialize client refreshes to avoid triggering replay revocation.

- 2026-12-19 — Include a suggested Git commit message after each phase at the user's request.

- 2026-12-18 — Use PostgreSQL transactions with an outbox so Redis loss and retries are recoverable.
- 2026-12-18 — Use approval time for rating order to handle delayed manual confirmations. Scope judges to contests to preserve three global roles.
- 2026-12-18 — Approved five rated games per pair per UTC game day and the PRD load targets to make abuse limits and performance measurable.
- 2026-12-18 — Use effective RD ≥ 110 for provisional status to match Lichess. Approved ESLint, typescript-eslint and required stack support packages.

## Open Questions

No outstanding P8 rules.

## Known Issues

Live Lichess consent and token exchange with a personal account remain unverified. The external judge needs an adapter implementing the documented signed delivery contract.

Compose still uses Vite preview for local verification.

Manual evidence cannot reliably identify deliberately altered game timestamps. Lila regulator factors vary across snapshots. Pin the reviewed behavior in P2 fixtures.

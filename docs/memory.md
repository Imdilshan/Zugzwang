# Project memory

After every task, update this file before replying. Move finished work to Completed, record checks and gaps, date decisions with reasons, and refresh active work, next steps and unresolved items. Keep secrets out.

## Completed

2026-12-18 — Created six planning documents and the README. Reviewed Lichess primary sources.

2026-12-18 — Scaffolded P0 with npm workspaces, NestJS, Prisma, ioredis, Zod, React/Vite, Compose and CI. Prisma generation, lint, typecheck, both configuration tests, builds, invalid startup rejection, web preview and YAML parsing passed locally.

2026-12-19 — P0 passed local Compose verification. PostgreSQL, Redis, API and web were healthy. The web served Zugzwang and the API returned the expected 404 at /. Removed the isolated test stack. Reviewed the original leaderboard ZIP as reference only.

2026-12-19 — P1 accounts, sessions, RBAC, Zod DTOs, Redis throttling, errors, Pino request logging and Swagger implemented. Lint, typecheck, unit tests, builds, fresh Compose migration and HTTP integration tests passed, including concurrent refresh, reuse revocation, ownership, role checks, expiry and OpenAPI response schemas.

2026-12-19 — P2 completed. Added category ladders, Glicko-2, manual reporting and disputes, daily pair limits, rating history, BullMQ expiry and transactional outbox records. Lint, typecheck, builds, five unit tests and both Docker integration suites passed. Verified simultaneous confirmations, forced transaction rollback, admin approval and voiding, cross-category cap and expiry.

2026-12-19 — Added live ladder subscriptions and recovery, the React app, admin dispute queue, health and metrics, Lichess OAuth and rated game imports.

2026-12-20 — Verified real Lichess OAuth consent and token exchange. Start and completion returned 201, the subsequent account lookup returned 200 and PostgreSQL showed the single active account linked. Live game import was outside this check.

2026-12-20 — Verified a live rated Lichess 10+0 Rapid export through the real import endpoint in an isolated stack using two temporary identity mappings. The unlinked opponent was rejected without rating changes. The linked import confirmed a Black win. Both retries returned the original report with exactly two history rows. Removed the test stack and verified the regular app stayed ready with no matching import.

2026-12-20 — Converted Zugzwang to chess only. Updated the database, services, UI, tests, documentation and load scripts. Lint, type checking, unit tests, builds and all seven integration tests passed. The [20-second benchmark](load-test.md) sustained 500 spectators and verified 101 games. Updated the existing local containers in place. Verified readiness, one linked account, a working Blitz ladder and 404 responses on both retired route groups.

2026-12-20 — Implemented and activated Lichess sync. Lint, type checks, six unit tests, both builds and seven Docker integration tests passed. Verified the 300,000 ms BullMQ schedule, the running sync endpoint and the initial account scan with zero eligible games. In a disposable stack, processed a real older game twice with one report and one rating entry. Removed the disposable stack.

2026-12-20 — P9 private leagues implemented. Added private rosters, league creation, invitation preview, join, rotation, revocation, removal and voluntary leave. Lint, type checks, six unit tests, both builds and eight isolated integration tests passed. Repeated the league suite after adding action auditing. Updated the local app in place and verified readiness, anonymous access rejection, the web bundle and the existing Lichess link.

2026-12-20 — P10 independent Glicko-2 league standings are live locally. Added interval-based eligibility, league history, versioned rank caching and private Socket.IO updates. Lint, type checks, builds, six unit tests and all eight integration tests passed. Covered two leagues, pre-join games, membership gaps, delayed confirmation, simultaneous retries, Lichess sync and HTTP/socket authorization. Checked readiness, the served bundle, 401 on anonymous standings and preservation of the existing Lichess link.

2026-12-20 — P11 implemented owner-scheduled seasons, independent Glicko-2 pools, a verification window, automatic championships and archived standings. Lint, type checks, six unit tests, both builds and all nine Docker integration tests passed. Verified manual and Lichess grace-period results, deadline enforcement, overlap rejection, shared titles, qualification and stable archives. The local app is ready, the new routes reject anonymous access and the Lichess link is intact. Removed the disposable test stack.

## In Progress

No active implementation.

## Next

Confirm P12 challenges, rivalries and community analytics before implementation. The ten-minute chess benchmark remains unmeasured.

## Decisions Made

- 2026-12-20 — Each season starts at 1500 per category. The owner schedules non-overlapping play windows. The approved 24-hour verification period can overlap the next season. Game finish time selects the season, and late verification leaves archived results unchanged. End-of-play members with ten games in a category qualify. Exact top rating ties share the title.

- 2026-12-20 — P10 uses independent 1500 starts per league and time control. Eligibility uses recorded finish time in every shared league so verification delays do not change which competitions count. Retain departed players’ ratings for rejoining. Current members alone can read standings.

- 2026-12-20 — P9 uses one reusable seven-day link per private league. Store only its digest and revoke it on owner removal of a member to prevent immediate reentry. Owners stay members. These are initial implementation defaults.

- 2026-12-20 — Approved a 30-day initial sync followed by five-minute scans and manual Sync now. This supersedes individual game selection to limit cherry-picking. Automatically join affected ladders. Use Lichess game-time ratings with estimated RD 110 or 500 for provisional opponents. The provider supplies no historical RD. Keep the five-game daily cap. Later links can add only the missing side within their window. See [provider rules](providers.md).

- 2026-12-20 — Focus exclusively on chess at the user's request. Keep migration history for upgrades, archive populated retired tables outside the active schema and preserve existing admins. Other users have player access.
- 2026-12-19 — Use a one-to-one Lichess link and explicit imports by game ID. No persistent provider token is needed for public exports. Use lastMoveAt for matching and pair limits.
- 2026-12-19 — Keep readiness separate from liveness so a Redis outage removes an instance from rotation without forcing a restart. Restrict metrics to admins. Keep PostgreSQL commit tracking in the benchmark override only. See Architecture.md for initial operational limits.
- 2026-12-19 — Keep bearer tokens in memory and serialize refresh rotation with browser locks. Use same-origin API and WebSocket paths for host-bound cookies. Resolve profile names from public ratings.
- 2026-12-19 — Use WebSocket transport and ten-minute spectator tickets. Socket changes carry opaque audience-specific versions. Clients resubscribe to retrieve authorized snapshots. See Architecture.md for the live API.
- 2026-12-19 — Require both players to join the category before reporting. Enforce expiry at 24 hours using database time and sweep due rows every ten seconds through BullMQ for recovery after downtime. P4 owns outbox delivery.
- 2026-12-19 — Keep phase summaries brief, omit code and include the suggested Git commit message.
- 2026-12-19 — P1 uses 15-minute JWTs, live database authorization and 30-day sessions for immediate revocation. Same-origin login and refresh require X-CSRF set to 1 and use a Secure HttpOnly refresh cookie. Serialize client refreshes to avoid triggering replay revocation.
- 2026-12-18 — Use PostgreSQL transactions with an outbox so Redis loss and retries are recoverable.
- 2026-12-18 — Use approval time for rating order to handle delayed manual confirmations.
- 2026-12-18 — Approved five rated games per pair per UTC game day and the PRD load targets to make abuse limits and performance measurable.
- 2026-12-18 — Use effective RD ≥ 110 for provisional status to match Lichess. Approved ESLint, typescript-eslint and required stack support packages.

## Open Questions

P12 challenge scope and rules await confirmation.

## Known Issues

Compose uses Vite preview for local verification. The running containers were updated in place. Recreating them requires building the current source.

Manual evidence cannot reliably identify deliberately altered game timestamps. Lila regulator factors vary across snapshots. The reviewed behavior is pinned in the rating fixtures.

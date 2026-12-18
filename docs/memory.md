# Project memory

After every task, update this file before replying. Move finished work to Completed, record checks and gaps, date decisions with reasons, and refresh active work, next steps and unresolved items. Keep secrets out.

## Completed

2026-12-18 — Created six planning documents and the README. Reviewed Lichess and ICPC primary sources.

2026-12-18 — Scaffolded P0 with npm workspaces, NestJS, Prisma, ioredis, Zod, React/Vite, Compose and CI. Prisma generation, lint, typecheck, both configuration tests, builds, invalid startup rejection, web preview and YAML parsing passed locally.

2026-12-19 — P0 passed local Compose verification. PostgreSQL, Redis, API and web were healthy. The web served Zugzwang and the API returned the expected 404 at /. Removed the isolated test stack. Reviewed the original leaderboard ZIP as reference only.

## In Progress

Awaiting P1 confirmation. Hosted GitHub Actions execution remains unverified.

## Next

Confirm P1 accounts, sessions and RBAC before implementation.

## Decisions Made

- 2026-12-19 — Include a suggested Git commit message after each phase at the user's request.

- 2026-12-18 — Use PostgreSQL transactions with an outbox so Redis loss and retries are recoverable.
- 2026-12-18 — Use approval time for rating order to handle delayed manual confirmations. Scope judges to contests to preserve three global roles.
- 2026-12-18 — Approved five rated games per pair per UTC game day and the PRD load targets to make abuse limits and performance measurable.
- 2026-12-18 — Use effective RD ≥ 110 for provisional status to match Lichess. Approved ESLint, typescript-eslint and required stack support packages.

## Open Questions

Define elimination weights, rounding and cutoff ties before P8.

## Known Issues

Manual evidence cannot reliably identify deliberately altered game timestamps. Lila regulator factors vary across snapshots. Pin the reviewed behavior in P2 fixtures.

# Project memory

After every task, update this file before replying. Move finished work to Completed, record checks and gaps, date decisions with reasons, and refresh active work, next steps and unresolved items. Keep secrets out.

## Completed

2026-12-18 — Created six planning documents and the README. Reviewed Lichess and ICPC primary sources. Implementation has yet to begin.

## In Progress

Documentation review. Awaiting confirmation.

## Next

P0 covers scaffold, configuration, Compose and CI. Confirm scope before coding.

## Decisions Made

- 2026-12-18 — Use PostgreSQL transactions with an outbox so Redis loss and retries are recoverable.
- 2026-12-18 — Use approval time for rating order to handle delayed manual confirmations. Scope judges to contests to preserve three global roles.
- 2026-12-18 — Propose five rated games per pair per UTC game day and the PRD load targets to make abuse limits and performance measurable.

## Open Questions

Resolve provisional status at exactly RD 110 before P2. Confirm the proposed cap and benchmark in their phases. Define elimination weights, rounding and cutoff ties before P8.

## Known Issues

Manual evidence cannot reliably identify deliberately altered game timestamps. Lila regulator factors vary across snapshots. Pin the reviewed behavior in P2 fixtures.

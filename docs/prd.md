# Product requirements

## Problem and scope

Players need trustworthy rankings, and contest organizers need a board they can judge, freeze, reveal, and reconstruct. Ship a deployable platform with rated standard-chess ladders and ICPC-style programming contests. Start with human verification, then add providers through the same ingestion paths. Elimination rounds are the final stretch phase.

Out of scope are a chess-playing server, chess variants and correspondence, an in-house code execution sandbox, automated gameplay verification in the manual release, and reuse of the old leaderboard code.

## Accounts and access

| User | Acceptance criteria |
| --- | --- |
| Player | Registers with email and password, joins ladders and contests, reports or confirms/disputes chess results, submits contest attempts, and views rankings and rating history. |
| Organizer | Owns or is assigned to a contest and can manage its setup, judge or correct verdicts, and control its scoreboard. A delegated judge can judge only their assigned contest. |
| Admin | Can manage users, moderate, and resolve chess disputes. Privileged decisions are auditable. |
| Spectator | Reads public ladders and contest boards over HTTP and Socket.IO. Participation, private views, and mutations require authorization. |

Global roles are `PLAYER`, `ORGANIZER`, and `ADMIN`. Judge assignment is contest-scoped. Registration grants only `PLAYER`. Store Argon2id password hashes and hashed, rotating refresh tokens. Users can list their active sessions and revoke them individually or together. Replaying a used refresh token revokes that session. Validate requests and limit auth traffic by IP and, where applicable, account.

## Chess ladders

- Start each category at rating 1500, RD 500, and volatility 0.09. Use Glicko-2 with tau 0.75 and clamp RD to 45–500. Rate one verified game at a time with fractional inactivity at 0.21436 rating periods per day. See the pinned calculator and Lila behavior in [Architecture](Architecture.md#lichess-rating-reference).
- Mark a rating provisional when effective RD ≥ 110, including exactly 110. Display provisional players in Zugzwang ladders with a `?` and record each committed rating update for the category and graph. [Lichess rating model](https://raw.githubusercontent.com/lichess-org/scalachess/18.1.1/rating/src/main/scala/glicko/model.scala)
- Calculate estimated seconds as base seconds plus 40 times increment seconds.

| Category | Estimated seconds |
| --- | ---: |
| UltraBullet | Less than 30 |
| Bullet | 30 to less than 180 |
| Blitz | 180 to less than 480 |
| Rapid | 480 to less than 1500 |
| Classical | 1500 or more |

[Lichess time-control FAQ](https://lichess.org/faq#time-controls)

- Manual reports identify both players, colors, a win/draw/loss, game finish time, clock settings, and optional PGN or evidence link. Only the opponent can confirm or dispute a pending report. Void untouched reports 24 hours after receipt. Disputes enter an admin queue for approval of the reported result or voiding.
- Confirmation or admin approval updates both category ratings and both histories exactly once in one transaction. Reject self-play and duplicate game identities. The cap is five rated games per unordered pair per UTC game day across categories. The cap applies at rating time, including dispute approvals.
- P7 links Lichess accounts via OAuth and imports eligible rated games through the Lichess API. Match both to linked participants, deduplicate on Lichess game ID, and apply the same rating transaction. Zugzwang owns its ratings and history.

## ICPC contests

- Organizers configure problems, schedule, and team entries. Players can register as a solo team or participate through an assigned team roster. An enrolled player submits a problem attempt with a server-recorded submission time and optional link or note. The owner or a contest-assigned judge can set or correct the verdict. Store the original attempt and every verdict revision in an append-only log. P7 adds authenticated, idempotent judge-webhook ingestion.
- Order a team's attempts at each problem by submission time, with stable submission order for exact timestamp ties. The first `AC` solves it. Sum the floored elapsed minutes of that run and 20 minutes per preceding `WA`, `TLE`, `MLE`, or `RTE`. `CE` carries zero penalty. `PENDING` carries zero penalty and counts as pending on the board. Unsolved problems contribute zero total time. Ignore runs after that problem's first `AC` when scoring or counting attempts. [World Finals scoring](https://icpc.global/community/history/brochures/world-finals-2025-brochure.pdf#page=27) · [ICPC CCS scoring](https://ccs-specs.icpc.io/2026-01/ccs_system_requirements#scoring)
- Rank by solved count descending, total penalty ascending, then elapsed contest minute of the last problem solved ascending. Apply the criteria to every Zugzwang team. Exact ties share rank and skip the occupied positions. Show judged and pending attempt counts, solved minute, and a first-to-solve marker based on the earliest accepted run by submission time and stable submission order. Rejudging recalculates affected marks and ranks. [ICPC CCS scoring](https://ccs-specs.icpc.io/2026-01/ccs_system_requirements#scoring) · [ICPC scoreboard format](https://ccs-specs.icpc.io/2026-01/contest_api#scoreboard)
- Default to five hours with a freeze for the last 60 minutes. Configure both per contest. Freeze public scores and first-solve markers at the cutoff. Additional attempts against publicly unsolved problems appear only as pending counts, even after judging. Keep the live board available to authorized contest staff. Authorized staff can freeze early and reveal after the end. An optional scheduled reveal uses the same action.
- Lifecycle progresses through `DRAFT`, `SCHEDULED`, `RUNNING`, `FROZEN`, `ENDED`, and `FINALIZED`. A contest with freeze disabled skips `FROZEN`. A board can stay frozen after `ENDED`. Reveal and finalization require judging to be complete. Duplicate lifecycle jobs are safe. Replay of the log and contest setup reproduces the live, frozen, and final standings.

## Real-time

- A second API instance delivers the same allowed updates to its own subscribers. Clients recover after reconnect by reading a versioned snapshot. Public rooms and public APIs disclose only public projections during a freeze.

## Elimination rounds

- Organizers open a series with a future start, a round duration and published scoring settings. Signed-in players can enter before the start. The owner submits results and cannot compete. The implementation supports up to 512 entrants per series to bound result submissions. One entrant wins by default and zero entrants finish without a winner.
- Every round starts at zero. By default places 1 through 8 earn 10, 6, 5, 4, 3, 2, 1 and 1 points respectively. Other places earn zero. Add one point per kill. Organizers can set a custom placement table, kill value and whole-number cut percentage at creation.
- Rank by descending round points, then better placement. Eliminate the bottom 25% by default. Round the number eliminated up and leave at least one survivor. For example, five players lose two, then three lose one, then two lose one. The last player wins.
- Each round accepts one complete, immutable result sheet with unique placements from 1 through the active roster size. Early submissions are hidden until the deadline. Missing results pause the series. A complete late submission settles immediately. The next round gets its full duration from settlement.
- Replay must reconstruct every completed round from the roster and results. Duplicate jobs and identical submissions cannot cause another cut. Conflicting resubmissions are rejected.

## Success metrics

The P6 load target for a documented Docker Compose environment is 500 concurrent Socket.IO spectators and 100 HTTP requests per second for 10 minutes, with 90% reads and 10% authenticated writes. Include active ladder and contest traffic, a freeze, and a reveal. Target p95 HTTP latency below 250 ms for reads and 500 ms for writes, p95 commit-to-visible-update latency below 1 s, and unexpected HTTP failure rate below 1%. Require zero observed frozen-board leaks or double-applied results, and exact replay agreement at the tested checkpoints. Record workload, environment, and measured values in P6.

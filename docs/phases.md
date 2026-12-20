# Chess roadmap

Keep original phase identifiers for links to historical work. Each row describes the scope that remains in Zugzwang. Confirm new phase scope before implementation.

| Phase | Goal and deliverables | Definition of done |
| --- | --- | --- |
| P0 | Scaffold the workspace, validated configuration, Docker Compose and CI | Services become ready and invalid configuration fails at startup. |
| P1 | Secure accounts with Argon2id, access tokens, rotating sessions and player/admin roles | Tests verify session ownership, reuse detection, revocation and throttling. |
| P2 | Rate verified chess results with Glicko-2, category ladders, history, expiry and dispute resolution | Fixtures cover thresholds and inactivity. Concurrent confirmations apply once and failed writes roll back. |
| P4 | Publish ladder changes through the outbox, Redis and Socket.IO | Multiple instances deliver updates and clients recover after reconnect or cache loss. |
| P5 | Provide ladders, profiles, history graphs, account controls, game reports and the admin dispute queue | Players can complete the manual game flow and spectators can follow public ratings. |
| P6 | Measure health, abuse controls and load performance | Run the full [chess benchmark](load-test.md) and record results against the [targets](prd.md#success-metrics). |
| P7 | Link Lichess accounts and sync rated standard games automatically | Verify ownership, pagination, external ratings, later linking, deduplication, manual overlap and the shared rating transaction. |
| P9 | Private chess leagues, invitations and membership | Owners create leagues, manage links and remove players. Members can join and leave. Tests verify private rosters, permissions, expiry and concurrent joins. |
| P10 | League-specific Glicko-2 ratings and live standings | Verify shared membership at finish time, rating isolation across categories and leagues, late confirmations, imports and members-only live standings. |
| P11 | Seasons, championships and archived standings | Verify independent rating resets, a 24-hour verification window, category titles after ten games, shared titles and automatic permanent archives. |
| P12 | Challenges, rivalries and community analytics | Members can arrange games and view results derived from verified league games. |
| P13 | Divisions, promotion and relegation | Confirm placement rules and verify deterministic movement at season boundaries. |

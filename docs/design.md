# Frontend design

Use deep charcoal squares, restrained alternating rows and one mint accent for actions. Reserve warm gold for top rank and first solves. Start dark. A light theme can override the same tokens.

## Token contract

Define these CSS custom properties in `apps/web/src/styles/tokens.css` in P5. Use variables for every color and spacing value. Keep reusable and complex styles in dedicated CSS and inline styles for one-off layout only.

| Token | Value |
| --- | --- |
| --background | #101317 |
| --surface | #191E24 |
| --surface-raised | #232B33 |
| --border | #788696 |
| --text | #F4F7FA |
| --text-muted | #B4C0CC |
| --accent | #51E2C2 |
| --on-accent | var(--background) |
| --success | #75E49B |
| --warning | #FFB777 |
| --danger | #FF909C |
| --gold | #FFD166 |
| --rating-up, --icpc-solved | var(--success) |
| --rating-down | var(--danger) |
| --icpc-attempted | var(--warning) |
| --icpc-first-solve, --top-rank | var(--gold) |
| --icpc-pending | var(--text-muted) |
| --icpc-frozen | #A5CEFF |
| --shadow | #00000066 |

- Set --font-ui to system-ui, sans-serif and --font-data to ui-monospace, monospace with tabular numerals for timers, ratings and board values.
- Map --type-xs/sm/md/lg/xl/2xl respectively to 0.75/0.875/1/1.25/1.5/2rem. Use 1.5 line height for body text and 1.2 for headings.
- Map --space-0/1/2/3/4/6/8/12 to 0/4/8/12/16/24/32/48px and --radius-sm/md/lg to 4/8/12px. Base panels are flat. Raised menus use --surface-raised and --elevation-menu (zero horizontal offset, --space-2 vertical, --space-6 blur, --shadow).

## Components and accessibility

- Use a semantic scoreboard table with sticky team and header cells, horizontal scrolling, aligned numbers and named problem columns. Show attempts, solve minute, pending count and a labeled gold first-solve star.
- Rating badges show category, rating, signed delta and an accessible provisional question mark. Supply a table equivalent for the graph.
- Sync the timer to server time and label the next transition. Announce state changes once. During freeze keep a banner showing cutoff and pending-count meaning until reveal.
- Pair each verdict chip with its full accessible name. Use success for AC, pending for PENDING, warning for CE and danger for WA, TLE, MLE and RTE.
- Meet WCAG 2.2 AA. Require 4.5:1 normal text, 3:1 large text and 3:1 meaningful controls and focus indicators against adjacent colors. Provide visible keyboard focus, redundant text or symbols for color and reduced-motion support that suppresses rank animations. [WCAG](https://www.w3.org/TR/WCAG22/)

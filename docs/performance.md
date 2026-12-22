# Performance

Every change made for speed, with what it cost before and after. Same machine,
same script, built site.

## Landing page, 23 December 2026

Measured with [web/bench/landing.mjs](../web/bench/landing.mjs): headless
Chromium at 1920×960 on two cores, median of 5 runs, live testnet data. It draws
in software, so "all processes" includes the work a graphics card would do, and
the fps are lower than on a real screen. CPU in ms per second, except per frame.

Before (`92f2eef`):

| Where | fps | CPU per frame | all processes | main thread | script | style + layout |
|---|---|---|---|---|---|---|
| hero, still | 19.1 | 54 | 1050 | 42 | 1 | 12 |
| roles, still | 29.9 | 34 | 1016 | 48 | 3 | 15 |
| orrery, still | 21.8 | 53 | 1223 | 124 | 5 | 33 |
| laws, still | 26.1 | 44 | 1129 | 65 | 3 | 19 |
| finale, still | 57.0 | 15 | 876 | 115 | 6 | 34 |
| laws, scrolled | 15.2 | 97 | 1497 | 130 | 19 | 30 |
| whole page, scrolled | 18.3 | 78 | 1434 | 133 | 16 | 34 |

After (branch `landing-fixes`):

| Where | fps | CPU per frame | all processes | main thread | script | style + layout |
|---|---|---|---|---|---|---|
| hero, still | 56.3 | 4 | 225 | 54 | 2 | 23 |
| roles, still | 60.1 | 3 | 160 | 60 | 2 | 24 |
| orrery, still | 50.5 | 25 | 1276 | 220 | 9 | 60 |
| laws, still | 55.8 | 5 | 294 | 57 | 1 | 22 |
| finale, still | 60.2 | 4 | 235 | 82 | 4 | 27 |
| laws, scrolled | 35.9 | 36 | 1297 | 165 | 15 | 40 |
| whole page, scrolled | 36.0 | 38 | 1407 | 186 | 15 | 45 |

What changed:

- **Dust.** 46 specks drifted on every frame, some through a blur filter, so the
  whole screen was drawn 60 times a second on a page nobody touched. They now
  move in steps they all take together, four times a second, with no filters.
- **Grain.** It was blended over the whole page with `soft-light`; now it is a
  plain, fainter layer.
- **The two rules that play with the scroll.** React rendered the scene on every
  frame, and the coin, the magnet and the worlds moved by `left` and `right`,
  which is layout. Now React renders when the rule changes, and what moves does
  so by `transform` on its own layer. The 8 px blur between scenes is gone.
- **The orrery.** Styles that restyle everything under them (`--out`, `--depth`)
  are written only when they change.
- **The planet at the end.** Its light is two gradients, not a 190 px blurred
  shadow on a circle over 4,000 px wide.

Where frames went up, CPU per second did not fall: scrolling costs about as much
per second as before and draws twice the frames. The orrery's main thread works
more per second for the same reason (22 frames before, 51 now).

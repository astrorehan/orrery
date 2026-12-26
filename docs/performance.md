# Performance

Every change made for speed, with what it cost before and after. Same machine,
same script, built site.

## Agents at work

24 December 2026, Jakarta time. Compared `2d9f25c` and the local version
with the replay. Both used `VITE_DATA=chain`, Node 24.22.3 and the same
Windows machine. The entry files grew by 794 bytes (0.40%). The new
page loads its own JavaScript (10.45 kB gzip) and CSS (2.97 kB gzip).
The entry files do not include the fifteen events.

| Entry bytes from [size.mjs](../web/bench/size.mjs) | Before | With replay |
|---|---:|---:|
| JavaScript, gzip | 129,344 | 129,918 |
| CSS, gzip | 21,018 | 21,205 |
| HTML, gzip | 1,041 | 1,074 |
| Inter | 48,368 | 48,368 |
| Total | 199,771 | 200,565 |

[landing.mjs](../web/bench/landing.mjs) scrolled the whole page in
Chromium 159.0.8154.6 with software rendering. Values are medians of
three runs per build, alternating the order. CPU includes all browser
processes. The phone row uses an emulated viewport at 3× pixel density.
These measurements describe one machine. Small differences can be noise.

| Viewport | Frames/s before | Frames/s after | CPU ms/s before | CPU ms/s after | Main ms/s before | Main ms/s after |
|---|---:|---:|---:|---:|---:|---:|
| 1920 × 960 | 59.4 | 59.5 | 1,172 | 1,239 | 76 | 77 |
| 390 × 844 | 60.1 | 60.1 | 363 | 391 | 77 | 78 |

Full-page scrolling used 67 more CPU ms/s on desktop and 28 more
on the emulated phone in this comparison. Main thread time rose by
1 ms/s on both. The benchmark does not measure battery use.

At 1440 × 900, [site.mjs](../web/bench/site.mjs) used 70 ms latency
and 5 Mbit/s download speed. [idle.mjs](../web/bench/idle.mjs) measured
6.3 seconds after a 2.5 second wait. Both used three runs with
`VIEWS=agents,home` and [saved responses](../web/bench/reads-6387559.json).
The first ticket marks the replay as ready. Home waits for a folder.
Both pages had zero measured layout shift and no remote reads at rest.

| Route | Ready (ms) | Initial remote reads | Idle CPU (ms/s) | Idle main thread (ms/s) |
|---|---:|---:|---:|---:|
| Replay | 893 | 0 | 1.2 | 0.1 |
| Home | 729 | 3 | 1.4 | 0.1 |

[feeds.mjs](../web/bench/feeds.mjs) counted the same three initial
reads on Home in both builds. To compare builds that predate the replay,
select the routes both builds have with `VIEWS`.

The optional offline export is 1,516,226 bytes. It embeds the font,
images and replay in one HTML file. The export lives outside the
site build. Its size does not affect a normal page load.

## Split a bill, 23 December 2026

Compared `79e92c5` with `f157dc5` on Node 22.23.5, including receipt
downloads. The entry files grew by 323 bytes. Any page can read the
number of shares on a bill. The calculator and contribution checks load
with the split or treasury page. This comparison measures file sizes only.

| Bytes | Before | With bills |
|---|---:|---:|
| Entry JavaScript | 128,759 | 129,084 |
| Entry CSS | 21,041 | 21,041 |
| HTML | 990 | 988 |
| Inter | 48,368 | 48,368 |
| All four on entry | 199,158 | 199,481 |
| All JavaScript files | 217,772 | 225,262 |
| All CSS files | 35,385 | 37,593 |
| All WebP and SVG assets | 824,845 | 825,109 |

In `web/` at each revision, run `npm ci` and
`VITE_DATA=chain npm run build`. Save the two `dist` directories and
run `node bench/size.mjs /path/to/before /path/to/after`. The
[script](../web/bench/size.mjs) gzips each HTML, JavaScript and CSS file
separately and counts WOFF2 and images as stored. The last three rows
cover all of `dist/assets`. The event archive and API responses are outside
these totals. The saved transaction envelopes and four test readings in
`demo/bill.json` stay out of the site.

## Motion and site performance, 23 December 2026

We started from `landing-fixes` (`aa5129d`). The `motion` branch
(`8fb20f7`) adds an orbit loader, a highlight that follows the active
tab, page and panel transitions, and feedback on hover, press and focus.
It also keeps all three example folders reachable on a phone and makes keyboard
activation work after dragging the coin.

**Pairs compare `motion` → `site-performance` (`a1d435b`) unless noted.**
The baseline includes the new motion. In the three-way comparisons,
“start” means `aa5129d`. All three are production builds with
`VITE_DATA=chain`. The older landing page measurements below used live data
and a different starting point.

Each of the 16 pages downloaded fewer bytes and painted its
largest visible content sooner on both screen sizes. Home went from
627.0 to 273.4 kB on desktop and to 289.0 kB on the phone. Across the
15-action visit the wait fell from 4,051 to 1,601 ms on desktop and
2,354 to 1,496 ms on the phone. There were costs too, including the
desktop dialog's first frame and the full history export.

[Cold visits](#cold-visits) · [Clicks and taps](#clicks-and-taps) ·
[Idle CPU](#a-page-left-open) · [Remote reads](#reads-along-one-visit) ·
[Long history](#one-gesture-and-a-longer-history) ·
[Scrolling](#landing-page-with-the-new-motion) ·
[Reproduce](#repeating-the-comparison)

### What ships

[Build sizes](../web/bench/size.mjs) in bytes. HTML, JS and CSS use
Node's default gzip, each file compressed separately. The font is WOFF2.
The last three rows count all matching files in `dist/assets`, including
ones a given visit may never request. Pictures use their size on disk.

| Bytes | Landing fixes | Motion | Site performance |
|---|---:|---:|---:|
| Entry JavaScript | 145,825 | 145,965 | 128,759 |
| Entry CSS | 18,907 | 20,562 | 21,041 |
| Entry JavaScript + CSS | 164,732 | 166,527 | 149,800 |
| HTML | 862 | 937 | 990 |
| Inter | 72,920 | 72,920 | 48,368 |
| All four on entry | 238,514 | 240,384 | 199,158 |
| All JavaScript files | 228,772 | 228,971 | 217,772 |
| All CSS files | 33,877 | 35,564 | 35,385 |
| All WebP and SVG assets | 605,721 | 605,721 | 824,845 |

- Motion added 1,795 bytes of entry JS and CSS. The site then saved 16,727
  bytes there even with the treasury list and opening form ready
  for the first tap. Entry CSS grew by 479 bytes and HTML by 53 in the
  second step.
- Vite separates addresses and recorded runs. Only Docs and Challenge
  load the recordings. Activity gets just the accounts it names. The first
  split (`2fbf152`) put 18,166 compressed bytes into the evidence module.
  Keeping only runs that can still answer a lookup brought it to 9,873.
  A test compares the source version and value of every recorded field,
  including old runs.
- Lumen disables optical sizing. Loading the weight-only Inter file saves
  24,552 bytes, and the preload starts it with the HTML. In Chromium, a page
  with four text samples at nine weights and seven sizes gave identical
  widths and identical PNGs with optical sizing off.
- The 34 extra WebP candidates cost 219,124 bytes on disk. They include
  128 px versions of the renders and a 256 px option for the 720 px hub.
  Images declare their display sizes. High-density screens can pick the
  originals, and worlds below the fold can load later. The cold visits
  below count the pictures actually downloaded.

### Measuring a visit

Headless Chromium 160.0.8195.19 on the same two-core Linux x86-64 host,
Node 22.23.5 and Vite 7.3.8. Timed results are per-column medians of five runs,
alternating build order. Each visit or sequence starts in a new browser
context. The phone is an emulated 390 × 844 CSS pixel viewport with touch
and a 3× pixel ratio. Desktop is 1440 × 900 at 1×, except for the landing
page test at 1920 × 960. Motion is on unless a test says otherwise.

[Cold visits](../web/bench/site.mjs) and [clicks](../web/bench/interact.mjs)
use 5 Mbit/s down, 2 Mbit/s up and 70 ms latency for local site resources.
[Replay](../web/bench/snapshot.mjs) intercepts remote requests with the same
100 ms delay for every build. The [snapshot](../web/bench/reads-6387559.json)
contains six unsigned public testnet simulation results for the three
example treasuries and their past labels, from ledgers 6,387,558–6,387,559.
The event stream ends at the committed archive, ledger 6,386,422 for
Comet Club. The other chains end at their archived blocks and return a
fixed 6 USDC when queried. No new messages arrive from Circle.

These measurements describe the browser's work with repeatable inputs.
They cannot predict a live RPC's response time, wallet prompts, settlement
time or performance on a physical phone. An unrelated build was using
CPU on this shared host during the long-history test and part of the
idle test. Builds were measured in alternating order to spread that load.
With software rendering, browser CPU includes work a GPU would normally
do. It can exceed 1,000 ms per second across two cores. Small
differences, especially around a single frame, vary between runs.

### Cold visits

The first four seconds of each direct link. Files and kB count same-origin
response bodies from Resource Timing, including HTML, compressed JS and CSS,
the font, images and the relevant local archive. A kB is 1,000 bytes.
“Reads” counts the remote calls separately. Playwright routing disables
the HTTP cache. Example activity uses Comet Cup. The other treasury
views use Comet Club. Checkout uses `#/pay?amount=10&ref=Comet`.

Ready is the next animation frame after the view's main content exists and
Inter is available. Home and Treasuries also require all three amounts. For
a list we wait for its rows, for the graph its nodes, and for Challenge an
enabled control. LCP is the last largest contentful paint in the window.
CLS is the largest sum of unexpected shifts in a burst with gaps under one
second. Main and script are Chromium's renderer task and script durations.
Script is part of main. Times are milliseconds.

Of 480 cold visits across three builds, all reached the expected content
within four seconds. The median download fell by 26.8–56.4% on desktop
and 22.3–53.9% on the phone, depending on the view. All 16 phone views
and 15 desktop views were ready sooner. The People tab took 54 ms longer
on desktop. Its five ready times ranged from 962 to 1,404 ms on `motion`
and 876 to 1,071 ms on `site-performance`. Its LCP fell by 352 ms. Every
view used less renderer time, less script time and fewer remote reads on
both screen sizes.

Every final median CLS rounded to 0.000. Small shifts still occur, for
example when the treasury name replaces the default in the phone header.

#### Desktop

| View | Files | All kB | JS kB | CSS kB | Pictures kB | Archive kB | Reads |
|---|---:|---:|---:|---:|---:|---:|---:|
| Home | 48 → 11 | 627.0 → 273.4 | 226.3 → 128.8 | 35.6 → 21.0 | 277.6 → 74.2 | 13.8 → 0.0 | 14 → 3 |
| Treasuries | 33 → 9 | 435.2 → 240.7 | 226.3 → 128.8 | 35.6 → 21.0 | 85.8 → 41.5 | 13.8 → 0.0 | 13 → 3 |
| Open one | 33 → 9 | 435.2 → 240.7 | 226.3 → 128.8 | 35.6 → 21.0 | 85.8 → 41.5 | 13.8 → 0.0 | 10 → 1 |
| Challenge | 54 → 36 | 728.2 → 357.0 | 226.3 → 147.8 | 35.6 → 24.3 | 378.8 → 135.5 | 13.8 → 0.0 | 10 → 1 |
| Docs | 43 → 26 | 587.1 → 329.7 | 226.3 → 155.0 | 35.6 → 24.8 | 237.6 → 100.5 | 13.8 → 0.0 | 10 → 0 |
| Terms | 37 → 15 | 499.9 → 270.6 | 226.3 → 130.7 | 35.6 → 24.2 | 150.4 → 66.4 | 13.8 → 0.0 | 10 → 0 |
| Make a payment link | 45 → 29 | 574.2 → 299.8 | 226.3 → 139.6 | 35.6 → 23.8 | 224.8 → 87.0 | 13.8 → 0.0 | 10 → 1 |
| Checkout | 45 → 29 | 561.0 → 295.1 | 226.3 → 139.6 | 35.6 → 23.8 | 210.7 → 81.5 | 14.6 → 0.9 | 16 → 7 |
| Overview | 49 → 35 | 641.5 → 372.6 | 226.3 → 179.2 | 35.6 → 28.1 | 292.1 → 102.2 | 13.8 → 13.8 | 10 → 4 |
| Payouts | 34 → 20 | 429.6 → 310.4 | 226.3 → 179.2 | 35.6 → 28.1 | 80.1 → 40.0 | 13.8 → 13.8 | 11 → 5 |
| Activity | 42 → 28 | 562.5 → 360.9 | 226.3 → 179.2 | 35.6 → 28.1 | 212.1 → 89.6 | 14.6 → 14.6 | 16 → 10 |
| Example activity | 36 → 22 | 448.7 → 317.5 | 226.3 → 179.2 | 35.6 → 28.1 | 110.1 → 58.8 | 3.0 → 2.1 | 10 → 4 |
| People | 40 → 26 | 522.4 → 345.2 | 226.3 → 179.2 | 35.6 → 28.1 | 172.0 → 73.9 | 14.6 → 14.6 | 16 → 10 |
| Networks | 45 → 30 | 578.8 → 335.5 | 226.3 → 179.2 | 35.6 → 28.1 | 229.3 → 78.9 | 13.8 → 0.0 | 10 → 7 |
| Transfers | 54 → 40 | 700.5 → 396.6 | 226.3 → 179.2 | 35.6 → 28.1 | 351.0 → 126.2 | 13.8 → 13.8 | 10 → 4 |
| Helpers | 32 → 18 | 416.7 → 305.2 | 226.3 → 179.2 | 35.6 → 28.1 | 67.2 → 34.8 | 13.8 → 13.8 | 10 → 4 |

| View | Ready ms | LCP ms | CLS | Font starts ms | Main ms | Script ms |
|---|---:|---:|---:|---:|---:|---:|
| Home | 1161 → 926 | 1820 → 884 | 0.000 → 0.000 | 236 → 87 | 546 → 323 | 179 → 108 |
| Treasuries | 1317 → 804 | 2236 → 1668 | 0.046 → 0.000 | 235 → 88 | 432 → 246 | 158 → 74 |
| Open one | 1046 → 570 | 1840 → 1484 | 0.000 → 0.000 | 238 → 87 | 379 → 221 | 139 → 68 |
| Challenge | 1325 → 882 | 1716 → 1188 | 0.270 → 0.000 | 236 → 86 | 551 → 412 | 199 → 115 |
| Docs | 1108 → 929 | 1156 → 960 | 0.299 → 0.000 | 238 → 88 | 338 → 208 | 102 → 64 |
| Terms | 1101 → 923 | 1160 → 948 | 0.553 → 0.000 | 235 → 87 | 312 → 185 | 108 → 63 |
| Make a payment link | 1012 → 891 | 1568 → 1200 | 0.000 → 0.000 | 235 → 87 | 424 → 260 | 141 → 76 |
| Checkout | 963 → 936 | 1192 → 972 | 0.002 → 0.000 | 236 → 87 | 440 → 296 | 160 → 92 |
| Overview | 1128 → 886 | 1196 → 1064 | 0.119 → 0.000 | 235 → 87 | 520 → 395 | 199 → 147 |
| Payouts | 1080 → 982 | 1168 → 824 | 0.134 → 0.000 | 235 → 89 | 424 → 358 | 161 → 137 |
| Activity | 1347 → 1000 | 1596 → 1160 | 0.235 → 0.000 | 237 → 87 | 450 → 365 | 170 → 130 |
| Example activity | 1299 → 942 | 1460 → 1104 | 0.059 → 0.000 | 238 → 87 | 386 → 310 | 152 → 115 |
| People | 996 → 1050 | 1612 → 1260 | 0.492 → 0.000 | 235 → 88 | 483 → 386 | 187 → 139 |
| Networks | 1115 → 926 | 1464 → 1112 | 0.000 → 0.000 | 237 → 87 | 457 → 336 | 164 → 101 |
| Transfers | 1321 → 1002 | 1844 → 1388 | 0.439 → 0.000 | 236 → 88 | 495 → 434 | 175 → 149 |
| Helpers | 1545 → 1257 | 1088 → 892 | 0.000 → 0.000 | 237 → 87 | 386 → 350 | 131 → 115 |

#### Phone

| View | Files | All kB | JS kB | CSS kB | Pictures kB | Archive kB | Reads |
|---|---:|---:|---:|---:|---:|---:|---:|
| Home | 48 → 10 | 627.0 → 289.0 | 226.3 → 128.8 | 35.6 → 21.0 | 277.6 → 89.8 | 13.8 → 0.0 | 14 → 3 |
| Treasuries | 33 → 9 | 435.2 → 274.1 | 226.3 → 128.8 | 35.6 → 21.0 | 85.8 → 74.9 | 13.8 → 0.0 | 13 → 3 |
| Open one | 33 → 9 | 435.2 → 274.1 | 226.3 → 128.8 | 35.6 → 21.0 | 85.8 → 74.9 | 13.8 → 0.0 | 10 → 1 |
| Challenge | 54 → 37 | 728.2 → 543.1 | 226.3 → 147.8 | 35.6 → 24.3 | 378.8 → 321.5 | 13.8 → 0.0 | 10 → 1 |
| Docs | 43 → 26 | 587.1 → 456.0 | 226.3 → 155.0 | 35.6 → 24.8 | 237.6 → 226.8 | 13.8 → 0.0 | 10 → 0 |
| Terms | 35 → 13 | 472.4 → 316.2 | 226.3 → 130.7 | 35.6 → 24.2 | 122.9 → 112.0 | 13.8 → 0.0 | 10 → 0 |
| Make a payment link | 45 → 30 | 574.2 → 432.9 | 226.3 → 139.6 | 35.6 → 23.8 | 224.8 → 220.1 | 13.8 → 0.0 | 10 → 1 |
| Checkout | 45 → 29 | 561.0 → 403.3 | 226.3 → 139.6 | 35.6 → 23.8 | 210.7 → 189.6 | 14.6 → 0.9 | 16 → 7 |
| Overview | 49 → 36 | 641.5 → 392.8 | 226.3 → 179.2 | 35.6 → 28.1 | 292.1 → 122.4 | 13.8 → 13.8 | 10 → 4 |
| Payouts | 34 → 20 | 429.6 → 310.4 | 226.3 → 179.2 | 35.6 → 28.1 | 80.1 → 40.0 | 13.8 → 13.8 | 11 → 5 |
| Activity | 42 → 28 | 562.5 → 360.9 | 226.3 → 179.2 | 35.6 → 28.1 | 212.1 → 89.6 | 14.6 → 14.6 | 16 → 10 |
| Example activity | 37 → 22 | 469.0 → 317.5 | 226.3 → 179.2 | 35.6 → 28.1 | 130.3 → 58.8 | 3.0 → 2.1 | 10 → 4 |
| People | 40 → 26 | 522.4 → 390.6 | 226.3 → 179.2 | 35.6 → 28.1 | 172.0 → 119.3 | 14.6 → 14.6 | 16 → 10 |
| Networks | 45 → 30 | 578.8 → 410.9 | 226.3 → 179.2 | 35.6 → 28.1 | 229.3 → 154.2 | 13.8 → 0.0 | 10 → 7 |
| Transfers | 54 → 40 | 700.5 → 442.8 | 226.3 → 179.2 | 35.6 → 28.1 | 351.0 → 172.4 | 13.8 → 13.8 | 10 → 4 |
| Helpers | 32 → 18 | 416.7 → 305.2 | 226.3 → 179.2 | 35.6 → 28.1 | 67.2 → 34.8 | 13.8 → 13.8 | 10 → 4 |

| View | Ready ms | LCP ms | CLS | Font starts ms | Main ms | Script ms |
|---|---:|---:|---:|---:|---:|---:|
| Home | 974 → 796 | 1536 → 688 | 0.000 → 0.000 | 240 → 88 | 670 → 369 | 168 → 97 |
| Treasuries | 1118 → 761 | 1252 → 900 | 1.000 → 0.000 | 240 → 89 | 456 → 275 | 130 → 76 |
| Open one | 1004 → 568 | 1144 → 796 | 0.088 → 0.000 | 238 → 87 | 370 → 214 | 121 → 65 |
| Challenge | 964 → 888 | 1428 → 1184 | 1.000 → 0.000 | 238 → 88 | 569 → 475 | 141 → 102 |
| Docs | 1015 → 896 | 1036 → 904 | 1.000 → 0.000 | 235 → 88 | 329 → 212 | 93 → 63 |
| Terms | 988 → 893 | 996 → 900 | 1.000 → 0.000 | 238 → 87 | 298 → 189 | 98 → 61 |
| Make a payment link | 1023 → 907 | 1444 → 1344 | 0.636 → 0.000 | 237 → 90 | 383 → 276 | 119 → 76 |
| Checkout | 994 → 894 | 1300 → 904 | 0.109 → 0.000 | 240 → 89 | 389 → 275 | 113 → 77 |
| Overview | 964 → 889 | 1092 → 944 | 1.184 → 0.000 | 238 → 90 | 501 → 442 | 161 → 140 |
| Payouts | 1002 → 900 | 1088 → 920 | 0.881 → 0.000 | 244 → 88 | 432 → 345 | 146 → 116 |
| Activity | 1149 → 879 | 1212 → 928 | 1.000 → 0.000 | 235 → 90 | 458 → 392 | 145 → 126 |
| Example activity | 1000 → 901 | 1132 → 924 | 0.722 → 0.000 | 236 → 89 | 386 → 315 | 135 → 111 |
| People | 959 → 880 | 1244 → 1092 | 1.169 → 0.000 | 238 → 87 | 455 → 406 | 146 → 130 |
| Networks | 971 → 922 | 1352 → 1136 | 0.766 → 0.000 | 238 → 90 | 482 → 389 | 147 → 100 |
| Transfers | 1083 → 948 | 1164 → 924 | 1.046 → 0.000 | 236 → 88 | 510 → 464 | 161 → 142 |
| Helpers | 1412 → 1211 | 1008 → 920 | 0.367 → 0.000 | 239 → 90 | 380 → 342 | 121 → 106 |

Compared with `landing-fixes`, all 32 median ready times fell. LCP fell
in 31 of the 32 cases. On desktop, Open one went from 1,264 to 1,484 ms.
On the phone, Helpers used 106 ms of script time, up from 102 ms.

<details>
<summary>Direct visits before the motion work, for comparison</summary>

Desktop at `aa5129d`

| View | All kB | Ready ms | LCP ms | CLS | Main ms | Script ms |
|---|---:|---:|---:|---:|---:|---:|
| Home | 625.1 | 1534 | 1640 | 0.008 | 577 | 162 |
| Treasuries | 433.3 | 1245 | 2112 | 0.044 | 431 | 138 |
| Open one | 433.3 | 1159 | 1264 | 0.000 | 355 | 140 |
| Challenge | 726.3 | 1420 | 1796 | 0.282 | 499 | 158 |
| Docs | 585.1 | 1223 | 1528 | 0.299 | 335 | 97 |
| Terms | 497.9 | 1287 | 1548 | 0.602 | 345 | 109 |
| Make a payment link | 572.3 | 1258 | 1472 | 0.000 | 394 | 129 |
| Checkout | 559.0 | 1256 | 1360 | 0.001 | 424 | 147 |
| Overview | 639.6 | 1195 | 1628 | 0.119 | 462 | 161 |
| Payouts | 427.6 | 1151 | 1336 | 0.134 | 399 | 146 |
| Activity | 560.5 | 1400 | 1564 | 0.235 | 421 | 158 |
| Example activity | 446.8 | 1247 | 1432 | 0.058 | 344 | 131 |
| People | 520.4 | 1304 | 1616 | 0.491 | 437 | 153 |
| Networks | 576.8 | 1281 | 1436 | 0.000 | 434 | 158 |
| Transfers | 698.6 | 1384 | 1780 | 0.425 | 484 | 164 |
| Helpers | 414.7 | 1464 | 1572 | 0.000 | 357 | 123 |

Phone at `aa5129d`

| View | All kB | Ready ms | LCP ms | CLS | Main ms | Script ms |
|---|---:|---:|---:|---:|---:|---:|
| Home | 625.1 | 1121 | 1180 | 0.011 | 705 | 163 |
| Treasuries | 433.3 | 1029 | 1148 | 1.000 | 395 | 117 |
| Open one | 433.3 | 998 | 1128 | 0.764 | 322 | 112 |
| Challenge | 726.3 | 984 | 1396 | 1.000 | 544 | 146 |
| Docs | 585.1 | 1018 | 1028 | 1.001 | 328 | 89 |
| Terms | 470.4 | 947 | 1328 | 1.025 | 305 | 94 |
| Make a payment link | 572.3 | 1083 | 1428 | 1.000 | 404 | 122 |
| Checkout | 559.0 | 1029 | 1384 | 0.131 | 388 | 114 |
| Overview | 639.6 | 983 | 1476 | 1.304 | 480 | 145 |
| Payouts | 427.6 | 1027 | 1124 | 1.571 | 399 | 140 |
| Activity | 560.5 | 988 | 1136 | 1.113 | 430 | 142 |
| Example activity | 467.0 | 953 | 1048 | 1.087 | 350 | 118 |
| People | 520.4 | 953 | 1228 | 1.170 | 432 | 151 |
| Networks | 576.8 | 960 | 1296 | 1.000 | 421 | 130 |
| Transfers | 698.6 | 1048 | 1184 | 1.431 | 485 | 142 |
| Helpers | 414.7 | 1324 | 968 | 0.816 | 350 | 102 |

</details>

#### One more pass on the network tabs

An earlier comparison exposed a shift on Helpers when the budget cards
and table arrived at different times. The layout changed between flex
and grid and moved the footer. It now keeps a grid and reserves space
for the budgets and the first page of results. On Transfers, the two
panels above the graph now reserve room for their replies.

These are five further paired runs of those two views, from the previous
optimized build (`7612e1d`) to the final one (`a1d435b`). They isolate
the last round of layout and dialog styling. They use the same settings
as the cold visits above.

| View | Ready ms | LCP ms | CLS | Transferred kB | Main ms |
|---|---:|---:|---:|---:|---:|
| Transfers, desktop | 1015 → 1041 | 1356 → 1392 | 0.000 → 0.000 | 396.4 → 396.6 | 428 → 432 |
| Helpers, desktop | 1255 → 1270 | 912 → 912 | 0.000 → 0.000 | 305.0 → 305.2 | 357 → 359 |
| Transfers, phone | 937 → 929 | 924 → 936 | 0.023 → 0.000 | 442.6 → 442.8 | 446 → 453 |
| Helpers, phone | 1208 → 1208 | 888 → 908 | 0.103 → 0.000 | 305.0 → 305.2 | 331 → 330 |

On the phone, the median CLS decreased on both views. At three decimal
places, both desktop pairs were 0.000. Desktop Helpers was sensitive to
the arrival order of the budget and the history. The first set of five
runs had a median CLS of 0.028 before this change. Across the extra
desktop Helpers runs, the maximum went from 0.0668 to 0.0002. Reserving
the room added about 0.2 kB per visit. On desktop, ready times went up by
15–26 ms. LCP rose by 36 ms on Transfers and stayed the same on Helpers.
On the phone, Transfers was ready 8 ms sooner and Helpers was unchanged.
LCP rose by 12–20 ms on the phone.

### Clicks and taps

One guest follows the rows in order. The script waits 3.4 seconds on Home
for the example balances. Desktop hovers for 180 ms before clicking. The
phone taps without hovering. Timing starts at the click event and ends one
frame after the destination first has a layout. This excludes scrolling to the
control and hover time. Animation completion and the browser's INP
metric are outside this test.

The motion build fetched every route at idle. The new one keeps Treasuries
and Open one in the entry bundle. Other pages start loading on hover,
focus or pointer down. A page whose import has finished can render on the
first click without showing the loading screen.

For each run we summed the 15 unrounded intervals from click to content
and took the median of the five sums. This leaves out the test's
deliberate pauses.

| Total wait across the 15 actions | Start | Motion | Site performance |
|---|---:|---:|---:|
| Desktop | 3,391 ms | 4,051 ms | 1,601 ms |
| Phone | 2,238 ms | 2,354 ms | 1,496 ms |

Motion alone added 660 ms on desktop and 116 ms on the phone. Relative to
the motion build, the final wait fell 60.5% on desktop and 36.4% on the phone.
Of the 15 desktop actions, 14 had a shorter median wait. The network
dialog took longer to appear, 47 → 84 ms. The five samples for that
dialog ranged from 46 to 136 ms before and 74 to 85 ms after. Of the
phone taps, 12 were faster. Transfers stayed at 81 ms. Networks went
from 76 to 80 ms and Table from 29 to 33 ms.

**Milliseconds to content**

| Action | Desktop start | Motion | Final | Phone start | Motion | Final |
|---|---:|---:|---:|---:|---:|---:|
| Open app | 442 | 493 | 105 | 373 | 371 | 59 |
| Open one | 385 | 408 | 154 | 367 | 370 | 70 |
| Challenge | 511 | 566 | 185 | 397 | 398 | 386 |
| On record | 102 | 154 | 69 | 47 | 75 | 49 |
| All treasuries | 164 | 199 | 89 | 58 | 67 | 54 |
| Overview | 472 | 502 | 150 | 403 | 386 | 240 |
| Payouts | 147 | 175 | 98 | 68 | 71 | 61 |
| Activity | 184 | 245 | 97 | 78 | 85 | 68 |
| People | 199 | 270 | 154 | 86 | 105 | 83 |
| Networks | 216 | 253 | 103 | 78 | 76 | 80 |
| Transfers | 171 | 216 | 122 | 60 | 81 | 81 |
| Table | 94 | 95 | 60 | 30 | 29 | 33 |
| Helpers | 191 | 182 | 69 | 56 | 65 | 52 |
| Back to balances | 190 | 230 | 86 | 77 | 73 | 70 |
| Open a network | 57 | 47 | 84 | 64 | 97 | 96 |

**Frames per second over the first 500 ms of the new view**

The counter starts when the destination first has a layout. It counts
animation-frame intervals, including any time left after a short transition.
The fixed rail and large panels tint the sky directly. Moving the glass
no longer blurs the sky behind each of them. Folder papers and floating
phone tabs still use blur. A dialog frosts only one layer. On desktop that
is the window, with a dark blue gradient behind it. The phone keeps its
frosted backdrop. When a network window opens, the hover animation behind
it ends immediately.

| Action | Desktop start | Motion | Final | Phone start | Motion | Final |
|---|---:|---:|---:|---:|---:|---:|
| Open app | 25.2 | 20.0 | 26.3 | 58.1 | 58.0 | 58.0 |
| Open one | 29.0 | 26.3 | 29.0 | 58.0 | 58.0 | 58.1 |
| Challenge | 14.0 | 12.0 | 16.9 | 38.0 | 36.0 | 56.0 |
| On record | 22.0 | 14.5 | 40.0 | 58.0 | 54.0 | 58.0 |
| All treasuries | 22.5 | 19.4 | 26.0 | 60.0 | 58.1 | 60.0 |
| Overview | 19.4 | 16.0 | 27.1 | 54.0 | 56.0 | 56.1 |
| Payouts | 17.1 | 14.0 | 36.0 | 56.0 | 52.0 | 60.0 |
| Activity | 15.5 | 10.6 | 29.0 | 52.0 | 42.0 | 58.0 |
| People | 12.0 | 11.2 | 32.9 | 52.0 | 48.0 | 56.0 |
| Networks | 24.4 | 19.4 | 32.0 | 58.0 | 58.0 | 54.0 |
| Transfers | 15.0 | 12.7 | 34.0 | 52.0 | 50.3 | 58.0 |
| Table | 25.2 | 17.4 | 56.1 | 60.0 | 58.1 | 60.0 |
| Helpers | 16.0 | 15.0 | 50.0 | 60.0 | 52.3 | 60.0 |
| Back to balances | 29.0 | 18.2 | 38.0 | 58.0 | 58.0 | 58.0 |
| Open a network | 11.7 | 13.7 | 29.0 | 22.5 | 31.0 | 42.0 |

All 15 desktop frame rates increased relative to `motion`. The network
dialog went from 13.7 to 29.0 fps despite its longer initial wait. In the
earlier optimized build (`7612e1d`), with the full-screen blur, the same
test measured 15.0 fps and 106 ms. On the phone, 12 frame rates increased.
Open app and Back to balances held steady. Networks fell from 58.0 to
54.0 fps.

### A page left open

[Idle test](../web/bench/idle.mjs), desktop, with no frame counter. Wait
2.5 seconds after the view appears and sample 6.3 seconds, long enough for
one regular six-second refresh. The last column counts calls in that
interval. Browser time adds all Chromium processes. Main and style are
subsets. Rates in ms/s are rounded to one decimal place.

The 46 specks used to drift indefinitely. Their entrance now ends after
1.8 seconds at most. Dust uses a transform relative to its own layer and
the beam is anchored to the top so they stay out of layout as content
arrives. The footer arrives with the requested view. The cold CLS columns
show the effect while the pages fill in.

Across all 11 views, median browser CPU fell by 95.9–99.0%. On Overview,
Payouts and Activity the read count stayed at two. The next 30-second
folder refresh falls outside this interval. A displayed 0.0 means the
sample rounded to zero at this precision.

| View | Browser ms/s | Main ms/s | Style + layout ms/s | Reads in 6.3 s |
|---|---:|---:|---:|---:|
| Home | 158.6 → 1.6 | 19.5 → 0.1 | 7.5 → 0.0 | 2 → 0 |
| Treasuries | 149.2 → 3.2 | 8.3 → 0.8 | 3.0 → 0.0 | 2 → 1 |
| Open one | 130.1 → 4.8 | 8.0 → 1.1 | 3.0 → 0.0 | 2 → 1 |
| Challenge | 150.7 → 4.8 | 8.6 → 1.5 | 3.0 → 0.0 | 2 → 1 |
| Docs | 80.9 → 1.6 | 7.7 → 0.1 | 2.9 → 0.0 | 2 → 0 |
| Checkout | 133.2 → 3.2 | 7.7 → 0.7 | 2.8 → 0.0 | 2 → 1 |
| Overview | 180.8 → 6.3 | 9.3 → 2.6 | 3.0 → 0.0 | 2 → 2 |
| Payouts | 247.4 → 6.3 | 9.6 → 1.9 | 2.9 → 0.0 | 2 → 2 |
| Activity | 274.4 → 6.3 | 8.5 → 1.3 | 3.0 → 0.1 | 2 → 2 |
| Networks | 117.4 → 4.8 | 9.4 → 1.1 | 3.4 → 0.0 | 2 → 1 |
| Network dialog | 366.3 → 4.8 | 9.1 → 1.4 | 2.9 → 0.0 | 2 → 1 |

### Reads along one visit

[Feed check](../web/bench/feeds.mjs), desktop at rest with reduced motion.
This is a count for a scripted trip. A controlled clock advances while the
page is hidden, after switching from Activity to People, and on Docs.
“All” also includes health checks. A simulation reads a page or its labels.
The other columns count event pages, on-chain balances and block heights.

| Stop | All | Simulations | Events | Balances | Block numbers |
|---|---:|---:|---:|---:|---:|
| Home | 14 → 3 | 6 → 3 | 1 → 0 | 6 → 0 | 0 → 0 |
| Orrery | 0 → 10 | 0 → 2 | 0 → 1 | 0 → 6 | 0 → 0 |
| Back up | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Hidden 35 s | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Visible again | 8 → 3 | 1 → 3 | 1 → 0 | 6 → 0 | 0 → 0 |
| Networks | 8 → 7 | 1 → 1 | 1 → 0 | 6 → 6 | 0 → 0 |
| Transfers | 0 → 1 | 0 → 0 | 0 → 1 | 0 → 0 | 0 → 0 |
| Helpers | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Networks again | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Live activity | 6 → 6 | 0 → 0 | 0 → 0 | 0 → 0 | 6 → 6 |
| Live people | 6 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 6 → 0 |
| Live people after 31 s | 14 → 8 | 1 → 1 | 1 → 1 | 6 → 0 | 6 → 6 |
| Checkout | 14 → 7 | 1 → 1 | 1 → 0 | 6 → 0 | 6 → 6 |
| Example people | 4 → 1 | 2 → 1 | 1 → 0 | 0 → 0 | 0 → 0 |
| Example activity | 6 → 3 | 0 → 1 | 0 → 1 | 0 → 0 | 6 → 0 |
| Docs | 8 → 0 | 1 → 0 | 1 → 0 | 6 → 0 | 0 → 0 |
| Docs after 35 s | 8 → 0 | 1 → 0 | 1 → 0 | 6 → 0 | 0 → 0 |

The trip went from **96 to 49 remote calls**. Loading Home alone went
from 14 to 3. Scrolling to the orrery then made 10 calls, up from zero
at that point because the previous build had made them at the top. The
combined count at the orrery was 14 → 13. Moving from Activity to People
on Comet Club saved six duplicate block checks. All six ran again after
31 seconds and also on entering checkout. Both builds made zero calls
during the simulated time in a hidden tab.

The landing page's folders share each treasury's reading. Within 560 px
of the orrery, the browser also asks for the balances it shows. The laws
use history for their proof links. A direct treasury link starts the data
its tab needs alongside the page code. The feed can stop events or balances
independently and keeps each reading's original refresh deadline across
tab changes. A completed payment scan can serve both Activity and People
for up to 30 seconds. Checkout still checks all six chains on entry.

### One gesture and a longer history

[Work test](../web/bench/work.mjs), desktop. The slide button moves its
arrow by transform over the same distance. Chromium counted layouts over
380 ms of the 420 ms gesture. The arrow finished within two pixels of the
same inset. After five viewport resizes, a mutation observer counted writes
to the resting coin's SVG line for 60 frame intervals. It repeated the
count while the visitor held a drag still with reduced motion enabled.

The orrery keeps one pending frame through resize and input and only writes
the line when it changes. Between input events a reduced-motion scene can
rest. The coin still gets a frame on release. The orrery pauses when it is more
than 100 px outside the viewport. The finale pauses when out of view.

The history test uses reduced motion and 7,450 synthetic events. We made 50
copies of the 149 archived events with distinct event and transaction IDs.
The archive is loaded and decoded before timing the tabs. The JS figures
measure the change in Chromium's script time for each operation.

We ran the same comparison twice. An unrelated build was using CPU during
the first set of five pairs, so we repeated all five pairs after it ended.
Each column compares `motion` with `site-performance` under the stated load.

| Operation | Quieter host | During another build |
|---|---:|---:|
| Layouts during the slide | 16 → 1 | 11 → 1 |
| SVG writes at rest after resizing | 305 → 0 | 305 → 0 |
| SVG writes during a stationary drag, reduced motion | 305 → 0 | 305 → 0 |
| Overview, JS ms | 47.7 → 23.5 | 74.8 → 35.0 |
| Activity, JS ms | 146.7 → 25.2 | 138.8 → 32.3 |
| Full Activity CSV, JS ms | 25.4 → 49.0 | 46.0 → 83.6 |
| Transfers, JS ms | 64.1 → 40.4 | 65.9 → 51.9 |
| Switch graph to balances, JS ms | 14.6 → 22.2 | 7.0 → 35.2 |
| Return to Helpers, JS ms | 15.5 → 12.2 | 22.6 → 16.5 |

Overview formats its latest four rows and Activity starts with 14. Both
classify events before formatting them. History only indexes transactions
that can suppress a duplicate line. The graph computes the view being
shown. That moves some work to the click. On the quieter host, exporting
all rows used 23.6 ms more script time and switching to the balance graph
used 7.6 ms more. The corresponding increases under load were 37.6 and
28.2 ms. All five CSV downloads, including each filter, matched byte for
byte between builds in every run.

### Landing page with the new motion

[Landing test](../web/bench/landing.mjs). Each section settles for 1.2
seconds, then a frame counter runs for four seconds. The last two rows
scroll at constant speed for four seconds. CPU/frame is milliseconds of
browser CPU per frame interval. Browser, main, script and style are ms/s.
Even still sections have the overhead of a frame counter here. See the
idle test above for a page with no counter. A displayed zero can be a
small value rounded down.

Scrolling the full page on desktop rose from 36.1 to 46.2 fps with 39 → 30
ms of CPU per frame. On the phone the rate stayed at 60.2 fps, with 11 → 9
ms per frame. Across the seven sections the browser used less CPU per
second on each screen. Script time rose during both scrolls, including
13 → 15 ms/s for the full page on desktop and 15 → 17 on the phone.
The final scene on desktop and two still scenes on the phone were down
0.1 fps. Rates this close to 60 were effectively unchanged.

Desktop, 1920 × 960

| Section | fps | CPU/frame | Browser | Main | Script | Style + layout |
|---|---:|---:|---:|---:|---:|---:|
| hero, still | 56.3 → 60.4 | 4 → 0 | 227 → 27 | 54 → 11 | 2 → 1 | 21 → 0 |
| roles, still | 60.1 → 60.1 | 3 → 0 | 162 → 27 | 58 → 11 | 2 → 1 | 23 → 0 |
| orrery, still | 47.2 → 58.2 | 27 → 14 | 1254 → 801 | 193 → 132 | 8 → 8 | 53 → 31 |
| laws, still | 55.8 → 57.7 | 5 → 2 | 296 → 117 | 58 → 14 | 1 → 1 | 22 → 0 |
| finale, still | 60.2 → 60.1 | 4 → 3 | 215 → 160 | 70 → 32 | 2 → 2 | 27 → 8 |
| laws, scrolled | 36.3 → 46.4 | 37 → 27 | 1331 → 1246 | 165 → 134 | 15 → 21 | 39 → 25 |
| whole page, scrolled | 36.1 → 46.2 | 39 → 30 | 1420 → 1362 | 176 → 130 | 13 → 15 | 42 → 28 |

Phone, 390 × 844 at 3×

| Section | fps | CPU/frame | Browser | Main | Script | Style + layout |
|---|---:|---:|---:|---:|---:|---:|
| hero, still | 60.1 → 60.4 | 2 → 0 | 127 → 27 | 58 → 11 | 2 → 1 | 23 → 0 |
| roles, still | 60.1 → 60.1 | 2 → 0 | 117 → 27 | 59 → 11 | 2 → 1 | 23 → 0 |
| orrery, still | 60.2 → 60.1 | 9 → 5 | 552 → 282 | 244 → 104 | 11 → 8 | 50 → 27 |
| laws, still | 60.2 → 60.1 | 2 → 0 | 117 → 30 | 56 → 13 | 2 → 2 | 22 → 0 |
| finale, still | 60.1 → 60.1 | 2 → 2 | 150 → 97 | 60 → 29 | 2 → 2 | 23 → 7 |
| laws, scrolled | 59.6 → 59.9 | 13 → 9 | 758 → 566 | 252 → 176 | 20 → 23 | 64 → 51 |
| whole page, scrolled | 60.2 → 60.2 | 11 → 9 | 692 → 549 | 185 → 129 | 15 → 17 | 60 → 32 |

### What stayed the same

The [content check](../web/bench/compare.mjs) visited 41 screens on each
build at 1440 and 390 px with the same clock and replay. Titles, main
content, open dialogs and all 449 links in that content matched on each
screen size after normalizing the preview host and the site test count
(44 → 47). This includes the 12 Docs chapters, recorded challenges,
payment links and both example and live treasury views.

We also [checked navigation](../web/bench/motion.mjs) at 1440, 390 and
320 px with motion on and with reduced motion. The six cases passed on
Chromium and, with the same checks adapted for Playwright's Firefox and
WebKit launchers, on those engines too. Firefox used a touch viewport
without mobile emulation. The checks hold back the entry script and a
chapter to see both loading screens. They cover focus after navigation,
the dialog's return to its opener, a scrollbar that leaves the full page width,
the example folders and keyboard activation after dragging the coin.

### Repeating the comparison

Build each revision in its own checkout. In each `web/` directory run
`npm ci`, then `VITE_DATA=chain npm run build`. Serve each build with
`PORT=5181 npm run preview`, using a different port per checkout. In the
final checkout's `web/` directory use the same installed Playwright and
the same snapshot for every build.

```sh
export PLAYWRIGHT=/path/to/node_modules/playwright
export SNAPSHOT="$PWD/bench/reads-6387559.json"
export RUNS=5
start=http://127.0.0.1:5181/
motion=http://127.0.0.1:5182/
site=http://127.0.0.1:5183/
node bench/site.mjs "$start" "$motion" "$site"
PHONE=1 node bench/site.mjs "$start" "$motion" "$site"
node bench/interact.mjs "$start" "$motion" "$site"
PHONE=1 node bench/interact.mjs "$start" "$motion" "$site"
node bench/idle.mjs "$motion" "$site"
node bench/landing.mjs "$motion" 5 "$site"
PHONE=1 node bench/landing.mjs "$motion" 5 "$site"
node bench/work.mjs "$motion" "$site"
node bench/feeds.mjs "$motion" "$site"
node bench/compare.mjs "$motion" "$site"
node bench/motion.mjs "$site"
```

For the file sizes, pass the three build directories to
`node bench/size.mjs` in the same order. It defaults to the local `dist`.
Its last row also measures the evidence module separately. In the two
older branches, the recordings were in the entry JavaScript instead.

For the additional network tab comparison, serve `7612e1d` on port
5184. Repeat the two `site.mjs` commands with `VIEWS=transfers,helpers`
and just the URLs of that build and the final build.

Run one measurement at a time. To compare later deployments or newer
archives, set `SNAPSHOT` to a fresh file path outside the site. The first
comparison captures the public reads and subsequent commands reuse them.
To repeat the earlier landing test with live testnet data, leave
`SNAPSHOT` unset.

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

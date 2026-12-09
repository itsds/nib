# Soak test, 240 minutes

Run on 2026-12-09T04:25:35.409Z to 2026-12-09T06:27:13.602Z with the E2E build (MockEngine, no API calls). PLAN task 5.2; `tests/long/soak.spec.ts`.

> **Stopped at minute 122 of 240, not by a failure.** The cloud machine that ran it restarted after the minute-122 sample. An earlier run on that machine was lost the same way at about 3.5 hours, before the soak wrote its report at every sample. Every sample up to minute 122 met every limit. `storage.session` stops growing at 958.9 KB: that is the check cache full at its 1,000 entries (`CACHE_ENTRIES`). `storage.local` grows with the dismissals (one every fourth round), which are capped at 5,000 (`MAX_DISMISSED`) and expire after 30 days. The heaps still grow slowly at the end (the Gmail-like tab about 0.04 MB per 10 minutes); at that rate the 4-hour mark would be near 2 MB, but only the full run can show it. The full 4-hour run is still open (PLAN 5.2).

**In progress: 122 of 240 minutes so far, result not final.** The report is written again at every sample, so a run that was stopped leaves the last one. Worst heap growth over the first sample after warm-up: Gmail-like tab 1.51 MB, chat tab 1.11 MB, service worker 0.68 MB (limit 5 MB each). Compose-window counters left over: 0. Chat counters that drifted: 0. Samples with a closed field still in memory: 0. Errors logged: 0.

Rounds: 542 (email and chat each). Keys typed: 29590. Accepted from a card: 272 (136 undone with Ctrl+Z). Dismissed: 136. Rewritten with Replace: 135. Fix all: 135. Messages sent: 542. Compose windows opened and closed: 543.

| Minute | Rounds | Gmail heap | Chat heap | Worker heap | DOM nodes | Listeners | storage.local | storage.session | Gmail counters | Chat counters | Retained | Handler p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0.5 | 3 | 4.22 MB | 3.29 MB | 2.20 MB | 74 | 45 | 3.0 KB | 13.7 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 10.6 | 50 | 5.03 MB | 3.73 MB | 2.45 MB | 76 | 45 | 22.3 KB | 200.1 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 20.7 | 97 | 5.20 MB | 3.92 MB | 2.33 MB | 76 | 45 | 35.2 KB | 279.2 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 30.8 | 143 | 5.30 MB | 3.98 MB | 2.41 MB | 74 | 45 | 36.1 KB | 357.0 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 40.9 | 189 | 5.37 MB | 4.06 MB | 2.54 MB | 76 | 45 | 36.9 KB | 434.4 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 51.0 | 235 | 5.41 MB | 4.11 MB | 2.60 MB | 74 | 45 | 37.8 KB | 512.2 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 61.1 | 281 | 5.47 MB | 4.18 MB | 2.66 MB | 76 | 45 | 38.7 KB | 589.7 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 71.2 | 327 | 5.52 MB | 4.22 MB | 2.71 MB | 74 | 45 | 39.6 KB | 667.5 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 81.4 | 373 | 5.58 MB | 4.26 MB | 2.76 MB | 76 | 45 | 40.5 KB | 744.9 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 91.4 | 418 | 5.62 MB | 4.29 MB | 2.79 MB | 76 | 45 | 41.3 KB | 821.1 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 101.4 | 461 | 5.65 MB | 4.34 MB | 2.83 MB | 76 | 45 | 42.1 KB | 893.4 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 111.5 | 502 | 5.69 MB | 4.36 MB | 2.85 MB | 76 | 45 | 42.9 KB | 958.9 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |
| 121.6 | 542 | 5.73 MB | 4.40 MB | 2.88 MB | 76 | 45 | 43.7 KB | 958.9 KB | 0/0/0/0 | 1/3/1/1 | 0/0 | 0.10 ms |

Counters are live fields / observers and listeners still watching / adapters / underlines. Retained is the destroyed adapters (closed fields) still in memory after garbage collection, Gmail-like / chat. DOM nodes and listeners are for the whole renderer of the Gmail-like tab, after garbage collection. Handler p95 is Nib's input and change handlers in both tabs since the sample before (budget 2 ms).

Settings: SOAK_MINUTES=240, SOAK_SAMPLE_MINUTES=10, SOAK_KEY_DELAY=150 ms; mock check delay 150 ms.

# Performance baseline 2026-11-25

- Conditions: commit `f58fbde161`, MacBookAir10,1 Apple M1 8 GB, macOS 27.3, headless Chrome/158.0.0.0, AC Power, load 22.05/17.15/11.96, other busy processes: node 45.7%, Claude 15.7%, ScreenTimeSettingsAgent 13.2%, airportd 11.2% (per case in the JSON); 2.6 min.
- Measured: 4 scenes (`perf/baseline-plan.json`: each looks one way for 3 s, then the other way for 3 s), 1280x720, quality high, ray tracing off and on, 1 run per case.
- Frame p50 / GPU p50 / CPU p50 ms, RT off: .
- Same, RT on: sandbox-start 30.4/30.6/7.4, stress-start 117/120/4.2, stress-forest 85.3/81.0/5.6, stress-lake 94.4/101/5.2.
- Most expensive: GPU rtTrace 78.98 ms (stress-start, RT on); GPU main 20.65 ms (stress-forest, RT on); GPU rtDenoise 10.54 ms (stress-start, RT on); GPU shadows 7.41 ms (stress-lake, RT on); GPU reflection 6.89 ms (stress-lake, RT on); CPU render.collectVisible 3.93 ms (stress-forest, RT on).
- Bound: 4 GPU of 4 cases (vsync: GPU and CPU both fit 16.7 ms; headless Chrome caps frames at 60 Hz, so GPU ms is the cost to compare).
- GPU ms added by ray tracing: .
- Dev load, ready / settled s (first load of each scene in one browser): sandbox-start 30.2/46.0, stress-start 5.0/7.6, stress-forest 5.2/6.7, stress-lake 5.1/6.5.
- Compare after a change: `node cli/motor.mjs baseline --out perf/baseline-<date>.json --compare perf/baseline-2026-11-25.json`, or `baseline diff <before.json> <after.json>`.

## Against perf/baseline-2026-11-25.json (1528f1e019)

4 cases matched. Geometric mean change: frame p50 38.5%, frame p95 65.2%, GPU p50 44.5%, CPU p50 -29%.

| Case | GPU p50 ms | CPU p50 ms | Frame p95 ms | Draws |
|---|---|---|---|---|
| stress-start 1280x720 high rt-on | 75.49 → 120 (+59.3%) | 18.60 → 4.20 (-77.4%) | 84.70 → 138 (+62.3%) | 698 → 697 (-0.1%) |
| stress-forest 1280x720 high rt-on | 61.88 → 81.05 (+31%) | 9.70 → 5.60 (-42.3%) | 65.00 → 106 (+62.3%) | 666 → 621 (-6.8%) |
| sandbox-start 1280x720 high rt-on | 15.77 → 30.62 (+94.2%) | 2.30 → 7.40 (+221.7%) | 20.90 → 49.30 (+135.9%) | 363 → 363 (0%) |
| stress-lake 1280x720 high rt-on | 93.92 → 101 (+7.7%) | 8.60 → 5.20 (-39.5%) | 109 → 131 (+19.7%) | 631 → 533 (-15.5%) |

## Same conditions, before and after (RT part 1)

The machine was busy (frame times about twice the morning's for unchanged code), so the change was also measured back to back against `c66890c` without it, ray tracing on: GPU p50 stress-start 167 → 120 (-28%), stress-forest 116 → 81 (-30%), stress-lake 153 → 101 (-34%), sandbox-start 50 → 31 (-38%); CPU p50 stress-start 10.9 → 4.2. In one quiet A/B on stress start (high), the rtTrace pass went 35.9 → 27.4 ms and the ray world's per-frame CPU update 3.1 → 0.2 ms. Same rays, same picture (sandbox start identical; stress forest differs from run to run by the same amount with or without the change).

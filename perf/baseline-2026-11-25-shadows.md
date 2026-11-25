# Performance baseline 2026-11-25

- Conditions: commit `01c6277ff8`, MacBookAir10,1 Apple M1 8 GB, macOS 27.3, headless Chrome/158.0.0.0, AC Power, load 4.61/9.36/9.66, other busy processes: calaccessd 74.6%, photolibraryd 65.2%, dataaccessd 37.3%, photoanalysisd 28.5% (per case in the JSON); 5 min.
- Measured: 7 scenes (`perf/baseline-plan.json`: each looks one way for 3 s, then the other way for 3 s), 1280x720, quality high, ray tracing off and on, 1 run per case.
- Frame p50 / GPU p50 / CPU p50 ms, RT off: sandbox-start 18.6/18.2/2.5, sandbox-gallery 47.2/46.8/3.1, stress-start 42.4/41.8/4.6, stress-forest 55.9/55.0/7.0, stress-lake 32.1/30.3/5.5, bigworld-start 16.6/13.7/2.1, chair-room-night 24.2/24.1/1.5.
- Same, RT on: .
- Most expensive: GPU main 25.25 ms (stress-forest); GPU shadows 18.71 ms (stress-start); GPU giTrace 7.56 ms (stress-start); GPU transparent 6.31 ms (sandbox-gallery); GPU sceneColor 4.20 ms (sandbox-gallery); GPU reflection 4.18 ms (stress-lake).
- Bound: 6 GPU, 1 vsync of 7 cases (vsync: GPU and CPU both fit 16.7 ms; headless Chrome caps frames at 60 Hz, so GPU ms is the cost to compare).
- GPU ms added by ray tracing: .
- Dev load, ready / settled s (first load of each scene in one browser): sandbox-start 19.5/29.0, sandbox-gallery 7.8/15.3, stress-start 2.9/9.8, stress-forest 2.6/5.4, stress-lake 2.5/6.5, bigworld-start 6.5/7.3, chair-room-night 0.1/16.1.
- Compare after a change: `node cli/motor.mjs baseline --out perf/baseline-<date>.json --compare perf/baseline-2026-11-25.json`, or `baseline diff <before.json> <after.json>`.

## Against perf/baseline-2026-11-25.json (1528f1e019)

7 cases matched. Geometric mean change: frame p50 67.7%, frame p95 77.9%, GPU p50 113.7%, CPU p50 38.6%.

| Case | GPU p50 ms | CPU p50 ms | Frame p95 ms | Draws |
|---|---|---|---|---|
| sandbox-gallery 1280x720 high rt-off | 8.91 → 46.83 (+425.6%) | 2.30 → 3.10 (+34.8%) | 28.00 → 127 (+352.5%) | 396 → 311 (-21.5%) |
| stress-forest 1280x720 high rt-off | 17.65 → 55.00 (+211.6%) | 4.20 → 7.00 (+66.7%) | 24.30 → 79.50 (+227.2%) | 358 → 400 (+11.7%) |
| stress-start 1280x720 high rt-off | 16.87 → 41.84 (+148%) | 3.40 → 4.60 (+35.3%) | 20.90 → 55.20 (+164.1%) | 452 → 432 (-4.4%) |
| stress-lake 1280x720 high rt-off | 18.47 → 30.25 (+63.8%) | 4.40 → 5.50 (+25%) | 35.80 → 41.70 (+16.5%) | 396 → 357 (-9.8%) |
| sandbox-start 1280x720 high rt-off | 9.81 → 18.22 (+85.7%) | 1.90 → 2.50 (+31.6%) | 17.50 → 23.00 (+31.4%) | 449 → 229 (-49%) |
| bigworld-start 1280x720 high rt-off | 7.70 → 13.69 (+77.8%) | 1.60 → 2.10 (+31.3%) | 17.40 → 17.50 (+0.6%) | 176 → 176 (0%) |
| chair-room-night 1280x720 high rt-off | 25.97 → 24.09 (-7.2%) | 1.00 → 1.50 (+50%) | 31.20 → 29.20 (-6.4%) | 18.00 → 18.00 (0%) |

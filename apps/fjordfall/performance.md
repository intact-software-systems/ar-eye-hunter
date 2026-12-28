# Fjordfall performance notes

## Island performance

Run the built game with one worker. Each test uses a new browser context. The timing tests write raw samples to `tmp/perf/fjordfall`. Copy samples you want to keep before running the same configuration again.

```sh
npx playwright test --config apps/fjordfall/islands.config.ts -g 'closing each preview'
npx playwright test --config apps/fjordfall/islands.config.ts -g 'island frames' --repeat-each=2 --max-failures=1
```

[Measurement code](../../tests/playwright/fjordfall/island-performance.ts) uses Archipelago seed 715, size 256, the same shore spawn, Automatic graphics and no input. Empty has no creations. Single has one trout. Dense adds 63 small Social swimmers. Edited adds 4,096 rock cells at depth four to Single. The timing starts at **Enter world** after import. First measures the first indexed WebGL draw submission in Play. Frame intervals use one submission per animation frame, skip the initial ten intervals and sample the next 60. GPU completion and display latency are unmeasured.

### Measured on the draft branch

Base 1be07b971f with the detached-preview fix and harness in this revision. Apple silicon, Node 26.15.0, Playwright 1.65.0, headless Chromium with SwiftShader for desktop and tablet, WebKit for phone. Ranges span two runs per row. All times are milliseconds.

| Profile | Island |   First | Median interval | 95th percentile interval | Peak sampled JS heap (MiB) |
| ------- | ------ | ------: | --------------: | -----------------------: | -------------------------: |
| Desktop | Empty  | 118–121 |            16.6 |                18.1–18.2 |                         30 |
| Desktop | Single |   15–16 |       16.6–16.7 |                18.3–18.4 |                         45 |
| Desktop | Dense  |      30 |       18.4–18.8 |                29.3–29.4 |                         61 |
| Desktop | Edited |      15 |       16.7–16.9 |                18.3–18.5 |                      36–43 |
| Tablet  | Empty  | 118–120 |       16.6–16.7 |                18.2–18.3 |                         30 |
| Tablet  | Single |   15–16 |       16.6–16.7 |                18.1–18.2 |                      28–32 |
| Tablet  | Dense  |   27–28 |       17.7–18.8 |                23.2–23.8 |                      61–65 |
| Tablet  | Edited |      13 |       16.6–16.7 |                17.9–18.3 |                         36 |
| Phone   | Empty  |       7 |               6 |                        7 |                unavailable |
| Phone   | Single |     8–9 |               6 |                        7 |                unavailable |
| Phone   | Dense  |      29 |               6 |                      7–8 |                unavailable |
| Phone   | Edited |    9–10 |               6 |                        7 |                unavailable |

**CPU and frame timing.** Dense increased the upper tail on Chromium. In a separate Node measurement of 300 fixed simulation steps after 60 warm-up steps, the 95th percentile rose from 0.05 ms for Single to 0.89–1.05 ms for Dense. The edited seabed had little effect in this sample. These timings cannot isolate terrain checks, school steering or rendering. Empty always ran first, so the cost of cold startup is confounded with scene content.

**Memory and disposal.** Chromium exposes coarse heap samples. WebKit did not report heap sizes. Five preview open/close cycles per profile verified context release on detached previews with a live workshop. Retained heap, GPU memory and long-term leak behaviour remain unmeasured.

**Next measurements.** Profile the dense scene on physical devices before changing simulation or rendering. Repeat Empty in a different running order to separate browser warm-up from scene setup.

### Depth shading follow-up

The first depth-colour implementation walked water columns even in procedurally generated terrain. Reading the generated height directly removed 4,222 buried-cell lookups in the deep test chunk. Edited columns still scan up to ten cells to respect player changes. The geometry test compares both routes for the same water depth.

On the same host, building and disposing 49 Archipelago chunks took a median of 67 ms with the scan and 54 ms with direct height lookup (ten runs each after three warm-ups). This measures terrain generation in Node. Frame delivery also includes GPU work, simulation and scheduling.

```sh
npx tsx -e "import {buildChunk} from './apps/fjordfall/src/scene/landscape/build-chunk.ts';import {createTerrain} from './apps/fjordfall/src/terrain/landscapes.ts'; const world=createTerrain('Archipelago',256,715);const samples=[];for(let run=0;run<13;run++){const t=performance.now();for(let x=-48;x<=48;x+=16)for(let z=-16;z<=80;z+=16){const chunk=buildChunk(world,{x,z});chunk.land.dispose();chunk.water?.dispose()}if(run>=3)samples.push(Math.round(performance.now()-t))} console.log(samples)"
```

In another 24 browser runs with depth shading enabled, the dense desktop 95th percentile frame interval measured 28.8–30.7 ms and the edited island measured 18.0–18.2 ms. The dense result overlaps the original measurements. The local chunk timing improvement does not establish an improvement in browser frame rate.

## Terrain corner lighting

Voxel terrain receives ambient occlusion when a chunk is built. Each exposed corner samples the two adjacent blocks and the diagonal just outside the face, including across an unloaded chunk boundary. Water admits light. Submerged surfaces retain their depth tint. Editing the terrain rebuilds the affected lighting without adding a rendering pass.

On this development machine, 49 detailed Archipelago chunks took 71.5 ms median process CPU time at `fdb7b99d4e` and 75.5 ms with corner lighting. The first implementation took 88 ms. Reusing face orientations and corner offsets reduced that cost. These measurements cover generation and disposal, not GPU frame times. Wall-clock timings varied under load.

To compare, run the same 49-chunk loop above with `starterTerrain('Archipelago')` from `terrain/starter-terrain.ts`. Alternate the old and new builders in each pair, reversing order on alternate pairs. Discard four warm-up pairs, then record twelve. Sum the user and system deltas from `process.cpuUsage()` per pass and divide by 1,000 for milliseconds.

## Island shadows

Choose **Worlds → Settings → Graphics quality → High** or **Ultra** to see the cabin roof shade the wall and the trout cast a moving shadow on the lagoon floor. Water receives shadows and lets sunlight reach the seabed. Low and Medium keep corner shading and depth colours without the shadow pass.

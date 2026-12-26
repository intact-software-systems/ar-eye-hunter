# Keeping room for play

The cold install fell from **1,979,060 to 1,918,974 gzip response bytes**.
That leaves 81,026 bytes below the 2,000,000-byte target for this build.
The same twelve GLBs install for offline play. The optional Alpine scenery
keeps its existing file and download policy.

## Decision

Group each vertex attribute together in the prepared GLB so gzip can see
repeated values. Nine [model selections](../../game-assets.json) opt in
with `separateVertexAttributes`. The [preparation pipeline](../../../../scripts/prepare-game-assets/README.md#check-the-output)
keeps the original layout for every selection that omits this switch.
The change requires no decoder, no rendering changes and no new cache rules.

| Response bodies                                   |  Original | Separate attributes | Saving |
| ------------------------------------------------- | --------: | ------------------: | -----: |
| Beacon, all four detail levels                    |   210,919 |             173,717 | 37,202 |
| Landmarks                                         |    80,949 |              70,651 | 10,298 |
| Other core models                                 |   115,020 |             102,415 | 12,605 |
| All core models                                   |   406,888 |             346,783 | 60,105 |
| Whole cold install including new asset references | 1,979,060 |           1,918,974 | 60,086 |

Raw GLB storage grew by 9,196 bytes within the existing budgets. Across
all 13 emitted GLBs, including the optional model, reloading both builds
and comparing decoded data found identical bytes in all 225 accessor arrays
and all 16 embedded images. The array comparison includes positions, normals,
colours, indices and animation samples. GPU upload and rendering costs on
physical phones remain unmeasured.

## Evidence

The [regression tests](../../../../packages/tests/repo/prepare-game-assets/vertex-layout.test.ts)
first failed because the selection rejected the new option. After adding
the boolean to the schema the unchanged writer still sent 105,359 bytes
for both full-detail beacons. Enabling separate attributes on the selected
writer reduced that to 79,425. All four levels shrank and their decoded
arrays matched. The test also rejects a string in place of a boolean.

Compared isolated Vite production builds of `3c423aa527` with and without
the packing change on Node 26.15.0. The [first visit test](../../../../tests/playwright/fjordfall/first-visit.spec.ts)
counted each gzip response at the local server, including the two HTML
requests. Two fresh WebKit phone contexts per build returned exactly the
same totals within each build. All ten checks in two runs of first visit
and offline on the packed build passed, including a stalled worker and
recovery of a missing landmark.

For a separate timing sample, alternate the builds in pairs, reversing the
second pair. Start the clock immediately before navigation, stop once the
drawing button is visible, the full-size backdrop is ready and the offline
worker is active. The local test server delays images by 300 ms. Original
times were 1,647, 1,625 and 1,600 ms. Packed times were 1,623, 1,611 and
1,674 ms. These overlap and give no evidence of faster startup.

To repeat on an isolated checkout, run the following on each revision.

```sh
npx vitest run packages/tests/repo/prepare-game-assets packages/tests/game-assets --maxWorkers=1 --testTimeout=30000
npm -w fjordfall run test:browser -- first-visit.spec.ts offline.spec.ts --workers=1 --project=phone --repeat-each=2
```

The asset suites passed all 280 tests with one worker. Two existing animation
tests exceeded five seconds during a concurrent run. Both animation and
layout suites passed all 33 tests on an isolated rerun at the default timeout.

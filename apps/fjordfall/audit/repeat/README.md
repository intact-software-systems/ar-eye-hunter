# Draw. Play. Repeat. · Fish, bird and house

[Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-draw-play-repeat.md) · [Acceptance journey](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)

## 0A and 0B · Before changes at a4fe308e1a

A frozen production build served the original striped fish drawn through
the canvas. Both WebKit and Chromium at 390 × 844 reached Become fish
in Archipelago. Steer forward, stop and try to keep that position.
Both stopped at the first missing action, Keep here. Neither reached
a second drawing. No human success or failure rate can be inferred.

Separate WebKit controls used the trout so the three paths could be
compared from fresh storage. The direct placement screen said Saved
while the translucent object was still a preview. After Place it said
Saved again. Export showed one object at (0, 7.6) in Fjordfall and no
Draw another button was available. Fly → Take control → Climb → Cancel
left zero objects. Release fish → Become fish → steer → Return to shore
left a resident at (13.5, 27.5) in Archipelago. These runs distinguish
a saved drawing, a rehearsal and a resident. They do not identify which
path the original player took.

| Before confirmation                                                                                                                                                  | After confirmation                                                                                                                                                  | Practice                                                                                                                                                           | Steering a swimmer                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Saved on a preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/placing.jpg) | [Busy object editor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/placed.jpg) | [Flight practice](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/practice.jpg) | [Fish controls](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/swimming.jpg) |

## What changed

- [Workshop and launch](launch.md) distinguish practice from entering a world. Bring into my world starts in the current editable world. Tap its name to change destination.
- [Keeping a home](homes.md) records a chosen spot. Launch establishes the first home. After swimming or climbing, Keep here updates that resident. Return home resets the simulation. Ordinary movement leaves the saved position alone.
- [Fresh paper](paper.md) keeps the same world. Use Draw another immediately after keeping a creation, Draw in solo Play or Draw new at Home. New world is a separate decision. Resume drawing retrieves private work on this device.

| House before Keep here                                                                                                                                                                   | Same house after confirmation                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Preview and Finding a home in Fjordfall](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/before.png) | [Saved with Undo placement and Draw another](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/after.png)         |
| **Swim to the cove**                                                                                                                                                                     | **Climb above the swimmer**                                                                                                                                                                        |
| [Away from home in the water](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/cove.png)               | [Bird in flight](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/bird.png)                                      |
| **Turn the house on the bank**                                                                                                                                                           | **Rotate the phone during flight**                                                                                                                                                                 |
| [House awaiting confirmation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/bank.png)               | [Landscape flight with Keep here and Return home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/repeat/rotation.png) |

## Replay the invitation

Run the [browser journey](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)
against a production build. Start with empty browser storage and use the
canvas for all three drawings. The script checks world exports between steps.

1. Give a striped fish Swim. Choose Archipelago and Keep here. Swim until Away from home appears. Keep here again and tap Draw another. Check for one swimmer with depth.
2. Draw a bird. Choose Fly → Preview here → Fly above swimmer → Keep here · Take flight. Ascend, keep the new height and draw again. Check that the saved bird is above four metres and within one horizontal metre of the unchanged fish.
3. Draw a house. Choose Bring into my world → Bank near swimmer → Rotate → Keep here. Check for three residents with the house within twelve metres of the fish. Undo removes only the house. Redo restores it.
4. Start a fourth drawing. Once offline installation completes, disconnect and reload. Compare the world identifier, all three complete objects and the unfinished sketch with their exports before reload.

The first flight suggestion left the bird 24.1 metres away. The clearance
search counted the swimmer's footprint as an obstacle in the sky. Air
search now allows the swimmer below, with final world validation still
in place. The two shortcuts use the last swimmer in the destination's
object list and its saved home. They show the proposed spot before saving.

## Results on f16c21dd61

| Check                                                                                       | Result                                                                                     |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Desktop Chromium 1366 × 768 and touch Chromium and WebKit 390 × 844                         | 9/9 across the journey, repeated confirmation and failed storage scenarios                 |
| Touch Chromium and WebKit 320 × 568 → 568 × 320 → portrait, Low graphics and reduced motion | 2/2 complete journeys                                                                      |
| Double click and reposition                                                                 | One house with the same ID and a changed rotation                                          |
| Block opening the library once, go offline, reload and retry                                | Preview retained X and Z. One resident after retry and reload                              |
| Fjordfall unit suite                                                                        | 2,661 passed in 341 files                                                                  |
| Test type check and production build                                                        | Passed. Vite still reports large chunks                                                    |
| First visit including offline installation                                                  | 6/6 passed. 1,963,266 gzip response bytes, up 3,062 with 36,734 bytes left under the limit |

### Steering measurements

The home indicator samples the pose every 300 ms. To check for a large
change in frame pacing, compare a4fe308e1a and f16c21dd61 on macOS arm64,
Node 26.15.0, Playwright 1.65.0, phone WebKit at 390 × 844. Use one trout
in Archipelago via Release fish → Become fish. Wait 800 ms after Return
to shore appears, press W and sample 100 animation frame intervals.

Local measurement commands used a temporary probe and frozen Vite builds.

```sh
for v in base current; do
  npx playwright test -c tmp/perf/$v.ts '/perf/pace.spec.ts$' --repeat-each=3 --project=phone --workers=1
done
```

| Measured in milliseconds           | Original runs | Updated runs |
| ---------------------------------- | ------------- | ------------ |
| Keydown to next animation callback | 2, 5, 3       | 1, 6, 4      |
| 95th percentile interval           | 11, 11, 10    | 11, 11, 10   |
| Intervals over 33 ms               | 0, 0, 0       | 0, 0, 0      |

No large change observed in this sample. Room tests ran concurrently.
Callbacks cannot establish input-to-display latency or physical phone
performance. No CPU attribution is possible from these timings.

## Review and final replay

Independent review asked what happens if the player climbs again immediately
after saving. Removing the tap on Keep playing reproduced a stuck confirmation.
The [flight test](../../../../tests/playwright/fjordfall/keep-home.spec.ts)
now climbs twice without that tap. On dc43f0a8a1 a new steering input clears
the confirmation at the next status update. An idle simulation still leaves
Draw another available. Undo and Redo restored the two heights on one ID.

The two phone profiles passed all 20 cases for new homes, fresh paper and
the complete journey. A suspected stale shelf when switching directly
between drawings did not reproduce. The [draft test](../../../../tests/playwright/fjordfall/fresh-paper.spec.ts)
compares exports after each switch. All nine final journey and draft checks passed across desktop Chromium and both phone profiles. All 2,661 unit tests passed again. The production build and test type
check passed. Six first-visit tests measured **1,963,347 gzip response
bytes** including offline installation, leaving 36,653 bytes under budget.

On the preceding build all 22 older creation journey checks passed.
The [room replay](../../../../tests/playwright/fjordfall/multiplayer.spec.ts)
passed 38 of 40 checks. Two failures also reproduced separately on frozen
a4fe308e1a with the same Chromium configuration. Tab did not focus Settings
in the shared project dialog (line 727), and the phone screenshot did not
show the expected hover marker in the sampled region (line 1078). Both
remain open. Neither assertion was weakened.

## Still open

The browser runs used scripted controls, including keyboard steering.
The five first-time makers and next-day return in the [plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-draw-play-repeat.md)
still need physical phones. Give only the invitation. Record anonymous counts
for unaided placement, fresh paper, correct return, duplicates and prompts,
plus the first hesitation. Check touch steering, frame pacing and legibility
on the devices. Keep artwork and identifying details private.

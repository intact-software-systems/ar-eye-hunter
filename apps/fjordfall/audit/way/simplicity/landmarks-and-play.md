# Landmarks, practice and separate homes

The [previous pass](creation-flow.md) left three recurring problems. A private trial could look like playing in the world. Closely spaced launches could hide the next creation. Several trees looked like the one in a close-up.

## Method

Each attempt used a fresh software player, a separate local profile, a task and screenshots. The driver accepted one action at a time. Each player predicted the result before starting and before closing. Compare the saved objects after reopening offline, including their movement, location and appearance. Desktop used a mouse and keyboard at 1366 × 768. Portrait phone at 390 × 844, landscape phone at 844 × 390 and tablet at 820 × 1180 used touch taps in Chromium with mouse drags and holds. No screenshots are included.

These are selected retries across builds. Keep the freeze. Neither these results nor automated checks replace the outstanding Phase 8 phone, iPad and unaided first-time human trials.

## Walk a swimmer, then change your mind

All four players on index-BBNwv4aA.js chose Edit, changed Swim to Walk, moved ashore, steered the walker in the world and used one Undo. Each used nine taps or clicks including two confirmations. Desktop used W, portrait and tablet dragged the joystick and landscape held Go. Nobody entered Practice. Each expected the swimmer back. The original resident including its home, personality and appearance matched after reopening in all four profiles.

Three reported that trees obscured the walker. The next build also looked for space behind a suggested start. The four results above predate that camera allowance.

## A particular pine

Keep the same target throughout. The home must be on the leaves of the pine centred at (5.5, 8.5), with zero height offset and Fly enabled. Flying away should leave the home there. Coordinates below are the reopened homes, rounded to one decimal place.

| Task and reference                                   | Desktop  | Portrait  | Landscape | Tablet    |
| ---------------------------------------------------- | -------- | --------- | --------- | --------- |
| Prepared bird, original trunk close-up               | 5.3, 8.6 | 3.6, 15.0 | 3.4, 14.5 | 3.4, 14.7 |
| Draw a bird, same photo plus cabin southeast of tree | 3.8, 8.7 | 6.6, 6.3  | 3.8, 8.8  | 3.8, 8.8  |

The prepared bird on index-k30K4bGS.js flew in all four attempts. Only desktop matched the target. Each player made eight taps or clicks, confirmed twice and expected the chosen perch to remain home. All four found Keep for later through the perch hint. Three saved the pine west of the cabin. A label during placement alone cannot identify an unlabelled trunk.

The hand-drawn task supplied an extra spatial clue. All four drew a bird, chose the correct tree, flew and correctly predicted the saved home. Desktop and landscape ran on index-BBNwv4aA.js. Portrait and tablet used index-k30K4bGS.js. All expected Map to take them directly to the tree. It gave directions. This is a different task and prompt, so the difference in scores cannot be attributed to the interface alone.

## Match the name seen on foot

On index-r-IFhkGE.js the existing on-foot status could identify the pine as well. Four new players received a fresh screenshot from beneath the northwest pine. It included the game's own name and a view of the cabin. The prepared-bird instructions were unchanged. The richer screenshot changes the evidence available to the player.

| Screen    | Reopened home | Inputs                                      | Observation                                                               |
| --------- | ------------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| Desktop   | 5.2, 8.7      | 8 clicks, 1 scroll, 2 keys                  | Zoomed out to see the cabin.                                              |
| Portrait  | 5.5, 9.0      | 9 taps, 1 hold                              | Corrected west to northwest before placement.                             |
| Landscape | 5.5, 8.4      | 15 taps, 2 holds, 3 scrolls, 2 keys, 1 wait | Two corrections. The native Angle menu was outside the screenshot driver. |
| Tablet    | 5.4, 8.6      | 8 taps, 2 holds                             | Used the perch hint.                                                      |

All four predicted the correct home, placed a flyer on the intended tree and left it by flying. Landscape showed Away from home but no clear forward speed. Count takeoff separately from confirmed forward flight. The portrait driver timed out on reload. The saved browser state was restored in a fresh context with the same offline worker installed before opening the app disconnected. Tablet needed a startup retry before seeing the task. No player was coached through a retry.

## Make and play with five things

Build index-BNtgcDyx.js. Count only residents played with in the world and still present after offline reopening. Practice runs do not count. Check horizontal distance between the homes of flyers and ground movers, including any manually placed first object.

| Screen    | Inputs                             | Reopened residents | Closest pair on land or in air |
| --------- | ---------------------------------- | -----------------: | -----------------------------: |
| Desktop   | 21 clicks, 4 drags, 5 keys, 1 wait |                  5 |                            5 m |
| Portrait  | 24 taps, 8 drags, 4 holds, 1 wait  |                  5 |                          5.0 m |
| Landscape | 31 taps, 15 drags, 4 holds         |                  5 |                            5 m |
| Tablet    | 40 taps, 5 drags, 4 holds          |                  5 |                          0.1 m |

Each player expected the five world residents to persist. All five survived on each layout. Desktop used Bring to life throughout. Portrait first placed a stationary bar and then added Drive. Landscape tried three drawings in Practice before switching to Bring to life and redrawing two. The flying L kept its new height after Keep here. These detours matter even though the final profiles contained all five.

Tablet used Place preview and corrected three blocked suggestions with Land or Air. The flyer sat four metres above the first creation but almost directly over it. That path did not use the quick launch search. The follow-up applies the same spacing preference when the first solo movement preview is invalid. Returning to an adjusted preview leaves the choice alone. The [browser test](../../../../../tests/playwright/fjordfall/five-residents.spec.ts) exercises both routes. This last change has no independent score.

## Camera recovery

Replaying the landscape walk with five metres of level ground requested behind the walker still showed foliage across the fish. No such site also had six metres clear ahead. With 1.5 metres behind, the same replay showed the full walker on open ground. The [relocation test](../../../../../packages/tests/fjordfall/world/relocate-resident.test.ts) checks the view back towards the camera. Suggested spots can still be close when the world has little room.

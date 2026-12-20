# The Clarity Challenge · After

## First replay exposed a missing handoff to Play

A trout saved on water was visible in Build. Entering Play showed a
lighthouse and barn with no trout in sight. “Actions for Creation 1” never
appeared within four seconds. A maker could reasonably think the fish had
vanished. Keep the creation in view and within reach on entering Play.

| Saved at 390 × 780                        | Play on the same island                         |
| ----------------------------------------- | ----------------------------------------------- |
| ![Trout saved on water](390-09-saved.jpg) | ![No trout or Actions in view](390-10-play.jpg) |

Reproduced in an isolated production build from 89794fc81a with in-progress
interface changes (index-ByKSh5pQ.js), fresh touch Chromium profiles using
Metal at 320 × 568, 390 × 780, 430 × 932, 568 × 320, 768 × 1024 and
1366 × 768. Choose Start drawing → Try the trout → Make 3D → Bring into my
world → Water → Visit Archipelago → Keep here → Play. The replay also
opened and dismissed Change world before placement and More tools before
Water. This stationary drawing had no Swim ability. These are automated
observations, with no claim about physical devices or unaided discovery.

## After fixing arrival

The [arrival changes](../arrival.md) let a maker interact immediately.
All six water exports contained one stationary trout in Archipelago at
(0, 18.5). All six land runs opened Actions. Twelve fresh touch Chromium
runs used a production build with the workshop fixes and the nearby spawn.
See the [original counts](../before/README.md) and [Play choices](../actions.md).

On a 390 × 780 display it takes three taps from Home to the model. A
fourth starts placement. Water, Visit Archipelago and Keep here make seven.
Play is eight and Actions is nine. The measurement route additionally
opened and cancelled Change world and inspected the two drawers. A
swimming fish takes the [separate ability path](../../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts).

Each cell reports buttons reachable at their centres, canvas percentage
and approximate unobstructed percentage of the whole viewport. The last
number samples pointer hits at six-pixel intervals within the canvas,
capped at its area. A modal drawer blocks input behind it even when the
scene is visible. Counts include disabled buttons and exclude fields and
sliders. The island row uses the preview. The actions row is a separate
land trial. The model remains closed where there is no More tools button.

| View | 320 × 568 | 390 × 780 | 430 × 932 | 568 × 320 | 768 × 1024 | 1366 × 768 |
| --- | --- | --- | --- | --- | --- | --- |
| Home | 9 | [9](final-390-01-home.jpg) | 9 | 9 | 9 | 9 |
| Paper | 22 / 68 / 63 | [25 / 74 / 68](final-390-02-paper.jpg) | 25 / 76 / 72 | 22 / 47 / 46 | 32 / 81 / 80 | 36 / 77 / 72 |
| Trout | 19 / 71 / 71 | [22 / 74 / 74](final-390-03-trout.jpg) | 22 / 76 / 76 | 19 / 58 / 57 | 29 / 82 / 82 | 33 / 77 / 77 |
| 3D | [20 / 68 / 66](final-320-04-workshop.jpg) | [20 / 77 / 75](final-390-04-workshop.jpg) | [20 / 81 / 80](final-430-04-workshop.jpg) | [21 / 66 / 66](final-568-04-workshop.jpg) | [22 / 82 / 82](final-768-04-workshop.jpg) | [21 / 80 / 80](final-1366-04-workshop.jpg) |
| More tools where shown | 27 / 35 / 31 | [30 / 45 / 42](final-390-05-more.jpg) | 32 / 47 / 45 | 21 / 66 / 66 | 34 / 51 / 50 | 21 / 80 / 80 |
| Place | 16 / 75 / 66 | [16 / 82 / 76](final-390-06-place.jpg) | 16 / 85 / 81 | 16 / 56 / 47 | 16 / 64 / 61 | 16 / 85 / 83 |
| Placement tools | 22 / 41 / 31 | [22 / 45 / 40](final-390-06-tools.jpg) | 22 / 47 / 43 | 22 / 37 / 29 | 22 / 57 / 54 | 22 / 68 / 66 |
| Dry Water | 18 / 62 / 53 | [18 / 73 / 67](final-390-07-water.jpg) | 18 / 77 / 74 | 18 / 56 / 47 | 18 / 64 / 61 | 18 / 76 / 74 |
| Visit island | 3 / 67 / 64 | [3 / 77 / 75](final-390-08-island.jpg) | 3 / 80 / 78 | 3 / 55 / 52 | 3 / 84 / 83 | 3 / 81 / 80 |
| Saved | [19 / 72 / 65](final-320-09-saved.jpg) | [19 / 79 / 76](final-390-09-saved.jpg) | [19 / 83 / 80](final-430-09-saved.jpg) | [19 / 56 / 50](final-568-09-saved.jpg) | [19 / 89 / 87](final-768-09-saved.jpg) | [19 / 83 / 81](final-1366-09-saved.jpg) |
| Play | [11 / 100 / 73](final-320-10-play.jpg) | [11 / 100 / 85](final-390-10-play.jpg) | [11 / 100 / 91](final-430-10-play.jpg) | [11 / 100 / 80](final-568-10-play.jpg) | [11 / 100 / 95](final-768-10-play.jpg) | [11 / 100 / 97](final-1366-10-play.jpg) |
| Land actions | 6 / 100 / 0 | [6 / 100 / 0](final-390-11-actions.jpg) | 6 / 100 / 0 | 6 / 100 / 0 | 6 / 100 / 0 | 6 / 100 / 0 |
| Home again | 14 | [14](final-390-12-return.jpg) | 14 | 14 | 14 | 14 |
| Continue editing | [31 / 24 / 24](final-320-13-resume.jpg) | [34 / 31 / 31](final-390-13-resume.jpg) | [37 / 33 / 33](final-430-13-resume.jpg) | [27 / 37 / 37](final-568-13-resume.jpg) | [43 / 57 / 54](final-768-13-resume.jpg) | [37 / 68 / 67](final-1366-13-resume.jpg) |

At 390 the fish on paper has 22 buttons instead of 31. The canvas is
74% of the display. Its square paintable area is 50%. The model has 20
buttons instead of 26. Placement grows from 39% to 82%, and the saved
view from 31% to 79%. Water failure costs a row so the way out stays visible.

Short landscape, smaller phones with open tools and tablet placement
miss the area targets. A narrow side panel or bottom row preserves
44 px targets, the primary action and the ability to dismiss tools.
The stick and HUD reduce clear Play area on phones. [Quiet view](../explore.md)
is optional. Continue editing follows an explicit Edit world, export and
Home. The detailed inspector returns there, including its Hide tools button.
This is the densest remaining step. Revisit whether to remember a closed
inspector if returning makers routinely close it first.

## Whole journey and real makers

[Draw. Play. Repeat.](../../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)
now checks all three residents after raising the house by 0.1 m, hiding
precision, keeping the move, undoing and redoing it. Both the fish and bird
must remain unchanged in the exported world. The compact run goes
Home with a fourth drawing in progress and reopens via Continue offline.
The separate [shape checks](../shape.md) exercise reversible choices.

Proximity alone let a house face away from the water in all four replay
variants. Two quarter turns now put its painted door towards water.
The export must show wood under the house, water one metre in front
and water at the fish. The flight replay keeps the bird above the fish.
The [steering checks](../../../../../packages/tests/fjordfall/play/keep-here.test.ts)
separately prove a changed heading survives reopening. The old sideways
input failed to turn either vehicle. Using the turn control and comparing
both the initial and restored headings closed that gap. All eight browser
checks and four steering tests passed.

The [invitation and twelve steps](../../../../../plans/active/fjordfall-the-quiet-interface.md#the-clarity-challenge)
remain the field protocol. Use the [phone observation sheet](../field-trial.md)
for each visit. No volunteers or physical phones were observed.
Record anonymous attempts, independent successes, first wrong turn, help
and recovery for each step, then repeat the return task on another day.
Keep strokes and steering separate from taps. Do not collect names or
artwork. Scripted passes cannot answer whether a maker discovers a route.

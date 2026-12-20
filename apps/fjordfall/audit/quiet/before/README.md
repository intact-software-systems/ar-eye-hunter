# The Clarity Challenge · Before

**Water accepted dry land.** A maker who clicked Water in Fjordfall, hid
the tools and confirmed kept a stationary trout on the road. Export after
Play → Actions → Close → Edit → Worlds → Export showed one object in Fjordfall
at (0, 7.6) without a swim behaviour. All three sizes agreed. The player
had chosen a surface. They had never chosen Swim. Recover the requested
surface and offer movement explicitly, preserving the freedom to make a
stationary sculpture.

## One route, three sizes

Frozen dfecc83fb8, fresh storage for each run, touch Chromium with Metal.
Each cell gives the number of buttons whose centre hit that button or a
child, then the largest working canvas area as a percentage of the viewport,
rounded. This counts disabled buttons and excludes other controls such as
sliders, selects and coordinate fields. Canvas bounds include padding and
anything underneath overlays. Inspect the pictures for actual obstruction.
The taps column is cumulative on the 390 × 780 route.

| Screen reached | Taps | 320 × 568 | 390 × 780 | 1366 × 768 |
| --- | ---: | ---: | ---: | ---: |
| [Home](390-01-home.jpg) | 0 | 9 / — | 9 / — | 9 / — |
| [Start drawing](390-02-paper.jpg) | 1 | 32 / 39% | 32 / 60% | 44 / 58% |
| [Try the trout](390-03-trout.jpg) | 2 | 31 / 48% | 31 / 60% | 43 / 58% |
| [Make 3D](390-04-workshop.jpg) | 3 | 26 / 68% | 26 / 73% | 25 / 80% |
| [Show tools where available](390-05-more.jpg) | 4 | 32 / 35% | 32 / 45% | unchanged |
| [Bring into my world](390-06-place.jpg) | 5 | 24 / 35% | 24 / 39% | 25 / 68% |
| [Water](390-07-water.jpg) | 6 | 24 / 35% | 24 / 39% | [25 / 68%](1366-07-water.jpg) |
| [Hide tools](390-08-hidden.jpg) | 7 | 13 / 83% | 13 / 88% | 19 / 84% |
| [Keep here](390-09-saved.jpg) | 8 | [31 / 24%](320-09-saved.jpg) | 33 / 31% | 39 / 68% |
| [Play](390-10-play.jpg) | 9 | 11 / 100% | 11 / 100% | 11 / 100% |
| [Actions](390-11-actions.jpg) | 10 | 7 / 100% | 7 / 100% | 7 / 100% |

| Water | Tools hidden | Saved |
| --- | --- | --- |
| ![Archipelago hint without a direct action](390-07-water.jpg) | ![The warning disappears but Keep here remains](390-08-hidden.jpg) | ![Move again, Reposition and rules immediately return](390-09-saved.jpg) |

Home keeps the landscape visible behind Create and Play. The finished
drawing has Wake up and Make 3D beside a separate row with Create 3D,
Animate and Place. The workshop truncates the title and offers Fly copy
beside two highlighted destinations. Showing tools adds Depth in blocks,
Shape by touch, Reshape and Sculpt. The default desktop placement adds X,
Z, Height (m), Grid snap and a footprint. On a small phone the saved
landscape is 137 pixels high. Play restores the view until Actions covers
both trout and avatar. Counting buttons alone would reward that last change.

## What the longer journey proves

The [fish, bird and house journey](../../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)
passed six runs. Desktop Chromium, touch Chromium and phone WebKit each
ran the regular route and the compact rotation with Low graphics and
reduced motion. This proves a known path from original marks through
Swim, Archipelago, a bird above the swimmer, a house on the bank, undo,
redo and a fourth sketch recovered offline. The separate house retry
test already covers rotating one house without duplicating it.

That path bypasses the failed Water request above. It does not establish
that a returning maker can edit one of three residents while preserving
the others, open and hide advanced tools, or use Home and Continue to
return to that same work. Exercise those transitions in the final challenge.
Keyboard steering and browser emulation cannot establish unaided discovery,
physical touch comfort or screen reader behaviour.

## What the canvas numbers hide

The [board transform](../../../src/drawing/board/board-view.ts) centres
a square using the shorter canvas dimension at default zoom. The square
receiving marks therefore has the following approximate footprint. Percentages
are relative to the whole viewport, using rounded CSS pixel dimensions.

| Viewport | Blank paper | Trout |
| --- | --- | --- |
| 320 × 568 | 229² px, 29% | 281² px, 43% |
| 390 × 780 | 374² px, 46% | 374² px, 46% |
| 1366 × 768 | 545² px, 28% | 545² px, 28% |

On the 390 × 780 placement screen, the camera strip spans roughly
290 × 56 pixels. Subtracting its rectangle leaves about 33% of the
screen for the scene before hiding tools and 82% afterwards. Back moves
from the lower left (0, 736) to the upper right (338, 0), measured at
the top left of the button. Hiding tools should keep navigation stable
and the water warning actionable.

Two optional branches were replayed separately at 390 × 780. Tap Change
world in the workshop and Cancel to return before continuing. After
Actions, tap Show list. These add three taps to the ten above. The
destination picker offers Archipelago but requires anticipating the
problem before entering placement. Both versions of Actions hide the
subject. The wheel covers 354 × 358 pixels (42% of the viewport), the
list 354 × 342 (40%). These are dialog bounds, excluding the dimmed
backdrop. A full-size canvas underneath still leaves no view of the fish.

| Change world · 11 button centres | Show list · 7 button centres |
| --- | --- |
| ![Archipelago offered before placement](extra-390-destination.jpg) | ![List covers the trout and player](extra-390-list.jpg) |

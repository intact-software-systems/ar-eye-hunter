# From drawing to play

[The Art of Simplicity](../../../../../plans/active/fjordfall-the-art-of-simplicity.md) · [Earlier baseline](baseline.md)

## Fresh walkthrough before changes

Chromium, 390 × 844, emulated touch, clean browser profile, local development build at e60ffe103. This was a guided inspection. It does not count toward the blind challenge or the real-device trial.

1. Choose Create, try the trout and make it 3D. The model is visible. “Bring into my world” and “Bring to life” sit together. The first opens a placement preview. Neither caption says which choice saves a copy.
2. Open Bring to life. The highlighted action is Swim now, but the caption above the group describes flying with removable wings. Swim, Fly, Drive, Walk and Crawl each appear twice. The lower set is under Customise. Cancel returns to the draft.
3. Open Powers. The same five movements appear alongside Stay and Float. Stay is selected. A separate Fly copy shortcut names the world. Compare the resulting draft, copy and home before removing any route.
4. Choose Bring into my world. The preview puts the stationary trout on a road. The narrow Powers control shows “Stay → Fly…” across three lines. Place here confirms a saved creation. Visit nearby identifies what happens next.
5. Return Home. Continue shows Placed and Fjordfall · Build. The same world appears again below. Compare what each restores before treating them as equivalent.

The first changes should distinguish playing with a copy from customising movement, and previewing a location from saving it. Keep quick play, precise placement and a safe way back. Check the same journey after each change.

## What changes on the way to play

- **Customise or play now.** The first failing browser check found wings in the description of Swim now. Immediate choices now name the automatic copy and its world. Only flight announces wings and only swimming announces a size adjustment. Customise says Preview first. The two rows stay because the first starts play and the second allows a reversible change. Cancelling a flight preview and then swimming produced one free swimmer after a reload.
- **Choose a home.** Place preview opens the existing solo placement screen. Place here or Move here commits. The Powers button now reports the current movement, including Stay. The earlier suggestion made it appear that flight was already being applied. The guide follows the same action as the workshop. Shared creation and direct launches keep their separate effects.
- **Return to work.** In paired checks, Continue and the current recent project opened the same pending preview and the same saved arrival. After editing Shape, Continue restored the expanded tool and the recent project folded it. After Draw another, Continue opened paper and the recent project entered Play.
- **Return to a creation.** My library showed five highlighted buttons on one trout. Visit in Fjordfall placed the explorer at a distance with the trout edge-on. Play in Fjordfall put the explorer beside the stationary trout with Actions available. Compare who moves before combining routes for other creations.

Independent review found no blocker in the movement or placement changes. On short screens the first Customise row could extend below the visible area. The title remained visible. These are scripted and visual checks, separate from first-choice predictions.

## Returning to the right thing

On Home, a second current-world card costs a choice even if the player never taps it. Compare what each button actually restores.

| Starting state            | Continue                                                                                                                       | Other useful action                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Pending placement or move | Reopens the named creation in the named world. Place preview adds a creation on confirmation. Move preview keeps its identity. | None for this world. Rotating over the spawn pad blocks confirmation and offers Try nearby land.     |
| Workshop                  | Restores the current tool and tray.                                                                                            | Fold tools closes an open tray. Reset tools restores the initial tool when the folded state differs. |
| Paper with a resident     | Keeps the drawing open.                                                                                                        | Play here visits the world.                                                                          |
| Steering                  | Resumes the session.                                                                                                           | Play from start leaves steering.                                                                     |
| Saved arrival             | Restores Build.                                                                                                                | Omit an identical arrival. Keep other projects accessible.                                           |

[Home checks](../../../../../tests/playwright/fjordfall/home.spec.ts) exercised a saved move, steering, a folded workshop and empty Build. [Offline checks](../../../../../tests/playwright/fjordfall/world-favourites.spec.ts) reopened same-name projects. At 568 × 320, adding the creation name pushed all three recent buttons across the screen edge at both 100% and 125% text. Recover the title space on short returning screens and retain the accessible heading.

In [My library](../../../../../tests/playwright/fjordfall/library-play.spec.ts), keep the private drawing and each placed creation distinct. For one stationary trout, the card went from five highlighted actions to one. Visit nearby brings the explorer within reach. Watch frames the resident from farther away. Swimming as the fish changes who moves. When both paths steer or meet a companion, offer one action. With several residents, choose the subject before offering Edit, Powers or Move. Editing the second trout offline and reloading kept the first trout and source drawing intact.

Two reviews raised further identity checks. A chosen world portrait can contradict a pending drawing. Equal horizontal coordinates cannot distinguish stacked creations. Test both before treating subject recognition as resolved.

## Aiming in Archipelago

With emulated touch at 390 × 780, open Archipelago, edit the world, draw the trout, make it 3D and open Place preview. A pine hid most of the trout. Focus looked through the tree. Select Top, zoom out three times and tap (304, 370). Open More tools and Advanced to read the position, fold the tools and repeat the tap. The point changed from (−4.8, 7.2) to (−9.6, 6.8). Height stayed at zero. The camera shifted the ground under the pointer. A [camera test](../../../../../packages/tests/fjordfall/scene/build-camera.test.ts) reproduced it without browser input.

## Scope of the evidence

These are assisted Chromium checks with synthetic drawings. Keep the [feature freeze](../../../../../docs/decisions/fjordfall/fj175.md#fj175). The maintainer left physical phone, iPad and unaided player observations pending. No scripted result here counts as a first-choice prediction or a physical trial.

## What the replays established

- The [short-screen test](../../../../../tests/playwright/fjordfall/home.spec.ts) passed at 568 × 320, 844 × 390, 390 × 844 and 320 × 568 with ordinary and enlarged text. The measured buttons were at least 44 × 44 CSS pixels, on screen and separate. The screenshot revealed that Continue and Create both said Create. Continue now calls the 3D stage Workshop.
- A chosen world portrait initially displaced an unfinished trout. The [new replay](../../../../../tests/playwright/fjordfall/home-view.spec.ts) saw the trout after reopening and after cancelling placement. Export contained only the original resident. Ordinary world portraits still worked offline. Opening the previous world also recovered its session-only resident preference when device preferences were blocked.
- Two trout at (0.0, 7.6) had identical legends. The revised [resident chooser](../../../src/library/placement/placement-actions.tsx) shows their numbers and heights. Selecting the trout at 4 m changed just that one after reload. The expanded chooser gives Hide residents less emphasis. Both tablet checks passed for visiting one of two same-name drawings and keeping the watched swimmer through editing.
- The [aiming replay](../../../../../tests/playwright/fjordfall/placement-adjustments.spec.ts) now saves the first point after two clicks. The trout is smaller and fully visible both on entry and after Focus. The pine sits to its right and the stone is partly visible. The camera chooses a clear line of sight through terrain. A free view may still need manual adjustment for other creations.
- In the [paired sessions](../../../../../tests/playwright/fjordfall/multiplayer.spec.ts), placement shared the creation and kept the canvas private. A view-only guest needed a promotion to edit. A workshop preview reached the other client without changing either export until Apply. Keep the shared action separate from solo preview.

## Before confirming a change

- The [trial bar](../../../src/controls/session/playback-bar.tsx) offered Place in world for a stationary draft. The exact-caption test failed. Place preview now identifies the same positioning step as in the workshop. Cancelling left no resident. Testing an edit or library copy offered no extra placement. The six-size replay also exposed a cropped trout after rotation. [Recheck the view](../../../../../packages/tests/fjordfall/play/drawing-arrival.test.ts) when it narrows. The whole trout fits after the change. The fin touches the header at 568 × 320.
- The [movement chooser](../../../src/abilities/power-picker.tsx) described settings lost in a switch but left terrain requirements until later. The same movement rules now tell players when a change needs land, road or water. The drawing keeps its size. An automatic swimming copy can still shrink with a warning. Switching from swimming to walking kept the size, and the previous-home choice stayed available. The first hint left only 41% of Abilities visible on a 320 × 568 screen. After tightening the gaps, all three secondary buttons measured at least 44 × 44, fully visible at 320 × 568, 568 × 320 and 844 × 390.
- The [tablet machine replay](../../../../../tests/playwright/fjordfall/machine-trial.spec.ts) undid Bounce, tested the delivery line and returned to the selected machine. Back reopened the parked trout, which an earlier explorer mistook for the live friend. Back to draft now names that destination. Play returned to the travelling companion. The world matched after an offline restart. The first revision could cycle between Build and the draft. The [second Back](../../../../../packages/tests/fjordfall/controls/creation-back.test.ts) reaches paper with the same draft through the button, Escape and browser history. An open tool still closes first. Edit creation wrapped the last letter onto a third line in the tablet inspector.

## When the start screen stalls

### Change summary

The browser stayed on Opening Fjordfall while waiting for an offline installer that never responded. [Startup](../../../src/start.ts) now gives registration three seconds. A registered installer retains its original eight seconds in total. An already installed app still starts immediately.

### Correctness validation

The [first-visit checks](../../../../../tests/playwright/fjordfall/first-visit.spec.ts) use a local gzip server. The stalled-worker check failed at its original 11-second threshold before the change. It passed afterwards, as did offline reopening and the first-visit download budget. Separate probes delaying registration by 3.1 seconds or the application script by 3.5 seconds each saw 16 distinct assets downloaded once and an active worker. These two probes do not guarantee the same outcome for every network schedule.

### Performance validation

Chromium 156 with SwiftShader on a four-core container. Two cold, separate contexts per stalled case, measured from navigation commit to Start drawing becoming visible. Before used the intermediate bundle `index-DsDPzwPB.js`. After used `index-CH5xc2dr.js` and the revised registration guard. The first game request previously waited over eight seconds on the phone. Elapsed time includes downloading and running the game.

| Stalled registration | Before, seconds | After, seconds | Difference in two-run means |
| -------------------- | --------------- | -------------- | --------------------------- |
| Phone 390 × 844      | 12.46, 11.61    | 7.65, 7.26     | 4.58 s earlier              |
| Desktop 1366 × 768   | 13.38, 13.24    | 6.45, 6.58     | 6.79 s earlier              |

### Remaining risk

The observed improvement applies to a stalled installer. Healthy direct starts varied in both directions. The measured normal download was 1,951,490 compressed bytes. The earlier 1,951,159-byte result belongs to a different build. Do not infer hardware timings from browser emulation.

## What still competes for attention

The expanded Build inspector offers **Powers**, **Abilities → Fly** and **What if it flew?** for the same subject. The [experiment](../../../src/abilities/what-if.tsx) identifies its private preview after opening. The [ability editor](../../../src/abilities/ability-editor.tsx) directs walkers and swimmers to Powers. A player deciding where to start still has to infer which flight choice previews a variation and which changes the resident. Compare these effects before consolidating them.

The [independent replay](replay.md) also found two different meanings of “here” in swimming. Check the intended rock against the proposed spot before saving. The other repeated point of confusion was a rounded body that still had a Blocky surface.

The five-action Build row previously broke Edit creation across three lines. The first failing browser test now passes at tablet and both compact sizes. Independent product and code review found no blocker in that change or the registration guard. The integrated production build at afa2f1eec passed the row check, installation size and asset uniqueness, startup with a stalled worker, offline play after closing the installer and a return from a machine trial to the same companion with the original world intact. Two earlier mobile attempts to click within six seconds on a normal cold start timed out. These remain separate from worker registration.

## Choosing a home before saving

The portrait player saved at (−8.3, 25.7). The [split rock](../../../src/terrain/shell-bank.ts) is at (−2.5, 17.5). The 10.04 m result remains a miss. The [preview replay](../../../../../tests/playwright/fjordfall/find-spot.spec.ts) uses that exact location and reads the exported result. This lets us distinguish a better explanation from changes to the player's chosen home.

| Route                              | First surprise                                                                                                                    | What to verify                                                                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Place preview → Swim               | “Water spot found” offered no way to judge the distance. On tablet, Try nearby water moved the fish outside the view.             | Preview the closest named landmark and distance in the existing status line. Round outward to a tenth. Keep the same view and zoom when bringing an offscreen correction back.                   |
| Bring to life → Swim → Choose area | The map had no named places. A pin at (8.5, 19.5) gave a suitable home at (13.5, 27.5), labelled only “Spot 1 of 6 · Open water”. | Identify the same landmarks as Play. Report 9.5 m from the pin before committing. Keep exact placement taps available even beside a marker. Show the alternative when there is no suitable bank. |
| Play → Map                         | The disabled selected name appeared again beside the actual choice.                                                               | Check both maps for a single occurrence after selection. A restored search location does not imply a player chose a pin.                                                                         |

Release fish needs a viewpoint on shore. The [site search](../../../src/terrain/lagoon-sites.ts) checks that clearance. Ordinary placement can place a swimmer in open water. Keep that distinction. The swimming launch buttons save copies, including Place in world. Choosing Cancel and placing from the original workshop avoids that commitment.

## Three ways to fly from Build

An experiment on one stationary trout separated the outcomes. [Ability settings](../../../src/abilities/ability-editor.tsx) enabled flight on the same resident without adding wings. Undo removed flight. [Powers](../../../src/abilities/power-picker.tsx) then applied Fly with feather wings to that same identity. Cancelling the [private copy preview](../../../src/abilities/what-if.tsx) kept one original. Keeping both adds a second resident.

Preserve the direct setting, the complete movement choice and the experiment. Tell the player when wings are included and when they are working on a copy. Returning from the preview restores Abilities. The [browser checks](../../../../../tests/playwright/fjordfall/what-if.spec.ts) exercise the compact preview, the tablet choices, cancellation and committing an additional creation.

At 320 × 568 with a 45-character world name, only 19% of Keep both was visible. Scrolling to it clipped Back to abilities. Tighter vertical spacing in the experiment now keeps both visible together. The name wraps. A second resident survived reload in the commit case. The cancellation case left one unchanged drawing.

## A rounded body can still look blocky

All four [first attempts](replay.md) used Smooth after rounding the body. The accepted shape changed the depth profile, but retained the original surface. At 390 px, Smooth moved from x = 223 to x = 306. At narrow sizes the profile choices overlapped each other and crowded Cancel preview.

The [shape preview](../../../src/controls/outline-tools.tsx) now describes both the depth and retained surface. The profiles have their own row below the fixed actions. Keeping Smooth under the same tap avoids a correction. The [rounding check](../../../../../tests/playwright/fjordfall/quiet-shape.spec.ts) covers both finishes at 320, 390, 480 and 820 px, including Undo. The enlarged-text workshop check separately found clipping on the surrounding controls.

## Review after the three comparisons

At `f334a52d0` the map and copy checks passed. An interrupted swim no longer reports a distance from an imaginary pin. The map labels, preview and return fit 320 × 568 and 568 × 320. Steer now inherits the dark foreground of Keep here. The guided tests include a narrow channel where turning changes the fit. These checks establish what a player can reach. The independent challenge still has to establish what they choose. Product and code reviewers found no further issues in the three comparisons. The enlarged-text check remains separate.

## Can I see what I am controlling?

At (12.7, 1.7) on the bank in Archipelago, the phone player steered a new walker behind a pine. The [first attempt](integrated.md) established movement through Away from home, even though the player could barely see the fish. Applying the existing side view to actual obstructions made the whole rider, body and both feet visible before and after Go.

A check against the highest solid cell in a column turned the camera even with empty space below a floating block. The [camera](../../../src/play/travel/compute-chase-offset.ts) now checks the material at lens height. The [tests](../../../../../packages/tests/fjordfall/play/walker-camera.test.ts) follow the path from lens to body over 97 frames and guard the heading under an overhead block for Walk, Drive and Fly. The reviewer repeated the original case and confirmed the fix. Neither the home nor the direction of travel changes.

## Does text still fit when I rotate?

At 20 px, Shape, Powers and Bring to life exceeded their available space by two pixels on compact layouts. Blocky also ran out of horizontal space at 480 × 320. Flexible surface choices, space for text under category icons and room for the two-line save status fixed the measured overflows. Four guided Chromium checks passed, including both [rotation checks](../../../../../tests/playwright/fjordfall/workshop-fit.spec.ts). The screenshots still showed the last letter of Place preview on its own line at 480 × 320. A control can fit its box without being easy to read.

Both rotation checks then reproduced the three-line split with a word-fit assertion. Reserving the longest word and narrowing the gaps between actions gives two complete words at 480 × 320. The four checks cover normal and enlarged text including simulated insets. There is little horizontal margin at 20 px. Physical reach remains untested.

## Which Pebble am I editing?

The [first attempt](integrated.md) showed the same red stripe after selecting either row, even though one editor opened a plain fish. The fish lived one metre apart. The camera faced the row of fish. The first visible body belonged to the nearer neighbour.

Raising the lens made the centre of the intended fish selectable, but a larger crop still found 667 stripe pixels in front of its lower flank. The [selection check](../../../../../tests/playwright/fjordfall/selection-visibility.spec.ts) now samples both halves of the body. The [Build view](../../../src/scene/editing/stage-editor.ts) checks what a tap at the centre would reach. When another drawing blocks the selected one, it tries the opposite side. It keeps that angle only if the tap would now reach the selected creation. Both fish stayed in place and the complete plain side became visible. The second fish faces the other way on screen because the viewpoint changed.

A hand-turned view remains under player control until Focus. The [manual view check](../../../../../packages/tests/fjordfall/scene/cove-water.test.ts) starts from a deliberately blocked angle. Removing the guard moved the camera 4.79 units on return. The corrected browser check and 72 unit checks passed. Product and code reviewers found no remaining issue in these two views. If both angles are blocked, the original view remains.

## Where did the house go?

The phone player spent four zoom taps finding grass beside the pine. The move kept the house visible in preview. After Move here, leaves hid most of the door. The [same inputs](integrated.md) left the same house at (9.3, 0.5) after reopening. An automatic Build view had restored the old angle at the new site.

Using the [terrain clearance check](../../../src/scene/camera/camera-fit.ts) when framing the new location revealed the whole doorway. The first version could still turn into a tree when looking past another drawing. The [combined scene](../../../../../packages/tests/fjordfall/scene/cove-water.test.ts) now checks both the picked creation and a clear view through the terrain. The 96 focused tests and paired browser check passed. Saved position, identity, manual views and the one-tap Undo path are unchanged. Finding the shoreline before moving still took four zoom taps.

## Replaying the misses after the frozen challenge

These are guided comparisons on later builds. Keep the original results in [Simplicity](full.md), [No Instructions](silent.md) and [Anything, Anywhere](anywhere.md).

- **What am I changing?** The tablet workshop offered Round and Try round body. These operations produced 3,236 and 3,932 blocks on the same model. The former trims the rim and now says Round edges. Separately, [the solo resident editor](../../../src/controls/workshop-tools.tsx) says Editing and Discard edits. Discard brought back the earlier drawing and left the conveyor unchanged offline.
- **Am I still waiting for a save?** The portrait and tablet precision trials saw the footer announce success while the header was saving. The later [save checks](../../../../../tests/playwright/fjordfall/movement-switch.spec.ts) require the workspace result before claiming success. A blocked save can still delay fresh paper.
- **What did the walk change?** The phone view of the trout at (8.5, 5.5) was nearly edge-on. Fixing just the preview failed again after Move here changed the available height. The [camera test](../../../../../packages/tests/fjordfall/scene/build-camera.test.ts) follows the same trout through both sizes and checks the sight line past the trees. Replaying showed both feet and paint. Foliage still crosses part of the chase view. Keep the camera fixed for manual taps even if a tail clips the edge.
- **Have I reached the water by the rock?** Three swimmers saw 7 m and continued trying to advance toward the bank. The [directions](../../../../../tests/playwright/fjordfall/swim-directions.spec.ts) now say Nearby alongside the bearing and distance. This uses the existing 12 m water search from the grid origin. Arrived still means within 1.5 m of the actual point. The independent challenge still uses 10 m. The [fractional pin check](../../../../../packages/tests/fjordfall/play/exploration-map.test.ts) covers rounding. At 568 × 320 the longer message pushed Clear waypoint into Follow fish. Both hands now have room at 480 × 320 and 568 × 320.
- **Is my bird on the tree?** At (5.3, 10.8) a landscape player chose Height 2.6 m and predicted a perch. The [move preview](../../../../../tests/playwright/fjordfall/placement-adjustments.spec.ts) now shows the distance above the treetop and explains how to reach Height 0 m. The imported original bird kept its coordinates and attached part when moved to the perch. A flight from rest now explains the lift input. The two players who chose the other pine still missed the landmark.
- **Did my repaint survive?** On 7ccf7338d the desktop and tablet replays showed purple and blue on the raised second resident. The phone landscape player kept both swimmers one metre apart. The orange reverse was still visible after Apply changes. The [selection check](../../../../../tests/playwright/fjordfall/selection-visibility.spec.ts) explains the tradeoff. Turning to the painted side can show the other fish instead. Check the edited face in the editor. On a fresh pair the two library cards appeared in a different order, so a coordinate replay selected the striped thumbnail and was excluded. Reusing the original starting profile confirmed Stay nearby on the intended unstriped resident only.

## Two camera failures from final review

- **Driving.** At 390 × 844 the fourth creation stopped against the third. A pink surface obscured the entire scene. The offset dropped to zero because a touching face measured 0.1499999999999993 m from a 0.15 m lens. The [chase check](../../../../../packages/tests/fjordfall/play/walker-camera.test.ts) now distinguishes contact from overlap using the same tolerance as the vertical collision check. The exact replay kept the rider and the road visible after Gas and two seconds later.
- **Adjusting a spot.** In the cove, tap in Top view and choose Water, or change Height through Air in Right view. Both could move the whole preview off-screen. The [placement check](../../../../../packages/tests/fjordfall/scene/build-camera.test.ts) now considers a changed floor as well as a changed map point. The placement outline returned to view in both browser replays. The angle and zoom stayed fixed. This does not address clipping a tail after a deliberate tap near the edge.

For the cove comparison tap empty ground first. A tap on the creation itself did not reproduce the failure. At 900 × 768 in Chromium the two versions proposed the same coordinates, (6.5, −10.5) for Water and (0, 7.5) at height 4 for Air. Only the revised build showed both outlines after the adjustment. Right view deliberately shows the narrow edge.

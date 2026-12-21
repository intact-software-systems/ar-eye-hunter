# The Art of Simplicity · Changes and evidence

[Plan](../../../../../plans/active/fjordfall-the-art-of-simplicity.md) · [Cold baseline](baseline.md) · [Inventory and open checks](../surfaces/README.md)

## Shared controls and screen edges · 1A, placement portion of 1B

| Decision | Frozen comparison | After |
| --- | --- | --- |
| Put the preset and thickness together so the rounding choices fit. Keep the subject in the scene. | [320 portrait](baseline/320-shape.jpg) and [844 landscape](baseline/844-shape.jpg) exposed just 9% and 68% of the row. | [320](changes/shape-320.jpg), [480](changes/shape-480.jpg) and [844](changes/shape-844.jpg). The full row and selected Block preset are visible. |
| Fit the camera to the available stage. Move the paired zoom controls and Angle below the subject when the side tray narrows the scene. | [480 landscape](baseline/480-preview.jpg). The stage ended at x = 280. Angle reached x = 289.84 and intercepted Cancel. | [Folded](changes/angle-480.png) and [expanded](changes/expanded-480.png). The centre remains clear, the zoom pair stays together and the actions are separate. |
| Use the shared select treatment and existing spacing, type and focus variables. | A WebKit size check measured 21 px for Creation size. | [Expanded controls](changes/expanded-480.png) and a minimum 44 px browser assertion for the select. |

The first revision clipped the preset and split the zoom controls. Independent review caught both. The final [placement](../../../../../tests/playwright/fjordfall/quiet-placement.spec.ts) and [shape](../../../../../tests/playwright/fjordfall/quiet-shape.spec.ts) checks ran alongside quiet workshop, short workshop and workshop fit. All 22 Chromium and WebKit cases passed. The production build and app typecheck passed. Existing large-chunk warnings remain. Focus was inspected on Angle after a directed keypress. Full keyboard order and enlarged text with Shape open remain in the accessibility pass.

The simpler layout keeps rounding and cancellation visible without a new tray. It still leaves two broader decisions for the following work. Which action makes a creation move, and which screen will return after cancelling?

## Drawing and returning · 1B, 1C and 3A

Opening More tools used to shrink a 346 px sheet to 234 px in landscape. Build and Guide disappeared from folded paper on short screens. Compare [before at 844](changes/before-paper-844.jpg) with [after at 844](changes/paper-844.jpg) and [before at 320](changes/before-paper-320.jpg) with [after at 320](changes/paper-320.jpg). The marked sheet stays 346 px in landscape. Eraser, Make 3D and the tray switch remain reachable. At 320, starters on expanded blank paper still reserve some space until the first mark.

- Preserve paper coordinates. After switching to Brush the old orange swatch position still chooses orange on eight sizes. Material clears the 95 px width check.
- Keep Make 3D as the everyday route. Remove the active Draw button and competing Create 3D route on ordinary solo paper. A different model can be resumed without replacing it. Keep room and active edit controls independent.
- All 25 previously blocked landscape cases and Material passed in 844 × 390 WebKit. Two exact alignment failures in the larger 71-case run led to another adjustment. The 15 focused checks then passed. Independent review found that resuming a different draft could still cause a wrap at 480 and 320.

## Playing and returning · 2A, 2B, 4C and 5A

Seven new browser checks failed on the frozen version. The same invitation to play could mean walking up to a stationary drawing, steering it or becoming a swimmer. Use [Visit nearby](changes/visit.jpg), Steer it or Swim as it according to the actual entry. At the drawing [the action menu](changes/nearby.jpg) acknowledges the visit. Walking away clears it. The offline comparison checks the whole resident list. Build tools opens the inspector. Edit creation works on the drawing itself.

The first pass passed 63 browser checks and 235 focused unit tests. The walk-away and offline check passed again on all three projects. Independent review also found [two visit buttons](changes/two-visits.jpg) together after opening the inspector. The two camera distances require a comparison before removing a route.

Move again and Edit creation originally returned to the expanded inspector on cancellation. Restore the quiet arrival and initiating control when opened there. Keep the inspector when launched there. Back with a changed draft preserves it in Create. Clear the temporary return destination on a different stage, selection, world or placement. The two wrong returns and the jump to Draw with a changed draft failed before correction. Nine checks passed across desktop, tablet and phone including Escape, Back, browser Back and Cancel.

### Review replay

A parked model made [480 landscape](changes/parked-before-480.png) lose 44 px of drawing height and [320 portrait](changes/parked-before-320.png) lose 36 px. On changed paper, Animate, Place drawing and Make 3D all opened the same revision choice. Cancel returned to the same paper. Keep Make 3D and show Resume 3D for the parked model. Keep both shortcuts when they can act immediately. The two sizing checks failed before the change and passed after it at [480](changes/parked-480.png) and [320](changes/parked-320.png).

The [Cancel result](changes/cancel.jpg) once again shows the 18 controls measured on arrival in all eight sizes. Compare [screen load before](screen-load.md) with the first integrated replay below. Counts include swatches, undo and camera controls. Restoring Build and Guide increases the visible count on short screens. The phone still offers 37 controls when Shape is open. That calls for a separate look at which shape tools should appear first.

| Width | Home | Paper | Trout | 3D | Shape | Place | Arrived | Move | Cancel |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 390 | 9 (2) | 24 (1) | 22 (1) | 21 | 37 (2) | 20 | 18 | 20 | 18 |
| 844 | 9 (1) | 25 (1) | 23 (1) | 22 | 37 (2) | 20 | 18 | 20 | 18 |
| 820 | 9 (1) | 32 (1) | 30 (1) | 23 | 41 (1) | 20 | 18 | 20 | 18 |
| 1366 | 9 (1) | 34 (1) | 32 (1) | 22 | 42 | 20 | 18 | 20 | 18 |
| 320 | 9 (2) | 24 (1) | 22 (1) | 21 | 35 (2) | 19 | 18 | 19 | 18 |
| 480 | 9 (2) | 25 (1) | 23 (1) | 20 | 33 | 20 | 18 | 20 | 18 |
| 568 | 9 (1) | 25 (1) | 23 (1) | 20 | 33 | 20 | 18 | 20 | 18 |
| 640 | 9 (1) | 28 (1) | 26 (1) | 23 | 37 (2) | 20 | 18 | 20 | 18 |

### What review changed

- [Watch and Visit nearby](changes/watch.jpg) now explain different results. Watch frames the resident from a distance and leaves the explorer in control. Visit nearby puts the explorer within reach. For swimmers the direct action swims as the resident. The wider view keeps Follow fish separate. Where both actions steer or both meet the companion, keep one. A parked edit no longer offers an action the session will refuse. All three cases failed before correction. The final 27 cases and separate companion check passed.
- Returning through Try it or Save as new was still losing the quiet destination. Both nested cancellations failed in WebKit. Scope the return to the same edit through its temporary preview. The [21 checks](../../../../../tests/playwright/fjordfall/return-to-placement.spec.ts) include changed previews, full resident comparison, restored focus and reopening the original home and name. All passed.
- The seven live room examples and designer promotion passed. Ten first-visit and offline checks passed at 1,981,219 compressed response bytes locally. An early production replay started before its preview was available. All 110 connection failures passed when rerun. Five landscape cases remain open in the separate nine-case cross-check. These concern face finishes, windmill motion, rule saving, Rain preview and the Stop instruction.

## A swimmer returns home · 4B

All four explorers chose Swim to return after walking. All four accepted a different home 21.4 m away. [Previously](changes/return-before.png) that choice had no way to recover the resident’s old water and swim routine. Direct Undo was available but would also undo the body changes.

[Portrait](changes/return-choice.png) and [landscape](changes/return-wide.png) now distinguish Preview previous home from New swim settings. Keep the current drawing and legs. Take speed, swim path, personality, rest settings and home from the same swimmer’s immediately preceding land transition. Show [the water preview](changes/previous-water.png) before asking for Move here. No automatic rollback. A different world edit, shared session or reload ends the offer. Once opened, the preview survives offline restart. No saved format changed.

- The original custom-swimmer and return checks failed. The [browser journeys](../../../../../tests/playwright/fjordfall/movement-switch.spec.ts) and [resident tests](../../../../../packages/tests/fjordfall/world/relocate-resident.test.ts) exercise cancellation, stale history, unrelated changes, refusal, retry, offline resume and a deliberate new home. All 26 browser cases and 121 focused unit tests passed.
- Separate product and code reviews found no blocker for this return. A follow-up combined steering on land, returning to the previous water, [diving](changes/dive.jpg), moving and reopening offline. All four layouts kept the same ID, home, legs, speed and swim settings. The wider question of explaining terrain and scale before a change remains with Powers.

## Room for the model · 3B and 6B

At 390 × 844 the [first revision](changes/first-390.jpg) showed 37 controls in Shape, two partially visible, and 385 px of canvas height. [Putting the everyday choices first](changes/shape-390.jpg) leaves 33 visible controls, none partially exposed, and 452 px for the model. Keep the existing scroll and one-tap specialist actions. Another disclosure would slow down drawing. The 480 layout kept 33 controls.

With a long name and text enlarged to 20 px, [the 480 landscape preview](changes/large-before.jpg) clipped labels. The first layout correction also let Try it cross Painted side. The next version passed 32 browser checks, including changing thickness on three models, switching through Paint, Parts and Powers and undoing the edit. Both engines cleared the button and select overflow scan across six sizes. Review identified two further checks. A camera label cannot prove that the model stayed framed. The temporary hint after Focus must also fit when just the buttons enlarge.

## Building in landscape · 5C and 6A

| Reproduced at 844 × 390 | Decision |
| --- | --- |
| [Add action crossed Save](changes/logic-blocks-before.png) by 24 px. | [Keep both targets clear](changes/logic-844.png). Use compact gaps on short screens. Remove the stale 52 px top offset. Check the edges of both buttons. |
| [Stop](changes/world-effects-before.png) was outside the viewport. | [Scroll the instruction](changes/stop-844.png) above the measured sticky bar on selection. Check keyboard focus separately. |
| Just 21% of [Rain](changes/template-before.png) appeared. | [Reveal the selected sample](changes/rain-choice-844.png) with the weather control. |

All three cases failed on the earlier preview and passed on the revision. Eighteen checks covered all three projects including the repeated landscape variants. Six additional checks covered [tracing a crane](changes/crane.png), [following a belt](changes/belt-steps.png), trial exit, rule changes and [visiting a world](changes/visiting.png). These separate checks leave the combined machine and companion journey open for a dedicated replay.

### Review replay for Shape and world effects

Keyboard activation hid Rain entirely and left only 36% of Warmth visible. [Keep the keyboard choice in view](changes/warmth.png) while taps show the instructions. With enlarged buttons the Focus hint crossed its control by 17 px. Increasing root text as well pushed the hint 15.5 px beyond the canvas. [Share the available width](changes/focus.png) and shorten the visible hint when space runs out. Keep the full accessible name. The [enlarged workshop](changes/large-after.jpg) also passed the primary placement fit check.

The three failing checks passed after correction. The 27-case replay and three additional activation checks passed. Comparing images before and after switching tools gave identical final bounds for the trout (273 × 105), car (273 × 155) and house (273 × 204). While the canvas resized, the model moved less than 10 px from centre and changed scale by less than 10%.

# Predicting the next action

Keep the Phase 8 freeze. These are focused follow-ups to [the creation and play trials](world-play.md). Preserve the original scores. Physical devices and unaided human trials remain pending.

## What a player must be able to tell

- **Where will my fish live?** In the landscape placement trial, three successive water suggestions moved the proposed home from 16.5 to 18.1, 19.3 and 20.6 metres from the rock. The player gave up. In the separate drawing task, one player swam within seven metres but left home 10.9 metres away. Score a visit and a saved home separately. Retain the ten-metre home criterion and the requirement to draw from scratch for that task.
- **Can I see it fly without saving?** All four flight retries recovered through a hint after entering a stationary test. All four made the same initial mistake. Check the first choice before giving credit for recovery. After cancelling and reopening offline, verify that paper, library and world still match.
- **Which one will open?** All four players expected Continue to offer both Pebbles. It opened the world with the unstriped one selected. Each offline drawing player expected to use My library to find unfinished paper. Check what the player predicts before tapping. Confirm which resident changed and whether the other one survived intact.

Keep these observations separate. A better search cannot make a starter into an original drawing. Reaching a destination does not authorize silently moving a home. A successful Undo can still leave unwanted work in the library.

## Placement and preview on index-CSAThX8h.js

Fresh software players used one task per profile with screenshots and one input at a time. The desktop used 1366 × 768, portrait phone 390 × 844, landscape phone 844 × 390 and tablet 820 × 1180. Chromium touch profiles used taps and mouse drags or holds. Each player predicted the first route and what would be saved. The checks compare IndexedDB snapshots before and after reopening offline. Ignore changes in the Home preview cache. See [the previous protocol](world-play.md).

### Flight without saving

All four chose Play in world first, found Fly under Customise and cancelled. Each used three taps or clicks, with no creative changes, save confirmations or corrections. Desktop, portrait and tablet waited once. Landscape scrolled twice and reported that Take control was below the fold. Two phone players expected to enter the world directly and saw a chooser first. Desktop noticed that Fly now would place a copy. Tablet noticed the added wings and rider. All four predicted that the original would remain untouched. The 490-cell paper, library and empty world matched the starting profile after offline reopen.

The earlier hint helped players recover only after testing a stationary fish. [FJ188](../../../../../docs/decisions/fjordfall/fj188.md) keeps the preview cue visible before that choice. An early version wrapped Drive alone on a third line at 390 px. Use Preview moves on compact layouts and retain the examples in the accessible description.

### Where the fish lives

On the same 844 × 390 scene, Choose spot → Water → Swim offered a 16.5 m home. The old Next water spot increased the distance to 18.1 m. The named suggestion reduced it to 7 m. Export confirmed (−2.5, 24.5). The browser check also returned to the closest point with Undo, verified the no-closer explanation and restored the original manual coordinates for saving. [FJ187](../../../../../docs/decisions/fjordfall/fj187.md) keeps the choice with the player.

All four fresh players with the prepared fish chose Choose spot, then Water, Swim and the named closer option. Each confirmed once and steered without a correction. Each used six taps or clicks plus one key on desktop or one drag on touch screens. All expected steering to leave the saved home beside the rock. Each reopened with one 490-cell Curious swimmer at (−2.5, 24.5), exactly seven metres away. Desktop and tablet expected a map before seeing the 3D preview. Everyone noted the original reference showed buildings more clearly than the rock.

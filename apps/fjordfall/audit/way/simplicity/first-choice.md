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

### Draw a fish from scratch

All four players chose Draw first and used the named placement action. Each confirmed the placement once and expected home to stay put. All four results are partial under the original two-part criterion.

| Layout          | Drawing                         | Saved distance | Inputs and observations                                                          |
| --------------- | ------------------------------- | -------------: | -------------------------------------------------------------------------------- |
| Desktop         | Added a purple stripe to Trout  |            7 m | 11 clicks, a drag and a key. Steered away and saw Away from home.                |
| Portrait phone  | Drew a fish with five strokes   |        10.44 m | 14 taps, seven drags and two keys. One correction after a map tap dropped a pin. |
| Landscape phone | Added an orange stripe to Trout |            7 m | Ten taps and one drag. Entered Swim as it. No separate steering input.           |
| Tablet          | Added a blue stripe to Trout    |            7 m | 11 taps and two drags. Steered with the joystick.                                |

All four reopened with one swimmer at the original home. Portrait improved from a displayed 19 m to 10.5 m. Repeating the game's requested water search on that 315-cell fish returned (−5.5, 27.5) at full size and (−2.5, 24) at 75%. The latter is 6.5 m away. Preserve the player's chosen size and water clearance. Do not resize a drawing to satisfy the benchmark. The other three tasks demonstrated placement with an adapted starter, leaving original drawing unproven.

### Revisiting the missed home

Independent review found that the original half-metre search skipped a valid spot. The failing regression used the same four-by-two-metre profile as the portrait drawing. Refine only a requested closer home when grid snap is off, using the existing clearance check at tenths of a metre around the original result. This examines at most 80 other positions and keeps the chosen size.

On index-HlG7Ed-g.js a scripted replay of the portrait player's inputs through placement and Swim as it reopened with the same 315-cell fish at (−5.1, 27.1), 9.95 m from the rock. The landscape prepared fish replay reopened at (−2.5, 24.3), 6.8 m away. Both matched the saved records offline. These are replays of existing inputs. Keep the independent results above unchanged.

## Returning to work

The first revision identified the Build selection among multiple residents but missed the active swimmer, and the number after a long name was clipped. Review reproduced both problems, then found a third case after driving from an in-world prompt. [FJ189](../../../../../docs/decisions/fjordfall/fj189.md) gives the live target priority. Home also distinguishes a friend’s world from the selected delivery. The world list keeps the friend portrait. Continue shows the selected delivery with a friend caption and restores the friend portrait after deselection. A separate 480 × 320 check caught the end of Continue crossing the button edge. The compact heading now fits without reducing the target.

### Repaint the creature without a stripe

On index-6YUpc5k-.js all four fresh players predicted My library would show the creatures. All four went straight there. Desktop and portrait filled the unstriped fish purple, landscape used cream and tablet used mint. All switched Swim to Fly, corrected the placement to Air and expected the striped fish to stay put. Each reopened with only the second Pebble changed, flying at a height of four metres above (11, −15). The striped fish matched the initial save. Each player noticed the loss of Curious and the extra wings. The move to Air took one correction each.

| Layout    | Inputs                  | Reported confirmations |
| --------- | ----------------------- | ---------------------: |
| Desktop   | 12 clicks               |                      3 |
| Portrait  | 13 taps                 |                      2 |
| Landscape | 13 taps and two scrolls |                      1 |
| Tablet    | 12 taps                 |                      3 |

These tasks exercise library choice. None of those players pressed Continue first.

Four separate reviewers saw only the first Home screenshot for their layout. Asked what Continue would do and how to find another creation, all predicted Build with Pebble and My library for other creations. Desktop and portrait named Pebble · 2. Landscape omitted the number. Tablet explicitly questioned what 2 meant. The middle dot also separates unrelated parts of the card.

After switching the shared duplicate label to Pebble #2, four new reviewers saw the corresponding screenshots from the same saved profiles and answered the same question. All four named Pebble #2, predicted Build in Fjordfall and pointed to My library for a different creation. These were first impressions without interaction. Separate browser checks cover the selected item after Continue, the two library entries and the cover picker.

### Resume a drawing offline

On index-lHUDo3Sd.js all four players predicted Create would open paper, made an orange stroke and reopened offline. Each recognised the unfinished drawing on Home, predicted Continue would open it and finished without searching My library. Each used two taps or clicks, one offline restart and the strokes below. Nobody reported corrections or confirmations. The driver verified the finished drawing on a second offline restart.

| Layout          | Finished drawing | Strokes | Reopened marked cells |
| --------------- | ---------------- | ------: | --------------------: |
| Desktop         | L                |       2 |                    39 |
| Portrait phone  | Triangle         |       3 |                    87 |
| Landscape phone | Peak             |       2 |                    57 |
| Tablet          | Triangle         |       3 |                    50 |

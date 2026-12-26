# Anything, Anywhere · Repair trials

[First attempts](repeat.md) · [Starting saves](README.md) · [Selection and arrival](return.md)

## Find the same spot after drawing

Three fish explorers opened Map to look for the big rock. It showed Spawn, Dock and Cabin. The rock itself was exclusive to Play. It disappeared during placement. Two first attempts finished at a different outcrop. A new simulation test reproduced the missing landmark. Use the visible shore signal for Map and the existing shore eligibility and rock model for placement. Keep the animal animation and branch simulation in Play.

| [Viewing the bank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/rock-near.jpg) | [Looking down](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/rock-overview.jpg) |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The split rock and gold shell are visible above the swimmer.                                                                                                                   | Look for the same shell left of the pine. The large grey rectangle is the cabin roof.                                                                                          |

A focused browser check exported the swimmer at x = −2.5, z = 24.5. The shell is on land at x = −2.5, z = 17.5. Distant fog is disabled while placing on terrain. It returns in Play. An angled view can still hide the creation behind trees or buildings. View gives a local overhead view, including when the player is far from the starting cove.

The initial overview followed each position update and turned a fixed pointer into a drag. Repeated samples at a single screen point jumped from 7.31 to 14.61, 21.92 and 29.23 metres. Keep the view fixed when aiming. A separate regression covers resizing before aiming.

## Keep the save meaningful

An older offline transfer test expected a driving creation to stay one metre above the ground. The preview now refuses that point. Check the explanation, request nearby land, place once, and verify the saved height and ability as well as the transferred artwork. The recovery passed on all three browser projects.

Tests first failed with a missing rock, a rock hidden on the next draw and the pointer drift above. The repaired scene and map run passed 560 tests. The browser check used Try nearby water to recover from a shallow position. Nine browser checks passed. The production checkpoint was 1,991,146 compressed response bytes.

## Walk on the real bank

All four explorers searched Abilities and other tabs before finding Walk. They tried it in the test world and safely changed back. Make the current power visible in Build, direct players from Abilities to Powers, and tell them when applying a change means choosing land or water. The placement decision and the button share the same rule. Keep Apply changes when the resident can stay put.

A new Archipelago regression starts in the water and follows the same resident onto land. It measures speed in Play and verifies Undo against the original world objects. Short landscape checks exposed a clipped Abilities control. After adjustment 45 focused browser checks and 127 unit tests passed.

## Same resident, direct Powers

All four return attempts changed only the plain Pebble. Both library records, both worlds’ paper and the striped neighbour compared equal before and after. My library shows the original drawing, so its orange thumbnail remained even when the resident was repainted. That distinction confused players checking their work.

The tablet player used Powers in Archipelago after reopening. Shape opened instead. The new test failed after Home and reload because Open cleared the newly requested panel. Only discard the previous tray. Keep an explicit request made from My library. All 42 focused checks passed, plus direct cold returns with an Archipelago swimmer on all three projects.

## A car that really floats

Two cars stayed on land when their owners had sailed only in Try Float. Keeping the ability and moving the home are independent decisions. After keeping Float on an ungrouped solo resident on land, Move to water starts an adjustable search. Move here confirms. Cancel keeps the original home. On a dry site the message reports the search limit and offers Keep original spot. Reopening settings keeps Try ahead of Remove. Two explorers had hit Remove at the previous Try position.

Tests first reproduced the absent action and shifted Remove control. Review then reproduced a valid Float resident whose Return home and stored route stayed on land after moving to water. Apply the same transformation as manual placement. The confirmed home and route retain their offsets. The separate dry-world test initially found a generic message where the search explanation belonged. The corrected flow passed 481 focused unit tests and 18 browser checks. Review independently confirmed movement of nonzero offsets and blocked confirmation on dry ground.

## Buttons stay under the finger

After Undo at 390 × 780, the previous layout put 96.36% of Show tools inside the viewport. Movement text wrapped above Stay. The folded controls now measure 51 × 44 and 44 × 44. The original Undo check stayed unchanged. The revised suite checks full visibility, including this viewport. All 36 focused browser checks passed.

Three portrait trials selected Eraser when aiming at Fill. Wake up appeared with the first stroke, moving Fill from x = 119.81 to 100.61. Reserve the space while folded, leaving the unavailable action disabled and hidden. The regression compares the same tap point through first mark and Undo. All 36 drawing checks passed.

The repeat browser run spanning both changes caught the same Undo issue on all three projects, with 205 passes and two skips before correction. The first production measurement after the fixes and the new trial action was 1,992,000 compressed bytes.

## From a test drive to a real home

One landscape player finished with one resident and four parked drawings. They had been playing with each model in a trial. Give a new solo draft in ordinary practice a direct **Place in world** action. This opens placement and still needs confirmation. Preserve the separate rules for resident edits, library copies and power trials.

The missing action failed first. The initial change passed 48 browser checks. Review then found the Testing creation cue disappeared on compact screens. A wider run against the earlier build recorded 267 passes, two skips and this failure. Keep the cue above the five controls and check their bounds across six sizes. All 27 focused trial checks passed after correction.

Both landscape attempts at five creations entered an empty world from Play on the drawing paper. The revised solo shortcut shows a compass and Explore. Resume drawing returns to the parked paper. Review caught a Quick Build hint still pointing to Resume play, and WebKit compressed 51 pixels of label into 44 at desktop width. Updated the hint and preserved the label width. Both failures were reproduced before correction. Six targeted checks passed across the three projects.

## A bank with room to walk

A fresh phone explorer chose Walk and undid it, but stalled after about 0.6 seconds at (15.5, 38). A valid place to stand can still face a cliff. For suggested land sites prefer six metres of clear travel, including clearance from the shell and branch. Fall back to a valid standing site when necessary. Preserve manual aiming. In a replay the revised suggestion at (−3.5, 12.5) sustained 7 km/h for 1.6 seconds. Separate simulation checks covered Walk, Crawl and Drive.

Review found the search centred its clearance check on the wrong bearing after a turn. With obstacles ahead at heading offsets of −0.6 and −0.7 radians, the first suggestion stalled after 2.185 metres and the second overlapped. Use the same heading as movement for the entire check. Both regressions now sustain two seconds of forward movement. All 111 focused checks passed.

## Fresh attempts after individual repairs

These were isolated, screenshot-only agent sessions. Use the [original comparison](repeat.md) for scoring. These probes changed one condition at a time across successive builds. No previous result is replaced. All nine end states matched a separate offline readback.

- Phone 1, 2, 3 and 6 and landscape 4 used `ea6891efd9`. They predate the stable Fill and clearer bank. For 3 the prompt specified the grass between the pine and shore by the cabin. For 6 the prompt explicitly mentioned the bank. These are different prompts.
- Landscape 10 used the direct trial placement action before the compact cue was restored. Five creations were present in Play, all stationary. The subsequent phone 10 run with the Explore fixes (`2ef8c08249`) exercised five different movements and found all five in the library. Walk and Crawl share the stored Drive capability with different gaits.
- Tablet 6 and landscape 1 used the corrected bank and compact cue (`72e3a27aef` with the initial Explore label). The same bank prompt led to a walk followed by one Undo. The original swimmer matched across ID, content fingerprint and water home (13.5, 27.5). Landscape 1 used Swim now and the map. Both phone orientations finished about 11 metres from the shell. The saved fish survived. The desired precision remained unproven.

| Goal | Layout    | Result                                                                                                                                                             | First input | First s | Inputs | Wait s | Total s | Observation                                                                                                                                           |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------- | ------ | ------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Phone     | [Partial](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r1p-21.jpg) | 125 31      | 5.3     | 34     | 0      | 208     | Draw first. Four to swim. Eraser shifted under tap. Turned away several times, rose to approach. Saved near rock, short of intended point.            |
| 1    | Landscape | [Partial](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r1w-25.jpg) | 126 29      | 6.5     | 64     | 0      | 225     | Draw first. Seven including Map. Launched 27 m away, stalled with Ahead showing at 22 m. Saved several times, finished 11 m away.                     |
| 2    | Phone     | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r2p-11.jpg)    | 125 30      | 8.7     | 20     | 0      | 73      | Draw first. Five through Powers. Eraser mis-tap, then Fly on placement and Play with it. Flew from treetop.                                           |
| 3    | Phone     | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r3p-13.jpg)    | 126 30      | 7.1     | 35     | 0      | 88      | Draw first. Four. With the grass specified, zoomed back after overshoot. Saved by pine and cabin shore.                                               |
| 4    | Landscape | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r4w-19.jpg)    | 126 32      | 7.7     | 39     | 0.55   | 125     | Draw first. Seven. Drove sideways. Applied without confirming, reopened Powers, switched to Float and moved. Kept one car.                            |
| 6    | Phone     | [Partial](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r6p-12.jpg) | 175 33      | 6.6     | 19     | 0      | 108     | Edit first. Five through Undo. Abilities detour. Walked briefly at water edge then stalled. Return home and Undo restored swimmer.                    |
| 6    | Tablet    | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r6t-9.jpg)     | 175 31      | 7.1     | 10     | 0      | 75      | Edit first. Five. Confirmed replacing Curious, chose bank, walked and undid with one Undo. Side-on art and vehicle controls felt odd.                 |
| 10   | Phone     | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r10p-19.jpg)   | 111 601     | 7.5     | 52     | 0      | 130     | Create first. Twelve including library. Flew, drove, walked, crawled and dove. Obstructed crawler. Follow removed steering until Become fish.         |
| 10   | Landscape | [Pass](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/r10w-20.jpg)   | 303 287     | 7.6     | 51     | 0      | 126     | Create first. Nineteen. Empty world from Play in Draw, fresh page on Draw. Retried, recovered spawn obstruction and placed five stationary creations. |

## A guide that points the way the fish swims

All nine attempts above preceded this fix. In landscape the swimmer launched 27 metres from the shell and the guide said Ahead. It took repeated turns and saves to close the gap. The camera looks slightly to one side to show the drawing. Map was treating that view as the swimmer’s heading.

Both left-facing and right-facing drawings reproduced the error in the running simulation. A pin ten metres directly along the measured swimming path read Ahead left. The shell read Ahead when it was Ahead right. Supply the swimmer’s heading in Become mode, including when framing a landmark. Keep the angled view and the existing Follow and Shore behaviour. All 107 focused checks passed. A bearing gives a direction. It cannot guarantee deep enough water along that line or room for a large drawing at the shore.

## The last few metres

Another fresh landscape attempt at `346c3214da` followed the original fish prompt. First tap Draw (126, 30) after 8.8 seconds. Four navigation taps to swim via Wake up, then a detour through Map to locate the shell. Forty-three recorded inputs in 228 seconds including tool time. No explicit waits.

| [Guide](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/f1w-guide.jpg) | [Rejected home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/f1w-shallow.jpg) | [Offline](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/f1w-reopened.jpg) |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ahead right at 27 m agreed with the measured swimming direction.                                                                                                    | Turns overshot. Rise helped close the distance to 8 m. Keep here rejected the shallow water.                                                                                  | One swimmer retained its launch home at (22.5, 28.5).                                                                                                                    |

**Partial.** The explorer expected Keep here to move the home. The save was intact and the rejection was correct. Both the tray and a message over the guide told the player to find deeper water. Neither offered a way to choose a nearby spot from that screen.

### Keep nearby

A swimmer can pass through a shallow spot that cannot support a permanent home. Keep the old home. For an individual swimmer, use the water placement search up to eight metres away, check the whole result and show the distance to a valid alternative. Require a second decision. A brief delay protects against accidental double taps. Further steering clears the offer. Return home remains available. A rejected spot with no valid suggestion still leaves the original untouched.

The original landscape test found no recovery action. Two unit tests failed on the absent proposal and the duplicate warning. A deeper swimmer exposed a difference between the water search and the final save at a home depth of 0.6 m. Both now use the same clearance calculation. The focused run passed 505 tests. The desktop, tablet and phone tests cover steering away, confirmation, persistence, 44-pixel controls across four sizes and failed saves. A return test still expected Resume play from Draw. It now uses Explore world.

| [Offer](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/shallow-choice.jpg) | [Confirmation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/shallow-confirmed.jpg) | [After reopening](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/anywhere/repairs/shallow-return.jpg) |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One explanation and a 1.5 m alternative                                                                                                                                  | Saved after the second tap                                                                                                                                                         | Continue returns to the same swimmer                                                                                                                                               |

A fresh landscape explorer started already steering on a shallow shelf. The prompt asked them to give the creature a home as close as possible to its current position and check it on return. First tap Keep here at 6.9 seconds. They chose Keep nearby, reopened and tapped Continue without a wrong turn. Four inputs in 31 seconds including tool time. A separate offline readback found the same identity and drawing at (−17.5, −40.5). The bank can obscure part of the swimmer. This seeded recovery verifies the last decision only. The original fish challenge still needs a complete unaided pass on both phone layouts.

The distance is measured from the point the player asked to keep. A review simulation let the current carry an idle swimmer away. The same proposal went from 7.4 to 8.34 metres from the moving fish. Preserve the chosen reference point. Otherwise a player who waits to read the message could lose the desired spot without touching anything. Clarify that reference in the label. Steering still dismisses the proposal. The seeded screenshots above precede this wording change.

## Engineering checks

The final home logic passed 2,776 Fjordfall tests in 350 files. Test typecheck and repository structure passed. The targeted browser runs spanned 417 detour checks, 177 drawing and return checks, 151 map and swimmer checks, 81 placement and play checks, 18 home checks and three final wording checks. Runs overlap and cover successive builds. The map run skipped two touch-only cases on desktop. The last production build passed all ten first-visit and offline checks with 1,992,654 compressed response bytes on both browser projects, leaving 7,346 bytes under the ceiling.

These checks do not replace the discovery target, physical-device sessions, accessibility observations or owner decision in the [plan](../../../../plans/active/fjordfall-anything-anywhere.md). Keep the feature freeze.

## Release review

The [first ready run](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/50689362115) tested Linux browser builds and the complete PR range. Keep those findings separate from the narrower local checks.

- Selection tests now check which resident stays selected and which actions appear. Rock teardown checks the lifetime of the instances, geometry and material. Three deliberate regressions failed the intended tests. All 62 original-behaviour checks and the changed-range coupling check passed after removing assertions about mock call counts.
- In WebKit a pending canvas touch could produce a second click on Undo after a warning moved the toolbar. The corner test failed eight times. Suppress the synthetic click during placement. Eight repetitions then passed, plus 24 browser and 51 gesture checks.
- The boat test now verifies both dry Blank world and the starter cove. The flying test checks the named new world before leaving a protected game. Stationary treasure uses Keep as is and an explicit one-metre shelf to test deeper water. With Undo enabled the folded tray left just 378 pixels for the canvas at 320 × 568. The revised tray keeps the original requirement above 398 pixels and checks all five second-row controls.
- Wide fonts reproduced clipped world names, toolbars, flight and Face actions and a second library portrait below the screen. Keep the 44-pixel minimum, allow labels to wrap and fit the actions in the available rows. Local Verdana was a stress case. Linux remains a separate measurement.

### Offline download

Both lantern consumers request beacon levels 0 through 2. Low draws the light without a model. The build still emits the fourth file but the offline installer can omit it. Use the generated index in `apps/fjordfall/vite.config.ts`. The first-visit test compares actual responses to the three required files. Keep the artwork, graphics choices, offline tests and size limit unchanged.

| Measured workload                                                    | Before    | After     | Difference |
| -------------------------------------------------------------------- | --------- | --------- | ---------- |
| Two local desktop installations per build, compressed response bytes | 1,992,909 | 1,979,445 | −13,464    |

The original Linux measurement was 2,002,040 bytes on Node 26.15.0. Local Node 26.15.1 used a different environment. The exact reason for the difference is unconfirmed. Recheck with a production build and the server-side response counts in `tests/playwright/fjordfall/first-visit.spec.ts`. Revisit the manifest if an additional quality setting or scene begins requesting the fourth level.

The final local revision included the other layout corrections. All 59 selected browser regressions passed, plus 15 launch and offline checks at 1,979,560 bytes on all three projects. The test typecheck and changed-range test coupling check passed. These results precede the second remote run.

### Narrow landscape and gesture follow-up

In the [second run](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/50693943788) the only remaining Fjordfall browser failure was Camera readability across the three projects. The 568 × 320 screenshot showed extra width in Focus and clipping in Camera. Reproduced with DejaVu Sans regular and bold. Allow width according to each label. At 480 × 320 and 20px text the Camera label still needed 77 pixels in a 63-pixel box. Reserve space for both controls and let the navigation wrap above placement. Expanded the rotation test with that size and Focus. Twenty-four checks passed with each font setup, including the three enlarged-text cases.

Gesture binding crossed the repository complexity threshold. Move the stroke choice alongside extension and completion. Update the live preview once for a changed local stroke. All 51 focused unit tests and 22 touch checks passed. The complete changed-style check, test selection and workspace typecheck passed locally. The unrelated Relic continuity job could not install its browser dependencies after the host package feed returned HTTP 403. Check the replacement run for that result.

The 59-case browser rerun passed. The last local production build passed 15 first-visit and offline checks at 1,979,694 compressed bytes, 20,306 below the ceiling.

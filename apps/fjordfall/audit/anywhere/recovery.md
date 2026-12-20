# Anything, Anywhere · Repair trials

[First attempts](repeat.md) · [Starting saves](README.md) · [Selection and arrival](return.md)

## Find the same spot after drawing

Three fish explorers opened Map to look for the big rock. It showed Spawn, Dock and Cabin. The rock itself was exclusive to Play. It disappeared during placement. Two first attempts finished at a different outcrop. A new simulation test reproduced the missing landmark. Use the visible shore signal for Map and the existing shore eligibility and rock model for placement. Keep the animal animation and branch simulation in Play.

| [Viewing the bank](repairs/rock-near.jpg) | [Looking down](repairs/rock-overview.jpg) |
| --- | --- |
| The split rock and gold shell are visible above the swimmer. | Look for the same shell left of the pine. The large grey rectangle is the cabin roof. |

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

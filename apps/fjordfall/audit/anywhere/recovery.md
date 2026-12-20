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

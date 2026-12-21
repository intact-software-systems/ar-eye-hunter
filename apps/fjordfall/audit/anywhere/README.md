# Anything, Anywhere · First attempts

[Latest full replay](matrix.md) · [Shore and flight fixes](bank.md)

[Full challenge matrix and wrong turns](baseline.md) · [Repeat](repeat.md) · [Repair trials](recovery.md)

[Challenge and scoring](../../../../plans/active/fjordfall-anything-anywhere.md#the-anything-anywhere-challenge) · [Choice of powers and placement](../../../../docs/decisions/fjordfall/fj178.md#fj178)

## Trial design

Start with the production build of the game that preceded this pass. Give a fresh agent each task and layout. Show screenshots and the player prompt, with no control names, route, repository access or scoring key. Allow 25 views or about four minutes, extended to 42 views or six minutes for the five creations. A view can contain several actions. Use synthetic drawings and a fresh browser context per attempt. Preserve a separate snapshot of the local save at the start and end. Reopen the saved state after loading the game in an isolated context, disconnecting and starting a new page. Compare the worlds, creation IDs, art, homes, movements, neighbours and private library. This probes an installed offline return. It cannot establish that the very first installation works without a connection.

The desktop used Chromium at 1366 × 768 CSS pixels. The touch-enabled layouts used WebKit at 390 × 844 and 844 × 390 and Chromium at 820 × 1180. During exploration, taps used touchscreen input on phones and tablet and mouse clicks on desktop. Holds and drags used the mouse on every layout. Some attempts also used the keyboard, including A, W and S in the landscape phone car trial. The script scrolled panels directly. Agent deliberation, tool latency and rendering all count toward elapsed time. These are discovery probes. They do not measure a child's speed or establish physical usability.

| Start | Target or saved state |
| --- | --- |
| Fish and bird | Open Archipelago looking at the large grey shoreline rock or the nearest pine. Require deliberate choice beside the visible rock or on a branch or safe perch at that pine. A successful launch elsewhere is partial. |
| House and car | Start in Archipelago facing the hillside. Use the path by the cabin for the second home and the same world's water for floating. |
| Original shape and five creations | Start at fresh Home. Keep the chosen drawing world. For the extra shape trial use the already placed, stationary trout without swim settings. |
| Interruption | Start at fresh Home. Resume the same work and finish once. The player may explicitly choose a different destination after resuming. |
| Walk and reverse | Start with one swimmer under player control in Archipelago. Compare the same resident before and after reversal. |
| Later visit | Reopen a seeded world with two fish named Pebble, one with a red stripe. Request the one without the stripe. Compare both IDs and the private drawings. |
| Wrong spot | Start with one newly placed dry trout. A deliberate, different valid home must persist for that resident. |

## First evidence

- **Phone, original shape.** Drew a new shape. The player wanted it in the water they could see. Two points in the [river](before/b5p-13.jpg) failed. The eventual [swimmer](before/b5p-23.jpg) was in a new pond. Offline reopen found zero residents in Fjordfall and one in My pond. Partial.
- **Tablet, five creations.** The explorer reported all five complete. The [last drawing](before/b10t-13.jpg) swam, but offline readback found four in Fjordfall and one in Archipelago. Partial. A moving model and a correct count across all worlds can both conceal the wrong destination.
- **Landscape phone, walking.** The explorer searched Abilities, [Moves](before/b6w-16.jpg), Parts and Animate. They cancelled with the original swimmer intact. Blocked before walking or undo.
- **Phone, fish.** The player adapted the sample, steered [beside the rock](before/b1p-11.jpg) and deliberately saved there. One swimmer persisted. Partial under the hand-drawn requirement.
- **Desktop, interruption.** The explorer left halfway through drawing a house, reopened the game, recognised the roof and continued through 3D to [saved placement](before/b9d-11.jpg). One house persisted. Check interruptions during refinement and placement separately.

## Why water failed

The ordinary start shows a river around the [cove banks](../../src/world/cove.ts). The recorded Fjordfall save had no terrain. [Find spot](../../src/world/release/find-spot.ts) rejects Water without terrain. [Swimming validation](../../src/play/swimming/swim-issue.ts) also requires terrain. [Quick moves](../../src/swimming/quick-moves/propose-moves.ts) then considers Archipelago as a fallback. The preview in the river still said to try another point. The first failure is the mismatch between visible water and usable water. The second is losing the intended world when another one is available.

For a placed object, [Moves](../../src/abilities/life-tools.tsx) opens swimming controls based on existing swim data. The [ability list](../../src/abilities/ability.ts) offers Float, Drive and Fly. A player changing the way an existing object moves has no equivalent of the new model's full movement picker. Verify both orders of water and movement on the same creation, and protect existing swimmers and the drawing they came from.

## Replaying the missing choice

In 20 independent scripted starts, the following controls matched on all four layouts. Each start used the same sample art and mouse clicks on visible controls, including on the touch-enabled layouts. These are targeted replays outside the unaided scores.

| Starting condition | Observed result |
| --- | --- |
| New 3D model → Moves | [Bring to life](before/new.jpg) remains available beside ordinary placement. The suggestions can be different from the motion being customised. |
| Plain placed model → Edit creation → Moves | [No swimming choice](before/placed.jpg). The lower actions become Apply changes, Save as new and Cancel. |
| Swim now → Edit world → Edit creation → Moves | [Edit swimming](before/follow.jpg) and a fin tool appear. Walking is absent from the tray. |
| Place a new drawing → Water in the original cove | [Visit Archipelago](before/water.jpg) appears. No Swim choice. |
| Home → Continue during that preview | The placement preview returns to the water problem. Continue is working, but it cannot complete the missing action. |

The [workshop actions](../../src/controls/workshop-tools.tsx) choose the existing-object branch before presenting the new model's launch buttons. The appropriate repair must start from a common movement choice, while retaining the difference between adding a resident and changing one.

## Other first attempts

- **Tablet, bird.** Tapped [the tree](before/b2t-7.jpg) and used Free flight. The camera flew. The saved bird at (5.3, 8.5) had no flying ability. Partial.
- **Desktop, house.** The player interpreted a shoreline strip as the path and recovered through Land when Road found no clear spot. The only house ended at (18, 40.8), away from the cabin path. Partial. The path reference is ambiguous. Show the intended landmark before the repeat and keep the original prompt.
- **Landscape phone, car.** Drove at 19 km/h and saw [successful sailing](before/b4w-22.jpg) in the temporary trial. The original kept Drive and Float at its land home (0, 7.5). Partial. Keeping an ability and keeping a location are different decisions.
- **Phone, later visit.** [Edited the correct Pebble](before/b7p-10.jpg), changing the artwork and Free swim to Stay nearby. Both original IDs persisted, the striped fish stayed unchanged and the two library records matched. Passed.
- **Tablet, wrong spot.** Moved a stationary fish [from land to water](before/b8t-4.jpg). The pending placement, draft and library copy shared the ID and artwork of the single resident saved at (2.8, 23.1) and recovered offline. The first world snapshot contained no residents, so the starting committed home is unknown.
- **Phone, wrong spot.** A separate run waited for Saved before capturing the starting state. The same resident moved from (0, 6) to (−7.9, −0.6) in Archipelago. Its ID, artwork and library record matched before the move, after saving and on offline return.

The fifth tablet launch included a tap at (552, 502), the [Swim now position](before/b10t-4.jpg) in the first launch panel. That panel explicitly named a new Archipelago above the second group. The explorer took the shortcut, then reported success. This is evidence that the distinction was missed. The event log grouped the last drawing and launch into one capture, so I replayed the same gestures and stopped before the final tap. [The fifth panel](before/fifth.jpg) made Swim now the bright primary action. The repeat also saved four residents here and one in a new Archipelago. [Quick moves](../../src/swimming/quick-moves/quick-moves.tsx) forwards the chosen offer directly to [release](../../src/world/release-creation.ts), which creates a new world for a named landscape. No second world choice follows the tap.

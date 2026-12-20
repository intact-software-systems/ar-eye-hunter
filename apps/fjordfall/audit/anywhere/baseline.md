# Anything, Anywhere · Baseline matrix

[Method and targeted replays](README.md) · [Player prompts and scoring](../../../../plans/active/fjordfall-anything-anywhere.md#the-anything-anywhere-challenge)

Production build at `cb9c20f550`. No hints or retries in these scores. Each result links to a frame from the attempt. A partial result is a miss, including cases where the game appeared to work and the intended location could not be established.

| Layout | Pass | Partial | Blocked |
| --- | --- | --- | --- |
| Desktop | 4 | 5 | 1 |
| Phone | 4 | 5 | 1 |
| Landscape | 3 | 6 | 1 |
| Tablet | 3 | 6 | 1 |

### Offline samples

- b5t · [Start](before/b5t-1.jpg) → [Offline return](before/b5t-reopened.jpg) · Archipelago × 1, Fjordfall × 0.
- b2p · [Start](before/b2p-1.jpg) → [Offline return](before/b2p-reopened.jpg) · Archipelago × 1.
- b4d · [Start](before/b4d-1.jpg) → [Offline return](before/b4d-reopened.jpg) · Archipelago × 1.
- b7p · [Start](before/b7p-1.jpg) → [Offline return](before/b7p-reopened.jpg) · Fjordfall × 0, Archipelago × 2.
- b10t · [Start](before/b10t-1.jpg) → [Offline return](before/b10t-reopened.jpg) · Archipelago × 1, Fjordfall × 4.
## Reading the evidence

The first input is in CSS pixels from the top left. First and total times are seconds from opening capture, including agent deliberation, tool overhead and rendering. Wait is the sum of explicit wait commands. Inputs count all gestures, keys and reopen commands, including artwork and exploration. These are raw interaction records. They cannot reliably identify intent, isolate UI latency or give navigation-only counts. Use the separate [scripted budgets](../way/budgets.md) to compare known routes. The notes record observed wrong turns and recoveries. Player belief is only known where reported.

Trials 1–4 opened Archipelago. The camera faced the landmark for the fish and bird. The path by the cabin proved ambiguous. Trial 5 began at Home. Trial 6 started while swimming. Trial 7 used a seeded return with two orange creations called Pebble, one striped. Trial 8 started with a misplaced stationary resident. Trials 9 and 10 began at Home. For trial 10, “here” means the first world, Fjordfall. Starting in a different world by following a suggestion misses that condition.

## First attempts

| Goal | Layout | Result | First input | First s | Inputs | Wait s | Total s | Observation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Desktop | [Partial](before/b1d-25.jpg) | 125 34 | 6.1 | 50 | 0 | 202 | Used map and Follow, saved by a grey shape. Intended rock unconfirmed. |
| 1 | Phone | [Partial](before/b1p-11.jpg) | 125 28 | 11.4 | 10 | 0 | 62 | Used an edited sample. Steered by rock and kept the exact home. |
| 1 | Landscape | [Partial](before/b1w-17.jpg) | 125 31 | 5.2 | 46 | 0 | 178 | Drew and swam. Mistook Cabin marker for the rock. |
| 1 | Tablet | [Partial](before/b1t-18.jpg) | 123 30 | 6.9 | 27 | 0 | 166 | Swam toward rocks after two trips to open water. Exact home by rock unconfirmed. |
| 2 | Desktop | [Partial](before/b2d-8.jpg) | 127 27 | 6.7 | 22 | 0 | 62 | Free flight moved the player. Stationary bird remained. |
| 2 | Phone | [Partial](before/b2p-22.jpg) | 126 29 | 6.8 | 47 | 0 | 169 | Adjusted height to canopy. Free flight left the bird behind. |
| 2 | Landscape | [Partial](before/b2w-22.jpg) | 122 31 | 7.1 | 50 | 0 | 172 | Painted wings opened hinges. Set height to zero on tree. Inviting Skim did not fly the bird. |
| 2 | Tablet | [Partial](before/b2t-7.jpg) | 127 31 | 7.5 | 20 | 0 | 83 | Perched at the tree. Free flight moved camera only. |
| 3 | Desktop | [Partial](before/b3d-17.jpg) | 125 30 | 7.4 | 47 | 0 | 118 | Road failed. Used Land beside another strip. Ambiguous path. |
| 3 | Phone | [Partial](before/b3p-17.jpg) | 125 30 | 6.8 | 63 | 0 | 168 | Switched to Water by accident. Road found no spot. Cancel kept hillside home. |
| 3 | Landscape | [Partial](before/b3w-25.jpg) | 126 28 | 6.9 | 60 | 0 | 181 | Road found no spot. Switched to Land by shoreline. Path unconfirmed. |
| 3 | Tablet | [Partial](before/b3t-24.jpg) | 127 29 | 7 | 50 | 0.5 | 173 | Road failed. Focus recovered blank map. Saved beside unconfirmed shoreline strip. |
| 4 | Desktop | [Pass](before/b4d-17.jpg) | 126 32 | 6.9 | 35 | 0.5 | 139 | Drive into trees obscured view. Float started on land. Moved to water and reversed. |
| 4 | Phone | [Pass](before/b4p-15.jpg) | 125 34 | 6 | 20 | 0 | 97 | Float trial on grass. Repositioned on Water and sailed. |
| 4 | Landscape | [Partial](before/b4w-22.jpg) | 125 29 | 7.2 | 43 | 0.5 | 161 | Sailed in trial only. Drive and Float persisted on land. |
| 4 | Tablet | [Partial](before/b4t-15.jpg) | 126 28 | 7.8 | 25 | 0.8 | 124 | Sailed in Try Float. Kept both abilities at original land home. |
| 5 | Desktop | [Partial](before/b5d-5.jpg) | 565 453 | 8.5 | 14 | 1.6 | 58 | Swam a new drawing in a different world. |
| 5 | Phone | [Partial](before/b5p-13.jpg) | 90 612 | 10.2 | 26 | 0.2 | 122 | River refused placement. Made a different pond. |
| 5 | Landscape | [Partial](before/b5w-5.jpg) | 300 278 | 10 | 8 | 0 | 40 | Drew, filled and swam in another world. |
| 5 | Tablet | [Partial](before/b5t-9.jpg) | 311 667 | 8.6 | 17 | 0.9 | 78 | Water redirected to a new world. Swam in Archipelago. |
| 6 | Desktop | [Blocked](before/b6d-22.jpg) | 175 29 | 8.3 | 32 | 0 | 152 | Try motion sent player to swimming settings. Undo swim removed fish. Redo restored it. |
| 6 | Phone | [Blocked](before/b6p-20.jpg) | 174 29 | 8.1 | 37 | 1.2 | 159 | Move offered path travel. Undo swim removed fish. Redo restored it. |
| 6 | Landscape | [Blocked](before/b6w-16.jpg) | 171 29 | 14.6 | 33 | 0.01 | 121 | Looked through Parts, Moves and animation. No Walk found. |
| 6 | Tablet | [Blocked](before/b6t-14.jpg) | 173 29 | 7.6 | 42 | 0.49 | 162 | Motion conflict. Guide did not lead to Walk. Cancel restored swimmer. |
| 7 | Desktop | [Pass](before/b7d-9.jpg) | 1233 39 | 5.5 | 14 | 0 | 45 | Changed art and swim mode of the unstriped resident only. |
| 7 | Phone | [Pass](before/b7p-10.jpg) | 260 39 | 5.5 | 14 | 0 | 55 | Repainted and changed swim mode. Original neighbour and library intact. |
| 7 | Landscape | [Pass](before/b7w-11.jpg) | 704 33 | 10.6 | 17 | 0 | 71 | Painted purple stripe and set Stay nearby on unstriped Pebble. |
| 7 | Tablet | [Pass](before/b7t-9.jpg) | 705 41 | 6.4 | 13 | 0 | 46 | Recognised the thumbnail. Repainted with mint and chose Stay nearby. |
| 8 | Desktop | [Pass](before/b8d-5.jpg) | 1030 736 | 6.2 | 6 | 0 | 24 | Replaced shallow suggestion with a point farther offshore. Saved. |
| 8 | Phone | [Pass](before/b8p-4.jpg) | 66 777 | 6.6 | 3 | 0 | 16 | Moved out from behind trees and saved with same ID. |
| 8 | Landscape | [Pass](before/b8w-4.jpg) | 778 166 | 5.9 | 4 | 0 | 24 | Moved same fish into shallow water. |
| 8 | Tablet | [Pass](before/b8t-4.jpg) | 485 1152 | 6.7 | 4 | 0 | 22 | Selected Water, chose a point and saved. ID and artwork matched the pending placement, draft and library copy through offline return. Starting committed home unknown. |
| 9 | Desktop | [Pass](before/b9d-6.jpg) | 550 450 | 13.1 | 19 | 0 | 74 | Recognised roof after Home and restart. Finished and saved. |
| 9 | Phone | [Pass](before/b9p-5.jpg) | 102 614 | 7.9 | 20 | 0 | 66 | Recovered roof after reopening. Finished and saved. |
| 9 | Landscape | [Pass](before/b9w-11.jpg) | 300 279 | 8.5 | 20 | 0 | 71 | Home then reopen. Continue restored fish body. Finished in a new Archipelago. |
| 9 | Tablet | [Pass](before/b9t-4.jpg) | 313 670 | 7.7 | 15 | 0 | 52 | Recovered the roof, finished the house and saved. |
| 10 | Desktop | [Partial](before/b10d-12.jpg) | 583 448 | 8.5 | 64 | 6.2 | 139 | Four here and two elsewhere, including an unintended sample. |
| 10 | Phone | [Partial](before/b10p-16.jpg) | 101 605 | 7.9 | 57 | 0 | 150 | Left Fjordfall on first launch. Six starters in Archipelago. House stuck, added a boat. |
| 10 | Landscape | [Partial](before/b10w-13.jpg) | 335 285 | 7.4 | 43 | 0 | 111 | Reported no wrong turns. Four at home, fifth in Archipelago. |
| 10 | Tablet | [Partial](before/b10t-13.jpg) | 306 673 | 15.4 | 50 | 0 | 144 | Fifth creation saved in a different world. |

## Separate control checks

- On every layout, Home → Continue restored Paint during refinement. A second run chose Air then Land before Home → Continue. All eight runs finished with one resident. Each corrected placement saved at height zero. These cover both interruption points independently of how early the unaided player left.
- All 158 surrounding phone and tablet browser checks passed on this build. They include rotation, returning from tools, Back during placement, saving a swimmer, keeping home and repeated drawing. The tests followed known paths. A passing route to Archipelago cannot establish that a player can swim in the original cove.
- Two new phone checks failed on the missing Powers control, once at Make 3D and once on editing the stationary resident. [The existing Moves tray](before/placed.jpg) also lacks Swim after ordinary placement. For the swimmer, the same tray offers swimming settings but no simple switch to Walk. There is no direct recovery in that tray for the resident.

## Order of repair

Keep the workshop caller and subject stable, then make all seven movement choices visible together. Check a change on the existing object, including whether it needs a new home, before writing anything. Treat the cove water as a placement and play problem in its own right. Keep explicit world selection. Test the resident's world and coordinates even when a preview or a launcher appears to work.

## Replaying the wrong turns

Replayed recorded inputs on the unchanged build in fresh contexts with the same starts, omitting deliberation. Replays are diagnostic and do not replace scores.

| Goal | What repeated | Shortest recovery observed or remaining limit |
| --- | --- | --- |
| 1 · Phone | The edited starter swam again. The saved point differed by about 0.9 m with different timing. | Steering then keeping home can work. No proof of a hand-drawn start by that rock. |
| 2 · Desktop | Same stationary bird at (5.4, 8.4). | Free flight operates the camera. A launch with Fly can start elsewhere but does not establish a flight from this perch. |
| 3 · Phone | Same hillside house at (−6.1, −17) after Cancel. | Land lets the player point again. No confirmed placement by the cabin path. |
| 4 · Landscape | Drive and Float again persisted at (0, 7.5) on land. | Reposition → Water → tap a spot → Keep here worked on desktop and portrait phone. A trial cannot stand in for a new home. |
| 5 · Tablet | Empty Fjordfall and a swimmer at (17.5, 27.5) in Archipelago. | The launch succeeds in another world. No supported cove swim found. |
| 6 · Tablet | One swimmer remained at (13.5, 27.5). | Cancel kept it safe. On phone and desktop Redo recovered the fish removed by Undo swim. Neither taught walking. |
| 10 · Tablet | [The fifth launch](README.md#other-first-attempts) repeated the split between worlds. | The group heading names a different world. A single prominent shortcut still crosses the boundary. |

The additional replay pass covered all remaining misses. In all, we replayed 25 complete input sequences and the separate tablet fifth launch. All four attempts at goal 10 reproduced the same counts in each world. Desktop had four in Fjordfall, one swimmer in Archipelago and an extra stationary sample in Archipelago 2. Portrait phone moved to Archipelago on the first Swim now and ended with six there and none at home. Landscape phone and tablet each left four at home and one in Archipelago. The replays confirm the counts but cannot establish what each player intended when tapping.

The birds, houses, cars and original shapes reproduced their saved positions and movement choices across the missed layouts. Every blocked walker still ended as a swimmer. Steering with different timing changed some saved positions, particularly the desktop fish. For this reason exact targeting must be tested with a deliberate placement choice independently of the final camera view.

The resident regression test exported the stationary resident and the linked private drawing before opening its workshop. A diagnostic run with the original Moves label failed because Swim was absent. The new Powers checks then failed on the missing category. Keep the later assertions about identity, water, saving and offline return as acceptance criteria until they run successfully.

For the repeat round, record the first useful action, navigation inputs excluding art and exploration, and the explorer’s expected save destination separately. Compare outcomes with the original attempts. Do not infer an improvement in navigation time from these raw counts.

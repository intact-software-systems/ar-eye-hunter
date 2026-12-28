# How much work did each attempt take?

[Cold results and screenshots](baseline.md) · [Paired routes](route-comparisons.md) · [Earlier interaction budgets](../budgets.md)

The largest repeatable cost was changing the swimmer back. Even the two shortest attempts took 12 route taps and saved a different home. In contrast, all four house moves took the same three route taps. The difference there was in framing the scene, with three to six zoom corrections before choosing the grass.

## How to read the counts

Use the goal number and layout suffix to match each row to the baseline on build `6dcbb25753`. The suffixes mean desktop (d), portrait phone (p), wide phone (w) and tablet (t). The sequence preserves the order of the recorded commands. Each letter is one attempted input. Classifications use the goal, prediction and frames around a batch. They are judgements where several actions preceded one screenshot.

- **Route** counts all navigation taps (N) plus confirmations (C), including detours, Undo, exits and verification after reopening. **Confirm** counts the C subset. These accept a preview, replace a power, apply edits, commit a home or launch a saved copy. A direct autosaved edit has no separate confirmation.
- **Create** (A) includes strokes, tools, swatches, shape and movement settings, and attempts to change machine rules or paint. It counts effort even if the mark was invisible or the change was cancelled.
- **Move** (M) covers practice, play, aiming, camera, map and position inputs. **Scroll** (S) is an explicit container scroll request, even if ineffective. **Reopen** (R) is a scripted page close and offline restart. Route + Create + Move + Scroll + Reopen equals Inputs.
- **Correct** counts lowercase letters already included in those columns. These mark identifiable detours, ineffective attempts and framing corrections described below. A zero means none assigned under that rule. It cannot rule out hesitation, fine steering corrections or mistakes between screenshots. Requested Undo and Cancel are ordinary route taps.
- **Keys** overlaps the sequence. One key chord, timed press or text insertion counts once. Each drag or hold likewise counts once regardless of duration or number of points. Taps used mouse clicks on desktop and emulated touch elsewhere. Every drag and hold used the mouse API. Scroll used the nearest scrollable container. Explicit waits in seconds are in the [baseline tables](baseline.md#shape-flight-and-swimming). Sampling, input duration and tool time are excluded from waits.

For a recount, read each local `tmp/any/base<id>/events.jsonl` in order. Take the action before the prediction separator, split batches at semicolons and trim. Exclude start, end and wait. In 4w the last line contains only an end marker and save prediction. The 14 real inputs end with Up and Go. The separate offline readback adds no explorer inputs.

| ID  | Sequence                      | Route | Short | Create | Correct | Confirm | Move | Scroll | Reopen | Keys | Inputs |
| --- | ----------------------------- | ----: | ----: | -----: | ------: | ------: | ---: | -----: | -----: | ---: | -----: |
| 1d  | NAAAAAAAAAAAAAANNNC           |     5 |     5 |     14 |       0 |       1 |    0 |      0 |      0 |    0 |     19 |
| 1p  | NAAAAaAAANNNaCAM              |     5 |     5 |     10 |       2 |       1 |    1 |      0 |      0 |    0 |     16 |
| 1w  | NAAAAAANNNACAM                |     5 |     5 |      8 |       0 |       1 |    1 |      0 |      0 |    0 |     14 |
| 1t  | NAAAAAAAANNNCA                |     5 |     5 |      9 |       0 |       1 |    0 |      0 |      0 |    0 |     14 |
| 2d  | NNMMN                         |     3 |     3 |      0 |       0 |       0 |    2 |      0 |      0 |    0 |      5 |
| 2p  | nnNNN                         |     5 |     3 |      0 |       2 |       0 |    0 |      0 |      0 |    0 |      5 |
| 2w  | NNMN                          |     3 |     3 |      0 |       0 |       0 |    1 |      0 |      0 |    1 |      4 |
| 2t  | NNMMN                         |     3 |     3 |      0 |       0 |       0 |    2 |      0 |      0 |    0 |      5 |
| 3d  | NCMMMMMMMMNMMMMNMNMNMMMMMMMMC |     7 |     3 |      0 |       0 |       2 |   22 |      0 |      0 |   19 |     29 |
| 3p  | NCMMMNMMMNnMnMMMMMMMnCMN      |     9 |     3 |      0 |       3 |       2 |   15 |      0 |      0 |    2 |     24 |
| 3w  | NCMMMMMMMMMMNMMMMNMMCNMN      |     7 |     3 |      0 |       0 |       2 |   17 |      0 |      0 |   14 |     24 |
| 3t  | NCMMNMNMMMMC                  |     5 |     3 |      0 |       0 |       2 |    7 |      0 |      0 |    0 |     12 |
| 4d  | CNNmNmNMMNCM                  |     7 |     7 |      0 |       2 |       2 |    5 |      0 |      0 |    1 |     12 |
| 4p  | CNCnnMMNNSMMMMNNSNSmmmmNCNmMM |    13 |     7 |      0 |       7 |       3 |   13 |      3 |      0 |    6 |     29 |
| 4w  | CNCnnMMMCNmmMM                |     7 |     7 |      0 |       4 |       3 |    7 |      0 |      0 |    1 |     14 |
| 4t  | CNNSNmNMMNmCM                 |     7 |     7 |      0 |       2 |       2 |    5 |      1 |      0 |    0 |     13 |
| 5d  | NSmmmmmmMCN                   |     3 |     3 |      0 |       6 |       1 |    7 |      1 |      0 |    0 |     11 |
| 5p  | NmmmMCN                       |     3 |     3 |      0 |       3 |       1 |    4 |      0 |      0 |    0 |      7 |
| 5w  | NmmmmmmMCN                    |     3 |     3 |      0 |       6 |       1 |    7 |      0 |      0 |    0 |     10 |
| 5t  | NmmmMCN                       |     3 |     3 |      0 |       3 |       1 |    4 |      0 |      0 |    0 |      7 |
| 6d  | NSNNAAAAANACC                 |     6 |     6 |      6 |       0 |       2 |    0 |      1 |      0 |    0 |     13 |
| 6p  | NNNAAAAAANACCRN               |     7 |     6 |      7 |       0 |       2 |    0 |      0 |      1 |    0 |     15 |
| 6w  | NSNNAAAAAAAANACCRNSN          |     8 |     6 |      9 |       0 |       2 |    0 |      2 |      1 |    0 |     20 |
| 6t  | NNNAAAANACC                   |     6 |     6 |      5 |       0 |       2 |    0 |      0 |      0 |    0 |     11 |
| 7d  | NNACNCNMNNACNCNM              |    12 |     8 |      2 |       0 |       4 |    2 |      0 |      0 |    2 |     16 |
| 7p  | NNACNCNMNNACNCNM              |    12 |     8 |      2 |       0 |       4 |    2 |      0 |      0 |    0 |     16 |
| 7w  | NNACNCNMMNNACNCNMRN           |    13 |     8 |      2 |       0 |       4 |    3 |      0 |      1 |    2 |     19 |
| 7t  | NNannnACNCNMNNACNCNMNMNMMMN   |    18 |     8 |      3 |       4 |       4 |    6 |      0 |      0 |    0 |     27 |
| 8d  | NNNACNMMMNAAAR                |     6 |     2 |      4 |       0 |       1 |    3 |      0 |      1 |    3 |     14 |
| 8p  | NnnMNAAARN                    |     5 |     2 |      3 |       2 |       0 |    1 |      0 |      1 |    0 |     10 |
| 8w  | NnnMNNANMMNCNAAAAAAA          |     9 |     2 |      8 |       2 |       1 |    3 |      0 |      0 |    1 |     20 |
| 8t  | NnnMNAAAR                     |     4 |     2 |      3 |       2 |       0 |    1 |      0 |      1 |    0 |      9 |
| 9d  | NNAaaaaaSAANSSN               |     4 |     2 |      8 |       5 |       0 |    0 |      3 |      0 |    5 |     15 |
| 9p  | NMNN                          |     3 |     2 |      0 |       0 |       0 |    1 |      0 |      0 |    0 |      4 |
| 9w  | NNANN                         |     4 |     2 |      1 |       0 |       0 |    0 |      0 |      0 |    0 |      5 |
| 9t  | ANn                           |     2 |     2 |      1 |       1 |       0 |    0 |      0 |      0 |    0 |      3 |
| 10d | NARNAAA                       |     2 |     2 |      4 |       0 |       0 |    0 |      0 |      1 |    0 |      7 |
| 10p | NARNAA                        |     2 |     2 |      3 |       0 |       0 |    0 |      0 |      1 |    0 |      6 |
| 10w | NARNAR                        |     2 |     2 |      2 |       0 |       0 |    0 |      0 |      2 |    0 |      6 |
| 10t | NARNA                         |     2 |     2 |      2 |       0 |       0 |    0 |      0 |      1 |    0 |      5 |

## Shortest safe comparisons

Short counts route taps for the shortest supported path below, holding the starting scene and goal fixed. A comparison assembled from observed steps is a candidate until replayed in that layout. Short excludes optional verification. It is neither a global minimum nor a count of avoidable taps. A shorter route can require harder steering. Equal counts can conceal a wrong destination.

1. **Rounded drawing, 5 observed.** Start drawing → Make 3D → Shape → Try round body → Use shape. Draw before conversion. The phone colour attempt moved the palette and Smooth missed during preview. Only Smooth was recovered. Wide needed the clipped preview control but no extra route tap.
2. **Flight trial, 3 observed.** Bring to life → Fly → Cancel. Phone added Try it and Back. Wide used W during practice.
3. **Fish, 3 inferred.** Bring to life → Swim now → Keep here after steering to the rock. This allows the same intermediate automatic home as the actual runs. No explorer proved a map-free approach. Desktop opened and closed Map twice. Phone used Return home twice during approach and repeated the save-area tap before a saved frame. The exact commit within the last batch is uncertain. Wide checked the home after overshooting. Tablet used Map and Swim nearby. Desktop and Wide used steering keys plus ArrowDown and Enter in Map. Phone used only the map keys.
4. **Pine, 7 reconstructed from desktop and tablet.** Use shape → Bring to life → Fly → Preview here → Choose on map → Preview here → Keep here · Take flight. Zoom and aim before returning. Position only exposed coordinates. Desktop also tapped below the preview controls during the Fly batch, with no distinct result, then flew with W. Tablet missed a drag. Both phones used Fly now, then Edit and Reposition to recover. Portrait entered height twice with select-all, insertion and Tab each time, stalled on Go and missed the pine. Wide stalled on W and Go before Up. Matching seven taps there still required a second saved home.
5. **House, 3 observed.** Move again → Move here → Undo. The 18 zoom taps are framing corrections. Desktop's ineffective scroll stays in Scroll. [Direct placement](../../../../../tests/playwright/fjordfall/direct-placement.spec.ts) also checks identity after Undo.
6. **Pebble, 6 observed.** My library → Edit in Archipelago on Gallery 2 → Paint → Powers → accept replacement → Apply changes. Fly is creative input. Preserve both decisions about losing Curious and saving. Phone checked Continue and Wide checked the library and visited after reopening.
7. **Swimmer, 8 historical.** Edit → Powers → accept Walk → Choose land → Move here → Play with it → Edit → Undo, choosing Walk and moving on the bank along the way. [Earlier goal 6](../../anywhere/matrix.md) restored the swimmer in all layouts. This comparison ends at restoration and assumes no intervening edits. A new live swim after restoration remains unverified here. All four instead replaced movement twice. Desktop and Wide used W. Tablet backed out of Walk to inspect Parts and returned to Powers. Later Walk ashore and Swim again could only return to the new home. [Travel ashore](../../../../../tests/playwright/fjordfall/travel-ashore.spec.ts) starts that switch with gait already available.
8. **Play and draw, 2 inferred.** Play with it → Draw, moving the explorer first and making a mark afterwards. The [paired arrival check](baseline.md#paired-replays-on-the-portrait-phone) distinguishes visiting from steering. Both phones and tablet retried Play through the object menu. Desktop and Wide additionally edited the fish to fly. Desktop used W and R and Wide used D.
9. **Machine, 2 inferred.** With Animate already visible, change Bounce, then Undo → Play. Tablet proved restoration but chose Back into the draft. The live return comes from the other layouts. For a preview without a temporary saved change, the shortest demonstrated route was portrait's Reposition → Cancel → Play (3). Wide painted instead. Desktop opened Rules and attempted five ineffective trigger keys (ArrowUp, Enter, Home, Enter, ArrowDown) before changing the rule, cancelling and entering the world.
10. **Interrupted drawing, 2 observed.** Start drawing → Continue across an offline restart. Wide reopened again to verify. [Placement and refused saves](route-comparisons.md#interruptions-during-placement) have separate scripted evidence.

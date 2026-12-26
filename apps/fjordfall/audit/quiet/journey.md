# Twelve steps with one maker’s world

A scripted [Clarity Challenge](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-quiet-interface.md#the-clarity-challenge)
on the production build at 000987d455 used Chromium touch emulation,
390 × 780, Low graphics and reduced motion. A temporary instrumented
[fish, bird and house journey](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)
held portrait throughout, tried a different body and turned the house
twice to face the water. These measurements precede the launch Position
control and the history follow-up below.

| Step and sampled screen         | Taps | Other input        | Buttons now / scroll | Stage / clear % | Primary button      |
| ------------------------------- | ---: | ------------------ | -------------------: | --------------: | ------------------- |
| 1 Fish on paper                 |    7 | 3 strokes, 1 fill  |              20 / 15 |         74 / 74 | Make 3D             |
| 2 Workshop before opening Shape |    3 | 1 preset selection |               20 / 0 |         77 / 75 | Bring into my world |
| 3 Swim on dry land              |    2 | —                  |                9 / 0 |         31 / 29 | Choose world        |
| 4 Archipelago preview           |    3 | —                  |               13 / 0 |         38 / 36 | Keep here           |
| 5 Swimming away                 |    1 | Hold W             |               13 / 0 |        100 / 84 | Keep here           |
| 6 Bird on paper                 |    6 | 2 strokes, 1 fill  |              20 / 15 |         74 / 74 | Make 3D             |
| 7 Flying above the fish         |    7 | Hold R             |               17 / 0 |        100 / 82 | Keep here           |
| 8 House rotated on bank         |   12 | 2 strokes, 1 fill  |               17 / 0 |         75 / 70 | Keep here           |
| 9 House after Redo              |    3 | —                  |              33 / 17 |         31 / 31 | Play · Enter world  |
| 10 Advanced after typing        |    2 | Height 0.1 m       |               17 / 5 |         45 / 40 | Keep here           |
| 11 Placement after hiding tools |    2 | —                  |               16 / 0 |         82 / 76 | Keep here           |
| 12 Offline Continue on paper    |    5 | 1 stroke           |              21 / 15 |         74 / 74 | Make 3D             |

## How to read the numbers

- Taps count pointer presses on controls including colour and tool
  choices. Each row measures the task and samples one named screen.
  Step 9 counts Move again, Undo and Redo. Steps 10 and 11 happen
  between Move again and Undo. Graphics setup, inspection via Worlds →
  Export → Close, offline switching and reload are excluded. The script
  could scroll controls into view automatically. It cannot measure
  human hesitation, wrong turns, help, scrolling effort or later recall.
- Buttons include disabled ones whose centres hit the button or a child.
  Scroll counts other visible-layout buttons whose centres were outside
  a scrollable ancestor, excluding the workshop behind a modal. Fields,
  disclosure summaries and covered controls are excluded. No sampled
  state had two visible buttons marked primary. This styling count
  cannot establish which choice a maker notices first.
- Stage is active canvas area as a percentage of the viewport. Clear
  samples hits every six CSS pixels including the draggable fish layer.
  Controls such as the stick occupy some of the difference. The actual
  paper square took 50%. Shape opened at 45 / 41 with 32 buttons and
  five more by scrolling after undoing Block back to Round. The narrow
  swim preview and open Advanced both miss the editing space target.

## What the world remembered

Draw another reached fresh paper in one press. Draw mine dismissed the
starter invitation. Bring to life first offered Fly now even for the fish.
Swim offered a different world and preserved the pending drawing. The
[separate dry trial](water.md) covers the wrong turn. Keep here appeared
twice per animal, first to enter Play, then to keep its new home.

The exported fish and bird shared (13.05, 27.53) with the bird at
height 5.70 m. The house stood at (14.5, 37.5) facing north. Only its
height changed. Undo restored all three original objects and Redo survived
offline restart with all three updated homes and the fourth sketch.
[Turning while steering](../../../../packages/tests/fjordfall/play/keep-here.test.ts)
has separate coverage. This browser flight only ascended.

Undo also reopened detailed tools without being asked. The stage fell
from 79% after Keep here to 31% even after explicitly hiding tools.
Redo left the inspector open, exposing terms such as Trace signal.

## Follow-up on the same house

| Undo before                                                                                                                                                                 | Undo after                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Inspector open](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/undo-before.jpg) | [Selected house with Show tools](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/undo-after.jpg) |

The [arrival regression](../../../../tests/playwright/fjordfall/quiet-arrival.spec.ts)
failed because Show tools was missing after Undo. The build tray now owns
both the confirmation and its open state. Replaying the full journey left
17 buttons in view, zero scroll-only buttons and 83 / 82% stage / clear
after both Undo and Redo. Show tools brought back the inspector. History
kept it open once requested. The repeat included one extra optional
Position tap in flight. The exported residents and unfinished sketch
again matched after offline Continue.

Two keyboard checks initially lost focus. Undo placement removed the
button under the keyboard. The last Redo disabled the focused button.
The former now hands focus to Show tools, the latter to the available
history action. Holding Enter cannot trigger that opposite action.
The eight focused browser checks passed on touch Chromium and phone WebKit.

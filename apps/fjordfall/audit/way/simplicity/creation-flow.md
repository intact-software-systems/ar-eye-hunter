# From paper to a place in the world

## Before the change

Four independent screenshot-only players on c1d8ae810 drew a creature, shaped it and flew it. All four chose Make 3D, Bring to life and Fly now. Nobody used Move & play. Three tried Smooth. Players still described a blocky shape or had difficulty seeing what changed. Each offline profile contained one flyer.

| Screen          | Taps | Drags | Other input | Cells |
| --------------- | ---: | ----: | ----------- | ----: |
| Desktop         |   10 |     4 | 2 keys      |   164 |
| Portrait phone  |   10 |     4 | 1 hold      |    84 |
| Landscape phone |   10 |     5 | 1 hold      |   177 |
| Tablet          |   11 |     3 | 1 hold      |    36 |

The placement path moved across the screen. These are the top left corners of the three successive buttons in CSS pixels.

| Viewport   | Make 3D   | Place preview | Place here |
| ---------- | --------- | ------------- | ---------- |
| 390 × 844  | 338, 752  | 4, 756        | 263, 796   |
| 844 × 390  | 748, 309  | 544, 346      | 722, 48    |
| 820 × 1180 | 703, 1132 | 8, 1123       | 698, 201   |
| 1366 × 768 | 1005, 720 | 1214, 611     | 1094, 716  |

A landscape player drew a fish, swam within 6 m of the rock and correctly expected the original home to remain. A tablet player starting with a prepared fish used Keep here and reopened 7.07 m from the rock. Both corrected course after using the landmark chooser. Native popup contents were outside the screenshot driver. See the [previous attempts](draw-and-place.md) for the practice and steering misses.

## Changes to test

Keep Make 3D under the same finger when tools open. Continue toward the lower right through Place preview and Place here. The [browser check](../../../../../tests/playwright/fjordfall/creation-flow.spec.ts) measures the right and bottom edges independently, allowing for the footer. It also goes from the first mark to live flight without opening the pose editor.

Swim nearby is the highlighted travel choice when available. Visiting a landmark still needs an explicit choice to move home. After placing a stationary creation, Powers explains how to steer. Choosing a movement returns emphasis to playing it.

The feature freeze continues. These browser observations do not cover real phones, real iPads or unaided first-time human players.

## Expanded tools and return paths

The expanded drawing header also offered Animate. It opened the same workshop as Bring to life but returned to paper, changing the instructions for getting back to placement. Removing that shortcut also removes the flag that reopened the dialog after a mode change. The distinct Pose editor remains available for motion previews and postcards. A parked swimming preview still has its own Place in water action in 3D.

Three prepared fish attempts landed more than 16 m from the rock. All three replaced a rejected pin, then measured from the replacement. Lead the rejection message with the route to place the original closer. Keep the warning about losing edits before asking anyone to cancel. A copy still needs a clear bank.

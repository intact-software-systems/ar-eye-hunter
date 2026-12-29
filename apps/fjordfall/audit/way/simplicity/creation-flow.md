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

## Fresh attempts at previously missed goals

Each goal that had a miss in the [previous challenge](draw-and-place.md) ran on all four layouts. These are focused results. They cannot establish a ten-goal score. Details include [Anything, Anywhere](creation-anywhere.md) and [Simplicity](creation-simplicity.md).

| Goals                          | Desktop | Portrait | Landscape | Tablet | Total |
| ------------------------------ | ------: | -------: | --------: | -----: | ----: |
| Anything, Anywhere 1, 2, 6, 10 |     2/4 |      2/4 |       3/4 |    2/4 |  9/16 |
| Simplicity 3, 4, 8             |     2/3 |      2/3 |       1/3 |    1/3 |  6/12 |

The same subsets previously scored 4/16 and 5/12. The sample is small. Each attempt used a fresh screenshot-only agent and an isolated profile. Chromium used Mesa on desktop (1366 × 768, mouse), portrait phone (390 × 844), landscape phone (844 × 390) and tablet (820 × 1180). The latter three used emulated touch taps and mouse drags, holds and scrolling. Tool and rendering delays count towards elapsed time. Native option selection by touch was unreliable through the driver.

Simplicity 3 and 8 used index-B2qVWOpc.js. The other goals used index-ByZBKuK2.js after the compact layout correction, removal of Animate from paper and revised copy warning. Each profile reopened offline. Saved world objects and drawings matched. Only home view records differed for the walking, five-creation and draw-another tasks.

- All eight birds flew. Four homes matched the intended pine at (5.5, 8.5). The other four landed on a neighbouring tree. The same trunk-only reference is ambiguous from overhead.
- All four hand-drawn-fish tasks reached the rock but kept the first home. One used a starter. Visiting does not meet the saved-home criterion of 10 m from (−2.5, 17.5). All four players correctly predicted this distinction.
- All four played with a creation in the world and drew another. Three walked a swimmer on land and undid the change. One walked in practice only. In all four, the same swimmer, settings and home survived.
- All four five-creation profiles reopened with five residents. One used a stationary bar in practice without verified world interaction. Two players tried Play before Bring to life and entered a world without the draft. Use Explore world for that action in both Draw and 3D. Keep the existing game, room and resume routes.

## Fresh retries after the warning changed

Four new players started with the prepared fish on index-ByZBKuK2.js. All expected a placement choice, controlled the fish and correctly predicted that travelling would leave home where they placed it. Each confirmed once and reopened with a single 490-cell swimmer. Desktop, portrait and tablet followed the revised warning to place the original. Landscape entered placement directly. The reference showed buildings more clearly than the rock.

| Layout    | Inputs                          | Corrections | Reopened position | Distance to rock |
| --------- | ------------------------------- | ----------: | ----------------- | ---------------: |
| Desktop   | 22 clicks, 5 keys               |           4 | −2.6, 24.7        |            7.2 m |
| Portrait  | 21 taps, 1 drag, 2 keys         |           5 | −3.1, 26.4        |            8.9 m |
| Landscape | 14 taps, 1 drag                 |           2 | −2.5, 24.5        |              7 m |
| Tablet    | 19 taps, 1 drag, 2 keys, 1 wait |           4 | −2.5, 24.5        |              7 m |

This is still a long recovery. Replacing a pin changes the distance being measured. A shallow spot can require another attempt. These retries do not replace the earlier results.

## Five creations after relabelling Explore

Fresh players on index-DvyuJAfM.js all predicted a drawing canvas and a way to play. None entered the empty world through Explore. Portrait and tablet each used five starters and five powers in 34 taps, four holds and a drag. Each confirmed five starters. Both steered all five and reopened five creations. Land starts still crowded together.

Desktop used 21 clicks, eight drawing gestures, one placement confirmation and five keys. Five shapes survived, but the bar was only tried in practice. Landscape used 21 taps, two holds and twelve drags including nine strokes. The player correctly doubted that the first three had been placed. Only the flyer and driver survived. Keep both attempts partial.

That distinction was hard to see under Testing creation. The trial now says Practice only. The guide explains that Explore leaves the draft behind. The [private course check](../../../../../tests/playwright/fjordfall/private-course.spec.ts) covers leaving without placement and choosing to place. This last wording change has no new independent score.

# Follow the fish

## Before changes · 7ed1f40e75

In a local build I imported Moon lake with two rectangular pools at x = 0
and x = 50. The goal was the eastern pool, near its centre. A script drew
a fish outline with eight line strokes and a fill. A second run used the
starter trout. These are known-control journeys with team artwork.

![A hand-drawn swimmer before release on a small phone](before-swim.jpg)

| WebKit viewport | General placement and cancel | Drawing through Swim | Starter through Swim | Swimming friend preview |
| --- | --- | --- | --- | --- |
| 320 × 568 | 3.7 s | 6.5 s | 5.3 s | 3.9 s |
| 390 × 844 | 3.6 s | 7.0 s | 5.1 s | 3.3 s |
| 1100 × 844 | 2.9 s | 5.7 s | 5.9 s | 4.4 s |

Times include setup, waits and screenshots. All twelve scripts completed.
General placement showed Land, Road, Water and Air. Cancel returned to
Create. The friend preview was a separate choice. In six Swim runs I
checked the exported location after offline reload. All retained x = 48.5.
The eastern pool was reached. The map chose a nearby spot on my behalf.

After Make 3D I used Bring to life → Swim → Choose world → My worlds →
Moon lake → Choose area → map tap → Preview here → Release fish. That
is nine actions, plus Choose spot to see the separate local chart. On the
small phone the Pause button covered part of the fish. An earlier
misaligned fill enlarged a sketch. The action changed to Release at 50%
and the automation failed to find Release fish.

The release preview had no direct way to drag a fish. The local chart
also rejected deep open water four metres from shore even though Play
can start on that bank. A focused test reproduced that rejection. Both
are plausible sources of frustration. Neither proves the cause of the
player's original attempt.

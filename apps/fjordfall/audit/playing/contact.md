# Weight and balance

[The motion study](movement.md) showed the pilot and drawing moving as a
single rigid unit. To compare different feelings of weight without changing
braking distance, open **Bring to life → Drive → Physics → Ride feel**.
Walk and Crawl have the same choice.

Steady keeps the previous behaviour. Light tilts farther on launch and
settles sooner. Heavy follows the same route with a smaller, slower lean.
Weight in kilograms still changes acceleration separately. The renderer
compares the accepted movement with a trailing velocity, so a stopped
or reversing drawing tips the other way. Reduced motion, returning to
the workshop and taking flight clear that history.

The first [presentation test](../../../../packages/tests/fjordfall/scene/travel/ride-feel.test.ts)
observed zero launch tilt. The repeat measured the direction of lean
through acceleration, repeated ticks and an abrupt stop on identical
positions. The fitted undercarriage stayed level. The [phone journey](../../../../tests/playwright/fjordfall/ride-feel.spec.ts)
kept Heavy, reopened the workshop, chose Light and drove a copy without
altering its physical settings.

Review flagged painted wheels tilting with the body. Recheck them against the ground in the contact pass.

## Feet on the road

| The trunk is free | The nose leads |
| --- | --- |
| ![Shoes under both feet](elephant-Walk.jpg) | ![Painted tyres](sports-Drive.jpg) |
| [Original](movement/elephant-Walk.webm) · [Replayed](elephant-Walk.webm) | [Original](movement/sports-Drive.webm) · [Drive now](sports-Drive.webm) |

The original fitted walk put the left shoe under the raised trunk. Two
separate bottom patches now guide the shoe positions on a front-facing
walker. Other shapes retain the ordinary stance. An asymmetric test
caught reversed positions in the travel frame. The repeat checks both
mounts in drawing space.

The unconfigured quick drive now tries the two painted wheels first.
The default for that pair is nose right. Use Drive to choose the other
direction or add a kit. Explicit choices take priority. The first
[quick drive](../../../../tests/playwright/fjordfall/quick-wheels.spec.ts)
exported an extra spoke-wheel. The repeat showed only the painted pair.
The original clip here used the default workshop settings, while the
repeat takes the shortcut without configuring them.

Generated wheel spins now follow accepted ground distance, including
reverse. The [contact check](../../../../packages/tests/fjordfall/scene/travel/road-contact.test.ts)
first measured zero distance. Moving one radius now rolls each tyre one
radian and a brake holds it still under body lean. A hand-edited clip
keeps its own timing. The focused run passed 38 unit checks, 15 WebKit
journeys and both Chromium replays.

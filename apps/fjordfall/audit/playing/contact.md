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

| The trunk is free                                                                                                                                                                                                                                                                                                                                | The nose leads                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Shoes under both feet](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/elephant-Walk.jpg)                                                                                                                                                                   | [Painted tyres](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/sports-Drive.jpg)                                                                                                                                                                           |
| [Original](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/movement/elephant-Walk.webm) · [Replayed](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/elephant-Walk.webm) | [Original](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/movement/sports-Drive.webm) · [Drive now](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/sports-Drive.webm) |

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

## Ride with me

| [Chair before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/movement/chair-Walk.webm) | [Creature before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/movement/imaginary-Walk.webm) |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Riding the seat](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/chair-Walk.jpg)        | [Between two ears](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/imaginary-Walk.jpg)          |

The original chair balanced the pilot on its backrest. The first
[seat test](../../../../packages/tests/fjordfall/scene/explorer/seated-pilot.test.ts)
found a floating speck at 7.5 units. The new seat scores neighbouring
supports on wide drawings and picks the seat at 3.75. Narrow drawings
still favour the high roof. **Bring to life → Drive → Rider** lets the
player choose another side or reach higher or lower in preview.
The [phone check](../../../../tests/playwright/fjordfall/rider.spec.ts)
first found no Rider controls. It now keeps both choices after takeoff,
landing and exit on a 320 × 568 viewport.

The two stills show the turn before the final bump adjustment.
Both Small and Tall riders initially stayed upright after a bump.
The follow-up measures a brief tilt and return to level while the seat
stays attached. Reduced motion skips both tilt effects. These are grip
poses, without hand tracking against a drawn handle. 104 explorer and
travel unit cases and six WebKit journeys passed. Three matched
Chromium captures completed, including the bicycle as a third check.

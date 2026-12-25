# Two return journeys

## A dragon, two paddles and a mill

Draw a square and use **Make it magical → Dragon → Keep idea**. Make 3D,
place it and export a copy of the world for comparison. In Abilities
choose **What if it flew? → Paddle**. The two green side patches
take turns. The pair finder uses the painted patches. It doesn't know
which strokes the player intended as ears. Return without keeping the
swimmer in this dry world. The [wet island test](../../../../tests/playwright/fjordfall/what-if.spec.ts)
covers keeping independent flying and swimming siblings.

From Home open Choose world, Discovery trails and The Mountain Workshop.
Choose the dragon in Your drawing and Start the motor. Walk until the
action appears. Interact, then step back. A personal motor originally
[filled the view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/mill-before.jpg). Moving its right edge just off the
path revealed the paddles across the stream.

[Paper, paddle trial, trail choice, motor, visitor and return to the drawing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/dragon.jpg)

The host shared the mill through Play together. A second browser joined
using a room code. The visitor entered the mill world. Both left the room.
The host opened the original under Recent projects. A comparison of the
parsed world exports before and after the whole journey found no changes.
The [separate contribution test](experiments.md#make-together) covers
the guest offering artwork and the host deciding what stays.

The visitor sees the wheel and only one wing from the starting position
in portrait. Turning the phone sideways shows the whole dragon. A future
framing pass could use this pair as a test for seeing two related objects
together on a narrow screen.

[Visitor looking down the path at the dragon and the mill wheel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/visitor.jpg)

## A day in Fjordfall, again

Follow the [original day](../challenge/day/day.md) with the bird and car.
Give the plush bird a round lagoon roof, a lantern and a nest picture.
Launch the car into the bird's world, drive on painted wheels, take off,
land and visit the whale cabin. Play The Floating Village alone, then
let the guest bring the villager home. Both players saw the win.
Return via the recent project marked Friend’s home. The house preview
retained its roof, paint, flowers, lantern and picture. The export had
both creations. Re-enter at 320 × 568 and 844 × 390.

[Driving, flight, cabin, solo win, guest win and the bird's house](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/redo.jpg)

These are scripted Chromium journeys at phone dimensions using two
browsers and a local in-memory server. The dragon uses the assisted
drawing route. The bird and car use recorded pencil strokes. The
[sculpture](sculpture.md) and [animation](movement.md) comparisons
exercise more varied outlines.

## Installation and motion

| Production preview                   | Gzip response bytes, including offline installation |
| ------------------------------------ | --------------------------------------------------: |
| Before this work                     |                                           1,979,060 |
| [After packing only](packing.md)     |                                           1,918,974 |
| All five initiatives at `39a1eec0ee` |                                           1,933,200 |

Both WebKit and Chromium measured the same final total. The six
[first-visit checks](../../../../tests/playwright/fjordfall/first-visit.spec.ts)
passed, including closing the installer, making a drawing and returning
home offline. The final margin is 66,800 bytes. This measures compressed
HTTP response bodies. Storage on disk and browser memory are different
quantities. The audit pictures and movies stay out of the installation.

The combined build passed 2,565 unit tests across 323 Fjordfall files.
The last WebKit run covered 48 checks across the 17 changed solo browser
specifications. Two Chromium checks with the local server covered a guest
receiving a paint change and offering a saved drawing for host review.
The first combined run exposed a stale expectation about the contents of
a travelling pose. The regression now checks that both spring values and
the turn angle are zero in straight travel, that room frames omit them,
and that all other collision and movement fields match the undecorated ride.

At the mill, approach the example motor from spawn, activate it and
sample 180 consecutive animation frame intervals. Chromium with Metal
at 390 × 844 on this Mac measured a median of 16.7 ms at both settings.
The 95th percentile was 16.7 ms on Low and 16.8 ms on High. This short
stationary sample measures callback timing. It cannot establish GPU cost,
battery life or physical phone performance.

## What remains unknown

The [first-time player trial](../worth-showing/field-trial.md) still needs
willing participants and real phones. No player observations were
collected. In particular we don't know whether someone will discover a
second use without prompting or recognise the toy as their own.

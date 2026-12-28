# The way my drawing moves

## Air and water · 2D

In the [Animation Challenge](movement.md) the hand-drawn bird, dragon and teapot
all flew with the same fitted feathers. The jellyfish could swim, but its bell
moved like a fish's tail. Keep the player's silhouette and let them decide
what propels it.

The first frame after take-off turned the loaded feather by 1.55 radians
(89°). It now takes 12 simulation ticks to unfold. Touching down halfway
reverses that same hinge from its current opening. The support follows the
hinge even if the feather loads mid-flight. With reduced motion the wing
opens or closes without flapping. A separate reversal test found the pilot
had no bank signal unless the drawing had a turn joint. Fitted wings now
use the same accepted heading changes as companions.

Under Bring to life → Swim → Personality, choose **Pulsing** on any
drawing. The bell contracts over 15 ticks, then refills over 45. On its
own it surges from 35% to the chosen speed and coasts back down. Steering
still gives the player direct control. Both paths use the same water and
obstacle checks. The ordinary swimmer keeps its bend on turns. Choosing
a personality avoids guessing which drawings are jellyfish.

Before the change a finless swimmer had no stroke clock and its measured
half-width stayed at 2.20 units. The new tests check contraction and release,
rest under reduced motion, world validation, a faster squeeze than coast,
and timing independent of fin accessories. The swim, swimmer motion and
travel parts suites passed 48 checks after the player banking fix.

## The last little wobble · 2E

In Actions → Animate, select an unkeyed part, choose Follow turns and
keep the joint. Leave **Trail** for a steady follow, choose **Soft** for a
floppy ear or scarf, or **Firm** for an antenna. **Stop following** removes
the spring and leaves the piece still. The existing contact picker keeps
the hinge on the fixed body. A recorded clip keeps its own controls.

Validation first rejected the new setting. After admission, the joint
stopped exactly at zero without swinging through rest. The two damped
springs now sample accepted turns at the physics step. A dead band removes
the final tiny drift. They share the 30° joint limit. On the test route
the firm joint rests by tick 90 and the softer one by 180. A camera fixed
to a spring initially diverged from its part by 0.45 radians in reduced
motion. Like Trail, a player-authored spring keeps its physical rotation
in both modes so the camera and drawing agree.

109 parts and turn tests passed. Phone WebKit switched a dragon wing to
Soft, stopped it, undid, chose Firm and recovered the choice after offline
reload. The other wing's Flap clip was intact. Physical device feel remains
unmeasured.

## My way of moving · 2F

In Animate, **Borrow movement** lists whole clips for a whole drawing or
part clips for a selected joint. Select a motion and replay it on the target
before copying. The picker names unmatched joints. It never adds blocks,
parts or rules. A separate clip on the recipient can be retimed, reversed
or keyframed. Existing clips require an explicit Replace action. Transport
mechanisms stay in their fitting tools.

Phone WebKit first reached Animate with no borrow action. The next run
previewed a bird's hop on a robot, cancelled, copied, doubled the playback
speed and reopened the world. The robot kept its grid, and the bird kept
both its hop and its wing. Review also caught a second bird in another
world disappearing when it shared the robot's local ID. A failing picker
count reproduced this. Excluding only the actual source object fixed it.
The full phone route passed again with both local IDs present.

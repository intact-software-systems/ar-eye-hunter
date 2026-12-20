# Truly Alive · Movement studies

## Wing and landing on the unchanged build

The same [butterfly](drawings.ts) went through Drive → Berry → Wings and
wheels → Choose world → Fjordfall → Start driving. I chose Take flight,
then Land. Both WebKit runs reported 4.0 m and 0.0 m at the two stops.
The profile was 390 × 844, reduced motion, fresh browser storage with
service workers disabled. In the second run I blocked only the feather
request to see the built-in procedural substitute.

| State | Blender feather | Procedural wing |
| --- | --- | --- |
| Air | ![Feathered](modelair.jpg) | ![Plain](plainair.jpg) |
| Land | ![Folded feather](modelland.jpg) | ![Folded substitute](plainland.jpg) |

The [Blender source](../../../../assets/3d/feather-wing/README.md) passed
the repository artist check. Both shapes hinge and keep their wheels in
the same places. The feather tips give a clearer folded outline, but add
dark bands that compete with this butterfly's own wings. Keep the existing
choice of painted wings and the local fallback. This comparison gives no
reason to add another model to the download.

## First observations

In the dragon's manual phone flight, Forward, Climb and Descend ran into
each other. The octopus preview started with Curious and a fish's tail
wave. A bell pulse is already available for a jellyfish. Neither setting
isolates an octopus's trailing arms. A drawing's name is an unreliable
way to choose its anatomy. Let the maker choose.

## Rippling · 3A

Animate → Swim → Personality → Rippling uses the bottom 55% of the
drawing. The wave travels down the arms and changes phase across them,
leaving the painted head still. Separate marks meeting at a seam share
one phase. This is a visual curl. An arm cannot reach around a particular
rock or grab an object. The autonomous swimmer follows a winding course.
A chosen route and manual steering still decide where it goes.

The first mesh check found the head moved. Next, a regression test found
that Rippling followed exactly the same path as Curious. After correcting
both, 36 mesh and swimming tests passed. A 390 px browser check reproduced
clipped text on Watch demo. Buttons now wrap at their natural widths.
Both WebKit checks passed, including the 320 px controls and a released
Rippling swimmer after an offline restart. Older builds may reject the
new personality in a saved world.

## Same route, different weight · 3B, 3D and 4A

Open Animate → Walk, Crawl, Drive or Fly. Use Ride feel to compare Gentle,
Bouncy, Heavy, Sneaky, Silly and Graceful. The practice run starts again
when its model changes. Steady removes the setting. Keep for later writes
the chosen feel to the original. A launch uses it on the new copy.

Each pose takes the accepted travel speed and a fraction of the body's
acceleration. The body lifts, settles or sways above the existing support
frame. Leg contact remains in the distance-based foot solver. A wheel kit
has zero extra clearance, so lowering the whole chassis would sink it into
the road. A loaded crane compresses the body vertically by 6% with wheels
and hoist in place. Releasing restores the original height. This is a
visual cue for a suspended load, independent of the payload's mass.

On one identical route the six requested styles initially gave one trace
and the loaded chassis had the same height as the empty one. The revised
27 travel checks distinguish all six in flight and on the ground. They
also check or retain coverage of quiet poses, landing, contact and banking.
Sixteen WebKit journeys passed including a new flight comparison that
exports Graceful and leaves physics unset. The five new values require a
reader that recognises them. No feedback from unaided makers is available.

## Gliding, turning and being noticed · 3C, 3D, 4B and 4C

During sustained level travel, a pair of wings eases out of the beat over
0.6 seconds. A climb or sharp turn brings the beat back. The fitted wings
fold at rest. Steering the front axle uses the heading change per metre
travelled, including reverse. A coupled cart keeps its own steering.
Reduced motion suppresses both flourishes.

A companion with a personality can notice a settled drawing with fitted
wings, even when it lacks separate moving parts. It checks visibility
before inviting the maker, then looks back near the end. Brave waits
about a third of a second and Shy waits 1.3 seconds. Playful sways.
A command clears the invitation. With reduced motion, a still gesture
and the pointer remain. None of this changes the target drawing.

Before these changes the wings kept flapping at the same height range
in a glide and climb, the uncoupled front wheels stayed straight, Shy
responded immediately after the usual delay and the winged visitor was
ignored. All 39 travel and attention checks passed after the fixes.
Ten WebKit journeys passed, including reduced motion, transformations,
offline restart and the swimmer's side trip ashore. Review found no
blocker. These checks cover landing on supported ground. They do not
demonstrate flower contact or a whale crossing a particular canopy.

## Watch the twelve trials

The clips start with the [same strokes](drawings.ts). In the second column,
skip to Bring to life. For land and air, take control, move or climb,
turn left, then stop. Swimmers follow their autonomous preview. These
WebKit runs use 390 × 844 emulation with full motion, captured at
320 × 692. A second pass on touch Chromium completed all twelve trials.
The videos are research material outside the game bundle.

| First build | Movement trial | What to look for |
| --- | --- | --- |
| [Dragon](dragon.webm) | [Silly](dragon-motion.webm) | The flight controls wrap onto two readable rows. |
| [Octopus](octopus.webm) | [Rippling](octopus-motion.webm) | The spotted head holds while the lower strokes curl. |
| [Butterfly](butterfly.webm) | [Graceful](butterfly-motion.webm) | The spare feathers still compete with the drawing. Try painted wings. |
| [Dinosaur](dinosaur.webm) | [Heavy](dinosaur-motion.webm) | The body settles over small feet at the base of the ramp. |
| [Fish](fish.webm) | [Curious](fish-motion.webm) | Control case for the conventional swimmer. |
| [Cat](cat.webm) | [Sneaky](cat-motion.webm) | The gentle sideways shift is subtle in the small preview. |
| [Truck](truck.webm) | [Bouncy](truck-motion.webm) | Extra wheels remain visible beside the painted tyres. Compare Painted wheels. |
| [Castle](castle.webm) | [Heavy](castle-motion.webm) | The opening remains visible between the supports. |
| [Spaceship](spaceship.webm) | [Gentle](spaceship-motion.webm) | Remove wings, climb, go forward and turn with the nose still clear. |
| [Jellyfish](jellyfish.webm) | [Pulsing](jellyfish-motion.webm) | The bell narrows to a sliver as it turns away. |
| [Robot](robot.webm) | [Bouncy](robot-motion.webm) | Watch the antenna. This run uses Round. |
| [Whale](whale.webm) | [Graceful](whale-motion.webm) | Remove wings. The rider sits beside the spray. |

The first wingless whale run [seated the rider on its spout](spout.jpg).
Checking the full width of a rider fixed that case, then hid the rocket's
pilot behind a fin. Drawings at least as wide as they are tall get the full
width check. Replaying both drawings confirmed the improvement. These last two
clips include the seat fix. The other ten capture the earlier movement
slice. Seat, explorer and gait checks passed in 92 cases.

This records an operator's choices. The clips contain labels, timings vary
and the movement trials end before placement. They cannot establish that
someone can identify each style blind. Physical phone performance, silent
observer recognition, a rock-relative dive and a slope traversal by all
three walkers remain unverified.

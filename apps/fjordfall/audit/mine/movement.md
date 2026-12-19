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

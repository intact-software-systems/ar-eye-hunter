# Build Anything, Live Anywhere

## 3A–B · Make enterable

Draw a house, then choose **Build → Landscape → Create terrain → Make
enterable** in a solo world. Try the front at X 0, Z 4 in Coordinates.
Try different door positions and widths, add side windows and choose a bed.
Build room makes one undoable edit. Walk straight ahead from the starting
point. Turn round and leave by the same door.

The picture is a stencil. The preview maps its front paint onto a small
grid of terrain materials. Fine lines can disappear, so compare before
building. A timber frame carries the lintel. The back, side openings and
open skylight share the same blocks inside and out. The original drawing
stays editable. Beds copy a placed drawing at half size or use a starter.
They stay passable, including when moved to the door. In a companion's
resting place search, a bed attracts walkers. A drawing named Window has
the same effect at night, and a metal drawing attracts a flyer. These
are preferences within range. Walls can still keep a friend away.

The initial browser check could not find Make enterable. WebKit then
built from a trout drawing and undid the change. Simulation walked through
a doorway in both directions. Review exposed an unprotected game start
and a wide bed too close to the wall. The revised checks cover both.
All 16 focused room and resting-place checks passed, as did app typecheck.

## 3C–D · Up to a treehouse or down to a cellar

Choose a 6, 8 or 12 m room, check the fit of a placed drawing and make
the doorway wider if needed. The check uses the drawing's upright body
size, excluding motion attachments. Treehouse adds a raised deck and
Cellar cuts into the ground. Both have a broad three-step approach.
Castle adds stone turrets. Use **Landscape → Landmarks** for Arch,
Turret and Balcony. Repaint or save these drawings in the usual library.
The decorative arch is passable across its full width, including columns.

The first simulations stayed at ground level, lacked turrets and missed
the oversized occupant. Three more walks now reach the expected heights
and return outside. Separate arch copies have independent paint. All 23
focused tests passed. Two phone WebKit journeys passed including a
treehouse reload. Reload already returned to the editor on this path,
so the test now checks the saved world there directly.

## 3E · The way home

Use Ground tools to Paint a connected Road beneath both ends of a
resident walk or post delivery. Keep its surface level on bridges and
through tunnels. Both endpoints opt in. The courier follows side-adjacent
painted cells and waits if a piece is missing. The search checks up to
512 cells within the existing 48 m endpoint limit and retries interrupted
routes once per second. Existing explicit Move paths keep their waypoints.

A U-shaped road initially delivered straight across grass with or without
a broken link. Now the courier visits the far bend before delivery and
waits on a broken road. All 32 focused tests passed.

## 3F · All aboard

In a Blank world choose **Post line** at X 0, Z 7. Build a railway or
cable car and choose Ride in Play. The drawing runs 10 m towards −Z,
waits 1.5 seconds at each end and carries the village's visible post
parcel. This is a delivery token in solo play. Use the far stop's editable
**Creation arrives** rule to start a machine instead of flashing its
lights. Place a 12 m treehouse with a 4 m doorway at X 0, Z −9. Step
off and walk up the stairs. The flying carriage stays level above flat
terrain and the treehouse has its own raised deck.

The first runs missed Post line and the parcel. A waiting harbour boat
also halted unrelated traffic. Tests caught a detached cable, a station
too close to a full-width train and a phantom delivery without a sender.
The repaired route keeps passenger and mail aboard if the far stop is
gone. The editor and simulation are separate, so we tested deletion
before Play and retraction by a timer during the trip. The passenger
can get off safely at home. All 47 focused tests and three WebKit phone
checks passed, including export of the trout line. The ride, arrival
rule and walk upstairs ran in simulation. App typecheck passed.

## Window paint and long approaches

Review found two choices missing from 3B–C. **Paint windows** opens
a six-square brush on both side walls. Try Leaves above an Air opening.
Select **Approach → Ramp** for a treehouse or cellar at X 0, Z 1. This
voxel ramp gains one block every two metres. Stairs gain one per metre.
The ramp uses the same collision and walking rules as the stairs.

The first three regressions found missing paint and two ramps that
would cross the spawn pad. All 50 focused tests now pass, including
walks both ways. The phone test first failed to find Approach. After
adding the tools, the test tried to open the same export dialog twice.
It now checks both stairs and paint in a single export after reload.
After correcting the test's wall coordinate for the initial X 3 plot,
all three WebKit phone checks and the app typecheck passed.

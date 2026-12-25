# Making and revising a creature

## Before · 7ed1f40e75

A frozen production build, fresh profiles, reduced motion, local WebKit
at 320 × 568 and 390 × 844, then desktop Chromium at 1366 × 768.
These probes stop at the first ambiguous step. Timings include navigation,
automation and captures. Three desktop steps exceeded a 3.9 second limit
in the first parallel run. Replayed serially with Metal and a longer wait.

| Row | Goal and attempt                                                                                              | Observation                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 05  | Start a purple creature with a square body. Make 3D → Shape → Shape by touch → tap centre → Pull → Keep edit. | The bump survives. Turning requires finding empty space. The canvas fills 53% and 58% of the phone viewport. No named top or rear view here to check the other side.                        |
| 09  | From the trout, Place in world → Draw → Make 3D → Place in world.                                             | Back in placement after six actions from a fresh sketch in 3.6 / 3.7 / 3.5 seconds. This control leaves the drawing unchanged. It cannot establish that a tail edit preserves the location. |
| 12  | Try the trout → Make 3D → Place in world → Place → Move.                                                      | Blocked after five actions. Move opens a path ability and asks for speed. This does not reposition the object.                                                                              |
| 13  | Try the trout → Make 3D, then Bring to life and Keep for later for Fly and Drive. Choose Swim.                | Ten actions to reach the swimming screen. It asks for water. The screen does not demonstrate the three movements together.                                                                  |

[Raised patch in the original editor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/old320-5face.jpg)
[Back at the placement controls](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/old320-9return.jpg)
[Move opens the path tool](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/old320-12move.jpg)
[Trying Swim after wings and wheels](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/old320-13mix.jpg)

## The one-eared creature · phase 4

Use Shape → Shape by touch. Raise a cheek with Puff, then choose View.
A labelled cube follows the model. Turn from anywhere with a drag or
use the arrow keys. Front, Side, Top, Rear and Fit give repeatable views.
Resume shaping takes you back to the same patch at its original angle.
Turning cannot change the pending edit. Review caught a second input
arriving during a drag. Changing modes now interrupts that drag.

The first compact editor occupied only 61.6% of a 320 × 568 phone. With
Hide the model canvas now covers about 74%. Tools brings back brush width,
symmetry and edge protection. Use Pull or Push to change strength. In the
main workshop, Shape → Sculpt offers Pull, Push, Puff, Smooth and Pinch.
Shape by touch also has Bend for moving a tip.

[Compact shape controls with a raised cheek](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/compact.png)

In Paint → Try finishes choose a starting style. Each of the seven choices
sets the surface finish and edge treatment together. Existing protected
colours remain protected. Original restores the initial treatment. In
Parts → Combine select a Wing, then Pair wings. The partner snaps to
the opposite side. Drag the joint and choose Full, Half or Quarter.
The paired choice is optional and limited to side-mounted kit wings.
A blocked partner prevents attachment and explains which side failed.
The existing attachment controls orient parts by face and pivot.
They do not provide free rotation around every axis.

The final replay started with a purple square, puffed the middle twice,
applied Soft toy, fitted both wings and nudged a single ear right. We
inspected all sides, placed the result and recovered all three attached
parts offline. The complete sequence including captures took 8.4 seconds
on 320, 7.1 on 390 and 7.7 on desktop. Only team artwork was used.

[Front of the creature](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/moose320Front.jpg)
[Side view of the cheek](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/moose320Side.jpg)
[Back of the wings and ear](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/moose320Rear.jpg)
[Fitted view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/moose320Fit.jpg)

### Checks and remaining questions

The first browser tests failed for missing View, Puff, starting styles
and paired wings. A later top view exposed an edge-on cube label that
could disappear in WebKit. The revised cube projects each face separately.
All seven focused shaping and fitting checks passed, including Original
then Soft toy, Undo of both wings and cancelling an invalid pairing.

The existing Paint → Wrap flow passed both the offline smooth trout stripe
and untouched opposite face cases. Shape families and full body controls
passed the open mug, bicycle rim, teapot handle and racing stripe examples.
Keeping these tools in the same editor protects undo and precise block
work. Two depth controls were clipped in an intermediate workshop build.
Both viewport checks passed after the toolbar correction.

These runs use known controls. Discovering the gestures unaided and
judging the appearance on physical screens remain open.

## Repeating the four starting probes

Replayed all four paths on each of the same three displays. A known
button sequence completed in all twelve attempts. The distinction between
completion and reaching the goal matters here. Reopening placement from
an unchanged drawing still works. After placing, Move again and Reposition
are now visible next to the path ability. In the intermediate swimming
build the trout still said “Remove other movement before swimming” after
keeping wings and wheels. The swimming and movement checks must establish
any later behaviour changes independently.

A separate WebKit rotation test exposed a 48 px material picker in Draw
on both the baseline and the new 390 px build. It now has 98 px of inner
width with Pencil and 96 px with Brush. The first change caused a second
row with Brush. Reserving a colour between the two scroll buttons kept the
palette in one 56 px row in both modes at ten sampled widths from 320 to
500 px. Smaller screens still use a compact picker.

## Revisiting movement and revisions

Fresh 320 × 568 WebKit runs with reduced motion after the movement
changes resolved the earlier ambiguity.

| Row | Attempt and result                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 02  | Kept Walk, selected Swim and released into Archipelago. The saved swimming copy retained its gait artwork.                                                                          |
| 09  | Parked at X = 12, changed one drawing pixel at the tail, chose Update creation and reopened placement. The block count rose from 2,940 to 2,946. X remained 12.                     |
| 13  | Kept Fly and Drive, then chose Swim. The saved swimming copy had both wing and wheel designs. A wheel design on a fish does not confer driving. The source retains travel controls. |
| 14  | Replayed the swimming companion's Find water, Meet companion and return visit with the phone-sized browser. The remembered home was reachable again.                                |

[Swimming copy after choosing Walk](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/key2swim.jpg)
[Revising one pixel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/key9edit.jpg)
[A swimming preview with wings and wheels](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/key13choice.jpg)

The flight rehearsal, Back, parked preview, reopening offline, editable
pond, rotation, dive and companion checks passed across 13 browser cases.

## Placing and turning kit parts

Rotate part opens three quarter turns. Turn, Tilt and Roll cover the
24 orientations that preserve the block grid. Try tapping beside the
dot to shift a joint, dragging it or using the labelled arrows. Turn view
only moves the camera. Reset returns the part upright and recentres its
snap. The saved model contains ordinary attached blocks. The rotation is
local to the kit preview. Saved donor drawings with their own painted faces
retain the existing attachment controls.

The first ear test showed no change after a tilt. The corrected
preview gives it eight blocks of width after a roll, confirmed after placement. Each
axis preserved the number of occupied blocks in the unit test. Testing
all of the parts domain passed 102 checks.

A native selector failed the repeated keyboard turn check. The explicit
quarter-turn buttons let Enter perform each turn. A full sail facing the
front became too deep on the first turn. Attach part was disabled and the
reason appeared. Three further turns restored the exact original preview
and enabled attachment again. All eleven assembly browser checks passed.

[A rolled kit ear with the joint moved to the right](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/turned-ear.png)

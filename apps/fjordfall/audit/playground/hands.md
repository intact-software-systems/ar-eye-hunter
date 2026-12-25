# The Power of My Hands

## 1A · Shape in Play

Before, Actions → Edit creation → Shape → Shape by touch → drag → Keep edit
→ Apply changes → Resume play. The existing Edit replay passed on the
baseline. A 320 px test for a shorter route stopped at a missing Shape.
A direct tap also failed. Now tap the highlighted stationary drawing or
press X, choose Shape, drag and Keep edit. The same editor supports
arrows, steps, cancellation and interrupted pointers. The new route
uses the walking return point and a short still acknowledgement. Play
restarts the local simulation, so temporary motion elsewhere can reset.
Active rides, swimmers, shared worlds and adventures keep existing controls.

[Five drawings](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/shape.jpg) in the same browser as [the baseline](drawings.md).
Open, drag and return at 390, then 320. Dragon, elephant, sports car,
octopus and scribble. Eight of ten first attempts worked. Pull on the
octopus reported no room at both widths. Switching to Bend kept the
tentacles editable in both reruns. Earlier rejected previews left the
drawing intact. The modal shows the model over the dimmed world. It
does not show contact with neighbouring objects during a drag.

Three Chromium replays passed for keyboard and tap, 320 portrait,
390 to 844 rotation, reduced motion, Escape, one Undo in Edit, offline
reload and a failed IndexedDB open followed by Retry save. Eight patch
tests passed including the rejected pivot and lost animation. The two
reviews led to cancelling a tap on a returning camera drag, checking the
current target and guarding against loss of its track. Existing Create
still opens repair on a loose mount. Play declines that edit instead.

## 1B · Compress and curl

Stretch and Bend already handled extension and a short tip. Squash and
Curl now share the touch and precise silhouette tools. Push an edge
inwards to compress its connected rows. Curl bows a longer section while
holding the base still. A failed hole test caught a reconnect step painting
over empty space. Review caught another case across an empty row. Both are
covered alongside an isolated dot, the opposite edge and the tail base.

## 1C · Turn and refine depth

Draw in space already starts on skin and previews a stroke from multiple
angles. After Turn view, use In − and Out + to move the outer contour.
The anchor and inside of an open handle stay in place. A reviewer flagged
loss of the last outward step, so In stops with one step left. A replay
caught controls obscuring the preview, then moving the canvas under the
finger. A fixed-height tool row keeps the picture and touch surface stable.

The first gesture checks and depth shortcut failed before implementation.
39 geometry tests passed. Eight touch editor tests and three space tests
passed in Chromium, including a cancelled stroke and the offline handle.

## 1D · Suggest a pivot at the join

Combine already snaps, lets the maker nudge the joint, previews a test
pose and detaches by Undo. The gold star now recommends a validated
centre for a roughly round drawing and otherwise a hinge. It checks the
current size and nudge, keeping Fixed and other choices available. The
star originally changed the button name for screen readers. An exact-name
replay caught this. The corrected version exposes a separate description.
Two offline replays passed, including the saved wing, manual override,
invalid nudge, resetting and trying the joint before attachment.

## 1E · Change the pace of a taught movement

The left dragon wing already followed a drag. Recording speed now cycles
between normal, half and one-and-a-half speed. The duration and accessible
description follow the choice. Replacing an existing clip takes a second
press naming the clip. A fresh recording cancels confirmation. Red tests
stopped at the absent speed control and pivot hint. Twelve animation
checks and two joint replays passed, including a slow then quick selection,
explicit replacement of Flap and reopening with the other wing unchanged.

## 1F · Try it alive

Shape now offers Try motion for the current draft. Keep an edit in the
workshop, test Walk, Fly or Drive on the temporary course, then Back
reopens the same draft and its Shape tools. Back leaves history untouched.
Keep ability remains an explicit choice. Invalid proposals use the same
travel checks as the ability tools. The trial uses the local draft, so
unconfirmed drags in the modal stay private until Keep edit.

On a 320 px viewport the first test stopped at the missing selector.
Peer review found the walking trial said Testing Drive. A second failing
check captured that mismatch. Four browser replays passed after correction,
including a W press in each role, returning without adding history and a
subsequent touch edit. The return flag is scoped to world and draft.

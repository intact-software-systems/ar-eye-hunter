# 3A · The view from the workshop

[Village, moving basket and mill](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/framing.jpg)

Read each pair before and after. Left is 390 × 844 High, right is
320 × 568 Low with reduced motion. Same Chromium touch setup as the
[destination inventory](destinations.md). From Home open Little Fjord
Village, Quick build → Village → Lay a pine plank → Resume play. Capture
arrival and the basket after 1.8 s. Open the mill with Start the motor.

The old edge cut through the port light. The new view includes both banks,
the basket, market and port light. The motor and wheel have breathing room.
Both reviewers could read the crossing. One found Pip's smaller face less
legible and noticed Build touching the light. I eased the downward tilt back
and repeated the route. Keep the effect near the bank only. Moving forward
restores the close view and a wall behind the walker limits camera retreat.
The game's collision path and editable geometry stay unchanged.

Four portrait frustum assertions failed before the change. All passed
afterwards along with a blocked-camera check and the six trail checks.
Both browser routes passed. The mill here uses the example motor. The
separate visitor replay is the test for a player's own wide drawing.

## A visitor arriving beside the host

The [two-browser replay](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/return.jpg) exposed a miss. The motor was mostly
outside the left edge for a visitor starting 0.68 m to the right of the
host. A second-player test with a 64-cell wing reproduced it. The camera
now accounts for that lateral start and the projected width of the rotor,
checking the retreat against obstructions. Both players still face down
the path. The replay shows both wings and the wheel at arrival and after
a step left. Two reviewers checked the change. All 13 workshop and trail
checks passed, including a visitor walking forward to the motor prompt.

# Living details

## 6A · Pick an eye

Open **Bring to life → Face → Pick spot → This is an eye**, then tap a
painted dot. The dot supplies its actual visible face colour, including
overpaint. A raised single eye with a gleam blinks in preview. Choose
Details for a smile, gaze or highlights. Pick spot alone keeps existing
expressions and offsets. Pair and the existing position tools still allow
unequal spacing. The shortcut intentionally creates one eye, replacing a
pair if kept. Cancel keeps the previous face. Remove face reveals the ink.

[A single raised eye sampled from a slate dot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/my-eye.png)

The new browser journey initially stopped at the missing shortcut. It now
checks the saved tint, style and original one-dot drawing. Existing WebKit
tests also cover removal, reduced motion, position, repaint and reopen.
The new journey passed in desktop Chromium and phone-sized WebKit.

## 6B · Make a moving part

Select new blocks in **Parts**, optionally name them and choose **Make it
move**. Pick Ear, Beak, Fin, Tail or Wheel. Try angle shows a projection
of the selected blocks at the chosen rotation around the green dot. The
preview stays still until moved. Cancel drops it. Keep motion creates a
single ordinary, editable automatic clip. For a still object use Create
part instead. Motion and light can also change the start to Manual.

For a hinge, select one piece touching a fixed block. The four swings
share the existing clip editor. Their limits are 14°, 10°, 24° and 32°
respectively. For a wheel select surface blocks directly in 3D. Leave a
fixed block behind the centre as the axle. Selecting whole columns can
remove that support. Detached pieces, unsupported wheels, overlapping
parts and moving a face or fin mount are refused before keeping. The
rotation sketch shows the range. It does not check collisions over time.

[Painted teapot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/teapot.png)
[Handle with the Tail motion at 32 degrees](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/wag.png)

The first browser test found no Make it move action. It then caught
the preview canvas covering the choices. A separate regression found
that one block attached only at its side could pass as an axle. The
revised test requires a support along the rotation axis. All 100 parts
tests passed, including the seven new checks.

## 6C · Try it in play

The [teapot journey](../../../../tests/playwright/fjordfall/walking-teapot.spec.ts)
draws the pot, adds eyes and Walk, checks the wheel warning, cancels,
then keeps Tail on the handle. It enters the creation, gets moving and
checks the entire object after an offline reload. Both desktop Chromium
and phone-sized WebKit passed. Face, gait and part clips use existing
fields. A saved pose is unnecessary.

[The teapot walking under player control](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/walking-pot.png)

The captures use simulated phone dimensions. Physical-device and
unaided player trials remain open.

## Return visits

The companion, trick and invention journeys exposed a clipped invitation
when a second learned trick became the favourite after offline recall.
Only 77% of Play Twist again was visible on the 390 × 844 viewport. Allowing
the book to use more vertical space fixed that size. The same test at
320 × 568 still showed only 81%. The book now scrolls just enough to
reveal a changed favourite, with priority for a failed-save retry. Both
sizes passed the same full visibility check. The focused companion and
trick suites passed 127 unit tests. The existing home, personality and
invention browser journeys passed separately from the teapot journey.

# Follow the fish

## Before changes · 7ed1f40e75

In a local build I imported Moon lake with two rectangular pools at x = 0
and x = 50. The goal was the eastern pool, near its centre. A script drew
a fish outline with eight line strokes and a fill. A second run used the
starter trout. These are known-control journeys with team artwork.

[A hand-drawn swimmer before release on a small phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before-swim.jpg)

| WebKit viewport | General placement and cancel | Drawing through Swim | Starter through Swim | Swimming friend preview |
| --------------- | ---------------------------- | -------------------- | -------------------- | ----------------------- |
| 320 × 568       | 3.7 s                        | 6.5 s                | 5.3 s                | 3.9 s                   |
| 390 × 844       | 3.6 s                        | 7.0 s                | 5.1 s                | 3.3 s                   |
| 1100 × 844      | 2.9 s                        | 5.7 s                | 5.9 s                | 4.4 s                   |

Times include setup, waits and screenshots. All twelve scripts completed.
General placement showed Land, Road, Water and Air. Cancel returned to
Create. The friend preview was a separate choice. In six Swim runs I
checked the exported location after offline reload. All retained x = 48.5.
The eastern pool was reached. The map chose a nearby spot on my behalf.

After Make 3D I used Bring to life → Swim → Choose world → My worlds →
Moon lake → Choose area → map tap → Preview here → Release fish. That
is nine actions, plus Choose spot to see the separate local chart. On the
small phone the Pause button covered part of the fish. An earlier
misaligned fill enlarged a sketch. The action changed to Release at 50%
and the automation failed to find Release fish.

The release preview had no direct way to drag a fish. The local chart
also rejected deep open water four metres from shore even though Play
can start on that bank. A focused test reproduced that rejection. Both
are plausible sources of frustration. Neither proves the cause of the
player's original attempt.

## Place by touching the water

[Park a swimmer in the 3D preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/moving.png)
[Undo swim on shore](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/swim-undo.png)

The release preview now uses the swim loop camera. Tap or drag in the
water to park the fish. Arrows nudge one block. Escape during a drag
restores the previous spot. The projected point uses the same fit check
as the local chart. The chart and Next spot remain available. **Try a
dive** previews a loop to 0.32 m. Use Dive, Rise, Undo point or Clear
path to change it before confirming. **Let it swim!** saves and plays.
The size-specific confirmation still shows the new scale when reduced.

The shore check now accepts a clear bank 4–14 blocks south, matching
Play. Initial automatic search still prefers a bank ten blocks south.
Very small or obstructed ponds can still lack a suitable starting spot.
The 3D view moves locally and recentres after each successful placement.
Use Choose area to travel across a large world.

A missing interaction and a rejected four-metre spot failed before the
change. All four shore checks passed afterwards. WebKit also passed the
old chart, two-depth route and private-drawing journeys. Final WebKit
and Chromium runs each passed direct placement, drag cancellation, focus
after arrow movement, and the dive with Undo swim and Redo. Undo swim
checks the latest Build edit against the current world and excludes
companion bonds. It returns to Build. A new world's empty landscape
survives the undo. Testing used local browser profiles.

Review moved the transient drag into a ref scoped to this preview so a
pointer move no longer constructs a play session. Only release changes
the proposed position in history. Confirming uses the existing guarded
save. Actual touch comfort and first-time discovery remain unmeasured.

## Rotation

The original build failed the shore skyline test on 390 × 844. The fish
controls started 60 pixels from the top and covered the skyline. In our
first interactive placement pass the sticky confirmation also covered
Try a dive at 320 × 568 and Pause preview at 568 × 320. A focused test
checked centre-point hits before scrolling. With the tools beside the
preview in landscape and both dive choices sharing a row, all ten
WebKit and Chromium runs passed, including the earlier skyline test.

[Placement on a small phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/placement320.jpg)
[The same preview after rotating](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/placement568.jpg)
[Actions below the swimmer](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/live320.jpg)
[The same actions above the swimmer in landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/live568.jpg)

## Distant pool and dry world

[A hand-drawn fish at the eastern pool](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/east.jpg)
[A reversible preview of My pond](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/pond.png)

The matched WebKit repeat completed all twelve scripts in 49 seconds.
From Make 3D the distant swim now takes seven actions. **Place in water**
replaces Choose world → My worlds → Moon lake. The extra trip across
the map still takes Choose area → map tap → Preview here. All six
swimmers still saved in the eastern pool at x = 48.5 after offline
reload. The optional chart remained part of the replay. The faster local
case from Swim is Place in water → tap → Let it swim!

When a current world cannot fit a swimmer, **Make a pond** previews a
separate editable landscape. It uses the existing four-block-deep pond
geometry on a new blank terrain. Cancel leaves the original alone.
Confirmation creates My pond with a swimming copy. This avoids digging
into a house, an adventure or a shared world. Other objects from the
source world stay there. Regular blank projects still start dry.

The first terrain test found no water. After the change, all 43 shore,
terrain and release checks passed. WebKit and touch Chromium both
cancelled, accepted and reopened the original with matching contents
and distinct world IDs. The existing preview-speed test passed in both
engines. Shared-room release remains unavailable.

## Exact taps and returning from Shape

The paired comparison above exposed a remaining offset. A fresh 320 × 568
WebKit probe selected water at (50.5, −0.5). The proposed release jumped
to (49.5, −1.5) to frame the shore ten blocks away. **Back to Shape →
Polish 3D → Use shape** then removed the parked action altogether.
A browser replay failed at that action. A separate map unit test caught
the unwanted offset.

[The polished fish at the chosen map location](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/reshaped.jpg)

The search now offers the selected cell first when the fish, bank and
clearance fit. Unsafe taps still use nearby suggestions. Shape previews
keep the parked workshop alive. Repeating the probe preserved (50.5, −0.5)
before and after Polish. The saved smooth swimmer survived offline reload.
A repeat of all six distant releases still placed the fish in the east
pool. The map rounded to the adjacent half-cell on the two narrow views.

All 14 focused terrain and shore checks passed. Of 18 WebKit and touch
Chromium area checks, 16 passed immediately. The other two expected a
world name alone in the Worlds control, which now also has a compact
label. Both passed after checking the name alongside that label. The
world export and absence of a newly created project are still checked.

## Keeping both water choices in reach

The first WebKit pass through first swim, shore release and swimming
copies passed 43 of 44 checks. Trying suggested parts exposed a sticky
Choose world button that covered settings and left Free swim and Stay
nearby below the fold.

[Before, the destination button overlaps settings](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before-suggest.jpg)
[After, swim modes and both destinations have dedicated rows](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/suggest390.jpg)

Swimmer parts, personality, rest and speed now scroll in their own
keyboard-focusable panel. The swim modes and destinations stay visible
beside or below the preview. A small hint points to settings lower down.
The tradeoff is less vertical preview space on narrow screens.

The suggested-parts regression, speed control, editing a released swimmer
and the editable pond all passed on both WebKit and touch Chromium.
At 320 × 568, 390 × 844, 844 × 390 and 1024 × 780 the four bottom
buttons were fully in view and at least 44 CSS pixels tall in WebKit.
These are browser checks. Physical phone and unaided play remain open.

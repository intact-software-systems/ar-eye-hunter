# The Clarity Challenge · Two small-screen adventures

The Broken Bridge opened with the objective covering 12 px of Edit at
320 × 480. Keep here and Return home competed with the delivery task.
In Rescue, Tips overlapped the companion guide by 7 px at 480 × 320 with
large left-handed controls.

| Moment                 | Before                                                                                                                                                                                      | After                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pilot the plane        | [Edit covered](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-before.jpg)                 | [Parcel and route](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-after.jpg)           |
| Exit the plane         | [Overlap returns on foot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-exit-before.jpg) | [Objective clears Edit](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-exit-after.jpg) |
| Drive with a companion | [Tips meets the guide](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/rescue-before.jpg)         | [Tips below Home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/rescue-after.jpg)            |

While piloting in The Broken Bridge, Map stays in the upper corner.
**Play menu → Draw** opens [fresh paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-draw.jpg) even
[while carrying the parcel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/bridge-grip.jpg). Home placement
actions wait until the mission ends. Exit restores Draw beside Edit.
A second pass caught the overlap on foot, so the objective moves under
the toolbar when all four buttons return on narrow screens.

## How much room is left?

We measured the union of control, panel and text rectangles in touch
Chromium during this slice, before and after the layout and standard
stick changes. This estimates covered area in CSS pixels squared.
The [scene visibility tests](../../../../tests/playwright/fjordfall/scene-visibility.spec.ts)
allow 38,400 at these sizes, one quarter of the screen with default controls.

| Scene                           | Before |  After |
| ------------------------------- | -----: | -----: |
| Bridge 320 × 480                | 57,268 | 37,548 |
| Rescue 480 × 320                | 38,976 | 35,313 |
| Rescue with companion 480 × 320 | 41,825 | 38,252 |

Large controls retain the chosen 132 px stick and 56 px actions.
Their test checks usable targets and a visible gate separately from the
default area budget. At 320 px on the short side the standard stick is
about 93 px. Compact cargo buttons retain at least 44 px.

Chromium touch and WebKit phone emulation passed the small-screen checks
and [Home and Continue with a parcel](../../../../tests/playwright/fjordfall/adventure-return.spec.ts).
The new Map, landing, Exit and Edit journey passed on desktop Chromium
too. It uses keyboard flight inputs. A separate touch Chromium browser
run clicked Draw and checked that the menu closed. These scripted checks
leave physical handling and unaided discovery for player sessions.

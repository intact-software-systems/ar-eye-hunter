# The Clarity Challenge · Placement

After **Start drawing → Try the trout → Make 3D → Bring into my world**,
the 390 × 780 landscape canvas grew from 39% to 82% of the viewport.
The maker sees **Place Creation 1** and **Fjordfall** together with **Preview**.
Land, Road, Water, Air, Rotate, More tools, Cancel and Keep here all fit.
Home and Back stay put when tools open. Back returns to the workshop.
See [water recovery](water.md) for the separate case where a surface is missing.

| Default                                                                                                                                                                | More tools                                                                                                                                                                    | Advanced, scrolled to Depth                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Placement](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-place.jpg) | [Size and Advanced](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-more.jpg) | [Depth and preference](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-advanced.jpg) |

## Measurements

Fresh touch Chromium sessions on the production build, one trout per size.
Each cell links to a capture and gives buttons whose centre hits the button
or a child, then landscape canvas area divided by viewport area, rounded.
As in the [baseline](before/README.md), disabled buttons count, other controls
do not, and canvas bounds include space under camera controls. The tests
check the default canvas centre separately. More tools in the baseline
workshop was optional and was skipped here.

| Viewport   | Before placement UI | Default now                                                                                                                                                            | Canvas in CSS pixels | More tools                                                                                                                                                            | Advanced at Depth                                                                                                                                                         |
| ---------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 320 × 568  | 24 / 35%            | [16 / 75%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/320-place.jpg)  | 320 × 424            | [22 / 41%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/320-more.jpg)  | [17 / 41%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/320-advanced.jpg)  |
| 390 × 780  | 24 / 39%            | [16 / 82%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-place.jpg)  | 390 × 636            | [22 / 45%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-more.jpg)  | [17 / 45%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/390-advanced.jpg)  |
| 568 × 320  | Unmeasured          | [16 / 56%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/568-place.jpg)  | 372 × 276            | [22 / 37%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/568-more.jpg)  | [17 / 37%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/568-advanced.jpg)  |
| 1366 × 768 | 25 / 68%            | [16 / 85%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/1366-place.jpg) | 1366 × 655           | [22 / 68%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/1366-more.jpg) | [22 / 68%](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/placement/1366-advanced.jpg) |

## Review and proof

Depth exposed block counts and footprint in More tools. A failing browser
check reproduced this before moving Depth beside the position and height
controls in Advanced. A second review measured just 45% of the Advanced
control visible at 320 and 5% at 568, with both centre taps blocked.
Pairing it with size keeps it fully reachable without scrolling. The header
had no gap after Worlds at 320 and two visible destination labels at 1366.
It now separates the title from Worlds and shows the destination once.

[Placement tests](../../../../tests/playwright/fjordfall/quiet-placement.spec.ts)
passed all six runs across desktop, touch and phone projects. They cover
navigation positions, the stage centre, 44 px targets, voluntary precision
controls, Remember Advanced across reload and exported placement after one
turn, height 4 and snapping X from 6.2 to 6. The four capture runs passed.
These are emulated layouts. Physical phone comfort and unaided discovery
remain open.

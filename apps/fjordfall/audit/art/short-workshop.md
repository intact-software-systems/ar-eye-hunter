# A short phone in Create 3D

The [phone check](../../../../tests/playwright/fjordfall/short-workshop.spec.ts)
starts with Try the trout and reduced motion. A single tap on Make 3D
opens a working canvas. Home, Polish 3D, four tool categories, Place in world
and Bring to life are available immediately. Each has a target at least 44
CSS pixels across and tall. The check opens and closes every category,
visits the movement dialog, cancels and continues to placement.

| WebKit viewport | Canvas before and after | Share of viewport | Make 3D to visible canvas, before / after |
| --------------- | ----------------------- | ----------------- | ----------------------------------------- |
| 320 × 568       | 320 × 388               | 68.3%             | 308 / 350 ms                              |
| 568 × 320       | 516 × 232               | 65.9%             | 301 / 304 ms                              |

The comparison uses a production build of c49d6d1bb5 and a production
build with the new studio and six Shape tools. These are single automation
samples including the click. They can reveal a missing step or a stalled
view. They cannot establish a speed difference. Area is the canvas
rectangle, including the corner overlays. A hit test confirms its centre
is unobstructed. No extra opening step or panel was needed.

Opening Shape exposed a regression. With six actions, labels overflowed
by up to four pixels. Two rows give each action space for two lines.
An early version then clipped the slider's hit area by up to six pixels.
Tighter spacing restores the full target. The Surface group retains its
accessible name when the redundant label is hidden. A second reviewer
checked the labels and spacing in both orientations. All six checks passed
in WebKit and Chromium touch, including the existing recovery test.

Read left to right, then top to bottom. The first pair shows the original
and current first view. The second pair shows the crowded Shape row and its
replacement. Tests exercise scripted routes. Player discovery and physical
phone comfort still require observation.

[Portrait first view and Shape tools](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/workshop-320.jpg)
[Landscape first view and Shape tools](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/workshop-568.jpg)

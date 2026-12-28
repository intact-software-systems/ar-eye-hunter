# Quiet paper · Everyday drawing

The [original screen](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/before/390-03-trout.jpg) offered Create 3D, Animate, Place and
Make 3D at once. The new [browser test](../../../../tests/playwright/fjordfall/quiet-paper.spec.ts)
failed on the old build because Create 3D was still visible after a mark.

## What changed

The first stroke dismisses the starters. One strip keeps pencil, brush, fill,
eraser, More tools and Make 3D in reach. Wake up appears for a drawing.
More tools opens shapes, layers, drawing options, Clear, magical ideas and
the alternate routes to Animate and Place. A chosen shape stays visible when
the strip closes. The paper, drawing options and active stroke owner remain
mounted when the toolbar changes. Build and Guide move into More tools on
short landscape and narrow phones when no challenge or saved drawing needs
the navigation row. A room keeps its navigation.

## After one mark

The canvas includes margins around the square grid. Paintable area here
means the unzoomed square alone. These rounded figures come from the
touch Chromium captures with no saved paper or pins.

| View                                                                                                                                                                 | Canvas | Paintable square |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------- |
| [320 × 568](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/paper/quiet-320.png)   | 71%    | 320 px · 56%     |
| [390 × 780](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/paper/quiet-390.png)   | 74%    | 390 px · 50%     |
| [568 × 320](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/paper/quiet-568.png)   | 58%    | 276 px · 42%     |
| [1366 × 768](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/paper/quiet-1366.png) | 77%    | 597 px · 34%     |

In short landscape the controls sit on the right to give the square the
full remaining height below Home. Additional saved drawings keep Resume
available, costing another 44 pixels on compact portrait.

## Verification

A 568-pixel landscape run caught Make 3D moving on the first stroke.
A separate compact spacing check found only one pixel beside Wake up.
The button now keeps its position and at least four pixels of separation.
The 320-pixel creation journey caught a missing brush. The common drawing
tools now remain in reach at this width. The scripted art checks measure
the paper again after choosing a tool, including before a fill.

The production build passed. Touch Chromium and phone WebKit passed 28
cases across first mark, quiet paper, drawing table and Draw. Play. Repeat.,
including compact rotation and offline return. A separate curve preview
test compared whole browser screenshots and failed on the frozen build too.
It now compares the canvas bitmap directly before and after release and
checks the exported drawing. These are scripted results. Unaided discovery
and physical phone comfort remain unmeasured.

# Can I reach the control and see the result?

[Challenge](challenge.md) · [Touch settings](../../../../tests/playwright/fjordfall/touch-layout.spec.ts) · [Invention trial](../../../../tests/playwright/fjordfall/inventions.spec.ts)

## Settings on WebKit

A 48 pixel minimum in the stylesheet produced three 23 pixel controls in the phone browser. The size check failed on all three uninstrumented reruns. The device settings now share the existing workspace dropdown appearance, including its arrow. The test measures height and checks the hit target three pixels inside both edges after scrolling each choice into view.

[Before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/settings-before.png) · [After](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/settings-after.png) · [Tablet](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/settings-ipad.png)

All ten WebKit checks passed across both layouts. Independent edge taps reached all three selectors at 320 × 568, 390 × 844, 820 × 1180 and 844 × 390. Each measured 48 pixels tall. The new stick and action sizes remained after reopening. These include changing stick size, handedness and orientation. They do not exercise the physical iOS picker.

## Testing a moving part

A player attached a kit wing to a trout. On Try it the hinge moved, but the picture lost both ends of the fish. Walking further away would risk losing the Interact control. The trial now keeps the player within reach and uses the camera that already fits a whole object.

| Layout           | Initial crop                                                                                                                                                                    | After switching cameras twice                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone, WebKit    | [Before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/phone-before.png)                  | [Whole assembly](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/phone-after.png)  |
| Tablet, Chromium | [Before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/tablet-before.png)                 | [Whole assembly](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/tablet-after.png) |
| Tablet, WebKit   | [Original challenge](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/challenge/inventor-14.jpg) | [Whole assembly](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/ipad-after.png)   |

The initial fix survived a swing and Restart. Two independent reviewers then found that switching back from first person cropped the part again. On phone the orange pixels moved from x = 49–348 to x = 2–389 on a 390 pixel canvas. The second correction preserves the assembly target while in reach. First person still allows close inspection. Leaving the object releases the framing.

The revised journey passed on desktop, phone and both tablet engines. It exercises the hinge, both camera views, walking away, Restart and Back. Another replay placed two drawings and reopened the world with the first unchanged and a hinge on the second. This does not establish that a player can discover how to join two originals without help.

## Resizing with a tool open

We followed Start drawing → Try the trout → Make 3D → Shape, then tested Shape by touch → Cancel → Bring to life → Back → Bring into my world → Back one stage. A second pass took Try shapes → Cancel preview after Shape. See [Cancel at 320](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/cancel-webkit320-568.jpg) and [Cancel preview at 390](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/shape-preview-webkit390-844.jpg).

For each control, resize the same page and wait two animation frames. Check that the control is inside the viewport, its centre hits it or a child, both dimensions reach 44 CSS pixels and horizontal spill stays within one pixel. On WebKit and Chromium, 832 measurements passed, including the four repeated steps in each run. That represents 624 distinct control, size and engine combinations.

The 26 viewports used both orientations of 320 × 480, 320 × 568, 365 × 680, 366 × 680, 390 × 844, 430 × 932, 744 × 1133, 799 × 1024, 800 × 1024, 801 × 1024, 820 × 1180 and 1024 × 1366, plus 1280 × 720 and 1440 × 900. These checks cover centre hits at default text size. A tappable control can still intrude into the artwork. The separate model framing tests check that boundary.

## The landscape movement row

A different check caught a regression from adding movement words. At 568 × 320 the [placement row](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/row-before.png) overlapped the canvas by 4.9 pixels in WebKit and 6.1 in Chromium. The trout, scribble and wings each failed the existing [framing check](../../../../tests/playwright/fjordfall/model-framing.spec.ts). Isolated repeats confirmed it. The [revised row](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/fit/row-after.png) fits within 44 pixels and keeps the movement cue. Try it remains separate.

The six failing combinations passed across all eight framing sizes. The final focused run passed 16 checks. Additional measurements at 480, 520, 559 and 568 wide by 320 high and 844 × 390 confirmed the row height on both engines.

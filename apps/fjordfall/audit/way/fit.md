# Can I reach the control and see the result?

[Challenge](challenge.md) · [Touch settings](../../../../tests/playwright/fjordfall/touch-layout.spec.ts) · [Invention trial](../../../../tests/playwright/fjordfall/inventions.spec.ts)

## Settings on WebKit

A 48 pixel minimum in the stylesheet produced three 23 pixel controls in the phone browser. The size check failed on all three uninstrumented reruns. The device settings now share the existing workspace dropdown appearance, including its arrow. The test measures height and checks the hit target three pixels inside both edges after scrolling each choice into view.

[Before](fit/settings-before.png) · [After](fit/settings-after.png) · [Tablet](fit/settings-ipad.png)

All ten WebKit checks passed across both layouts. Independent edge taps reached all three selectors at 320 × 568, 390 × 844, 820 × 1180 and 844 × 390. Each measured 48 pixels tall. The new stick and action sizes remained after reopening. These include changing stick size, handedness and orientation. They do not exercise the physical iOS picker.

## Testing a moving part

A player attached a kit wing to a trout. On Try it the hinge moved, but the picture lost both ends of the fish. Walking further away would risk losing the Interact control. The trial now keeps the player within reach and uses the camera that already fits a whole object.

| Layout | Initial crop | After switching cameras twice |
| --- | --- | --- |
| Phone, WebKit | [Before](fit/phone-before.png) | [Whole assembly](fit/phone-after.png) |
| Tablet, Chromium | [Before](fit/tablet-before.png) | [Whole assembly](fit/tablet-after.png) |
| Tablet, WebKit | [Original challenge](challenge/inventor-14.jpg) | [Whole assembly](fit/ipad-after.png) |

The initial fix survived a swing and Restart. Two independent reviewers then found that switching back from first person cropped the part again. On phone the orange pixels moved from x = 49–348 to x = 2–389 on a 390 pixel canvas. The second correction preserves the assembly target while in reach. First person still allows close inspection. Leaving the object releases the framing.

The revised journey passed on desktop, phone and both tablet engines. It exercises the hinge, both camera views, walking away, Restart and Back. Another replay placed two drawings and reopened the world with the first unchanged and a hinge on the second. This does not establish that a player can discover how to join two originals without help.

# The Art of Simplicity · Changes and evidence

[Plan](../../../../../plans/active/fjordfall-the-art-of-simplicity.md) · [Cold baseline](baseline.md) · [Inventory and open checks](../surfaces/README.md)

## Shared controls and screen edges · 1A, placement portion of 1B

| Decision | Frozen comparison | After |
| --- | --- | --- |
| Put the preset and thickness together so the rounding choices fit. Keep the subject in the scene. | [320 portrait](baseline/320-shape.jpg) and [844 landscape](baseline/844-shape.jpg) exposed just 9% and 68% of the row. | [320](changes/shape-320.jpg), [480](changes/shape-480.jpg) and [844](changes/shape-844.jpg). The full row and selected Block preset are visible. |
| Fit the camera to the available stage. Move the paired zoom controls and Angle below the subject when the side tray narrows the scene. | [480 landscape](baseline/480-preview.jpg). The stage ended at x = 280. Angle reached x = 289.84 and intercepted Cancel. | [Folded](changes/angle-480.png) and [expanded](changes/expanded-480.png). The centre remains clear, the zoom pair stays together and the actions are separate. |
| Use the shared select treatment and existing spacing, type and focus variables. | A WebKit size check measured 21 px for Creation size. | [Expanded controls](changes/expanded-480.png) and a minimum 44 px browser assertion for the select. |

The first revision clipped the preset and split the zoom controls. Independent review caught both. The final [placement](../../../../../tests/playwright/fjordfall/quiet-placement.spec.ts) and [shape](../../../../../tests/playwright/fjordfall/quiet-shape.spec.ts) checks ran alongside quiet workshop, short workshop and workshop fit. All 22 Chromium and WebKit cases passed. The production build and app typecheck passed. Existing large-chunk warnings remain. Focus was inspected on Angle after a directed keypress. Full keyboard order and enlarged text with Shape open remain in the accessibility pass.

The simpler layout keeps rounding and cancellation visible without a new tray. It still leaves two broader decisions for the following work. Which action makes a creation move, and which screen will return after cancelling?

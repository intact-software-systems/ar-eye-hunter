# What appears when I change my mind?

[Before the changes](baseline.md) · [Protocol](../simplicity.md)

## First measurements

Production build `6dcbb25753`. Start from Home, choose Create, add the trout, Make 3D, open and hide Shape, preview placement, place the trout in Fjordfall, move it and cancel. Use Chromium for desktop, tablet and split view, WebKit for the phone sizes. This comparison uses scripted pointer clicks to hold the route constant.

Count buttons, inputs, summaries and selects that receive a hit on at least one of nine sample points across the control. Numbers in parentheses are included in the count and hit on fewer than nine points. These are prompts for visual inspection. A clipped scrolling list and a rounded corner can both miss a sampled point. The count includes swatches and the camera. It measures the visible controls, not independent decisions or the number of enabled actions.

| Width |  Home |  Paper |  Trout | 3D |  Shape |  Place | Arrived |   Move | Cancel |
| ----- | ----: | -----: | -----: | -: | -----: | -----: | ------: | -----: | -----: |
| 390   | 9 (2) | 25 (2) | 23 (2) | 21 | 35 (2) |     20 |      18 |     20 | 38 (4) |
| 844   | 9 (1) | 23 (1) | 21 (1) | 22 | 35 (3) |     20 |      18 |     20 | 32 (3) |
| 820   | 9 (1) | 32 (1) | 30 (1) | 23 | 40 (1) |     20 |      18 |     20 | 48 (2) |
| 1366  | 9 (1) |     36 |     34 | 22 |     42 |     20 |      18 |     20 | 40 (2) |
| 320   | 9 (2) | 23 (2) | 21 (2) | 21 | 33 (3) |     19 |      18 |     19 | 32 (3) |
| 480   | 9 (2) | 23 (1) | 21 (1) | 20 |     30 | 20 (1) |      18 | 20 (1) | 30 (3) |
| 568   | 9 (1) | 23 (1) | 21 (1) | 20 |     30 |     20 |      18 |     20 | 30 (3) |
| 640   | 9 (1) | 28 (1) | 26 (1) | 23 | 35 (3) |     20 |      18 |     20 | 37 (6) |

The omitted reading after folding Shape matched the 3D column at every size. Viewports in row order are 390 × 844, 844 × 390, 820 × 1180, 1366 × 768, 320 × 568, 480 × 320, 568 × 320 and 640 × 768.

- [Arrival](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/390-arrival.jpg) → [Move](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/390-move.jpg) → [Cancel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/390-cancel.jpg) exposes Abilities, a suggestion, editing controls and Build. On [tablet](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/820-cancel.jpg) the increase is 30 controls. Keep the same selected creation, framing and level of detail on return. Preserve the full inspector when that was the starting point.
- Inspect [short landscape placement](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/480-preview.jpg), [small portrait Shape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/320-shape.jpg) and [landscape Shape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/844-shape.jpg). The rounded body choice crosses the lower edge in both Shape views. Keep the complete row visible before scrolling to precision controls.
- The [desktop workshop](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/simplicity/baseline/1366-model.jpg) and phone workshop already have one primary button. The problem extends to the meaning of the other actions. Simply reducing the number of highlighted buttons will miss the competition between Powers, Bring to life and Try it.

[Shared styles](../../../src/studio.css) already define 44 px controls, 20 px icons, 10 and 14 px radii, 4/8/12 px gaps and shared focus, warning and selection colours. On the portrait phone the workshop and placement controls use 12, 13, 14, 15 and 20 px computed sizes. Opening Shape introduces 14.0625 px alongside 14 px. Reuse the scale. Check actual label fit and focus when consolidating the [workshop overrides](../../../src/controls/workshop-panel.css).

At 480 × 320, Angle spans x = 213.84 to 289.84 and y = 64 to 108. Cancel starts at x = 285, y = 48 and ends at y = 92. Two of the nine Cancel hit samples missed. The camera group needs to stay entirely inside its share of the viewport. Exercise the left edge of Cancel after the change.

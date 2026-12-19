# Returning to the same drawings

[Original audit](../README.md) · [The full day](../day/day.md)

## 1 · Find every stroke

Draw the bicycle on dark paper. The first [two navy circles](../gallery/bicycle-paper.jpg)
almost disappeared. Changing the paper rescued the wheels but made
the [cream rocket](../gallery/rocket-light.jpg) harder to see. The crab
needs both colours on the same sheet.

**Paper** beside the colours now shows the sheet you can switch to.
It shares the Light paper setting in Options. A thin contrasting edge
under the paint separates faint strokes from empty space. This is a
canvas effect. It never enters the drawing, fill boundaries or model.

| Subject | Dark | Light |
| --- | --- | --- |
| Bicycle | ![Outlined wheels and saddle](bicycle-dark.jpg) | ![Both rings on light paper](bicycle-light.jpg) |
| Rocket | ![Pale fuselage on dark paper](rocket-dark.jpg) | ![Outline around cream on light paper](rocket-light.jpg) |
| Crab | ![Dark pupils and smile on dark paper](crab-dark.jpg) | ![Light eye stalks on light paper](crab-light.jpg) |

The [browser regression](../../../../../tests/playwright/fjordfall/drawing-paper.spec.ts)
first measured only 37 and 26 in the red channel at the dark stroke
edge on 320 and 390 px WebKit. The control was missing. After the change
both edge checks passed. The quick switch updates Options, and one Undo
removes the last mark even after switching twice. Export retained the
first ink alone. A narrow brush layout initially pushed the canvas by
44 px. Retesting the compact row covered both portrait and landscape.
The six frames above replay the audit recipes in WebKit at 390 × 844.

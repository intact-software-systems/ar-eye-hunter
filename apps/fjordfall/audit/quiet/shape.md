# 4B and 4C · Shape a drawing by hand

The [original 320 × 568 panel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/shape/before.jpg) started with a block count
and ended with an orphaned Draw in space button. The shape preset and
surface choices were below the fold. The initial [Shape check](../../../../tests/playwright/fjordfall/quiet-shape.spec.ts)
caught the missing Thickness and Stretch controls, the offscreen preset
and visible footprint measurements.

| Small phone                                                                                                                                                        | Phone                                                                                                                                                              | Short landscape                                                                                                                                                    | Desktop                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [320 × 568](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/shape/shape-320.jpg) | [390 × 844](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/shape/shape-390.jpg) | [568 × 320](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/shape/shape-568.jpg) | [1366 × 768](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/shape/shape-1366.jpg) |

## What changed

On eligible drawings Try shapes and Polish 3D now sit together above Shape by touch, Stretch and Sculpt. Stretch opens the existing Reshape
preview with Stretch selected. Raise patch and the other silhouette tools
are still in that preview. Shape preset, Thickness and the surface choices
follow. Only drawings that can safely change presets get that selector.
The same drawing stays on stage while changing its body.

On small phones, scroll down for preview, shape families, extra views,
drawing in space and motion trials. These tools stay directly available.
Advanced groups block count, dimensions, hidden edits, reset, properties,
materials and physics. Remember Advanced applies to sculpture independently
of placement. The precision slider in placement and the outline depth
limit retain their own labels.

## Evidence

On an isolated production build, 22 checks passed across Chromium desktop
and WebKit phone emulation. The five leading controls were in view at
320 × 568, 390 × 844, 568 × 320 and 1366 × 768. The short workshop checks
also verified 44 px minimum targets and unclipped secondary tools after scrolling.

The tests cancelled a stretch preview, undid a rounded preset, resized
Puffy and Hollow, reloaded the hollow shell, pulled a patch, punched a mug handle and drove it.
They also checked reversible smoothing, an offline polished copy preserving
the original colour grid, remembered precision settings, cargo and material
reset. A first run found two controls named Stretch while the preview was
open. The corrected check addresses the active tool inside the dialog.

The app typecheck passed. Physical phones and unaided discovery of the
lower tools remain unverified.

# From drawing to a rounded toy

A player who knows **Make 3D** still needs to discover several independent shape and surface tools to give a flat drawing depth. Turning the heart mug sideways made the problem particularly clear. Its body, painted heart and steam had almost the same thickness.

## The short path

1. Draw, then tap **Make 3D**. Look for **✦ Polish 3D** at the lower right of the model. For a drawing that opens in a Soft fill preview, choose which openings to keep and tap **Polish 3D** in that preview.
2. Drag to turn the model. Use **Show original** and **Show polished** to compare from the same angle. Only the polished view enables **Use shape**.
3. **Cancel preview** returns to the previous model or the editable fill choices. **Use shape** records one undoable edit. The drawing stays intact.

At 320 × 568, **Cancel preview** wrapped onto two lines, leaving the neighbouring controls 4.25 pixels out of alignment in Chromium. The [updated Shape preview](polish/shape-preview.png) keeps all three actions aligned in one row. A browser check opens Polish from that row, checks that the original cannot be accepted, then cancels and compares the restored front and side thumbnails.

This is optional. Keep block shapes for a square robot or a flat sign. Polish is for fresh solo models. The same checks used for rounding protect manual block edits, overlapping layers, painted faces, moving parts and camera mounts. A custom region thickness stays in the detailed editor.

## Four comparisons

We replayed four [drawing audit](../creations.md) designs with the drawing tools on a production build in Playwright WebKit at 390 × 844 with reduced motion. Each row shows the **same draft** immediately before and after accepting Polish. The side links use Camera → Side. The before images already show the new button.

| Drawing | Original 3D | Polished 3D | Side comparison |
| --- | --- | --- | --- |
| Fox | ![Fox before](polish/01-fox-before.jpg) | ![Fox after](polish/01-fox-after.jpg) | [Before](polish/01-fox-before-side.jpg) · [After](polish/01-fox-after-side.jpg). The cheeks gain volume and the tips of the ears remain narrow. |
| Whale | ![Whale before](polish/06-whale-before.jpg) | ![Whale after](polish/06-whale-after.jpg) | [Before](polish/06-whale-before-side.jpg) · [After](polish/06-whale-after-side.jpg). The body rounds out under the thin spout. |
| Heart mug | ![Mug before](polish/07-mug-before.jpg) | ![Mug after](polish/07-mug-after.jpg) | [Before](polish/07-mug-before-side.jpg) · [After](polish/07-mug-after-side.jpg). The heart stands out, the handle stays open and the steam stays separate. The painted top stays solid. |
| Robot | ![Robot before](polish/12-bot-before.jpg) | ![Robot after](polish/12-bot-after.jpg) | [Before](polish/12-bot-before-side.jpg) · [After](polish/12-bot-after-side.jpg). A thicker body makes the visor and narrow limbs easier to distinguish when turning. |

## Decisions and checks

- **Shape.** The first regression tests exposed the missing preview and the need to start from a chosen fill. Use the existing round sections to estimate local thickness, scale to a maximum of 16 blocks and trim equally on both sides. Enclosed colour patches like eyes stand one block proud on each side. The operation preserves the input pixel colours and openings. It cannot infer a hidden cavity or the intended front of a drawing.
- **Lighting.** The first whale still showed bright bands at each depth step. A new surface test exposed the abrupt change in normals. Blending compatible neighbouring normals softens the bands across Smooth meshes, including existing Smooth creations. Positions, face addresses and saved data stay the same. Fine steps are still visible.
- **Automated checks.** The outline preview and smooth surface suites passed all 28 tests. The offline Polish and shape choice browser suites passed all eight cases across Chromium and WebKit. At 320 × 568 and 480 × 320 the test reaches Polish, both comparison states and Cancel. It accepts, undoes, accepts again and checks the placed object's surface and colours in the exported world.
- **Remaining observation.** Emulation cannot establish whether a child finds Polish unaided or prefers the result. On a physical phone ask a first-time player to give a drawing a round body, turn it sideways and get the original back.

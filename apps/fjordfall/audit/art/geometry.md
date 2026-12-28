# Can we turn the whale without seeing rings?

Draw the [audited whale](../creations.md), choose Make 3D, Polish 3D and Use shape.
In Shape, switch **Fine curves** on and turn to the side. This local session setting
affects Smooth creations in the editor and world. Blocky retains crisp edges.
Reload or graphics recovery returns to the ordinary view. The exported drawing
keeps the same editable cells, paint, joints and collision bounds.

## Three matched experiments

WebKit at 390 × 844 with reduced motion. The same stroke recipe, camera and
lighting were used on separate production builds. Screen captures precede the
new finish options. Two independent reviewers saw variants labelled A, B and C
without the technique names. Both ranked A first, B second, C last. Both saw the
same spray, colours, eye and flipper. A few underside steps and a centre stripe
remain. The mug handle stayed open. Both reviewers saw a square robot, though
one noted softer visor corners.

| View          | A · Positions and normals                                                                                                                                           | B · Normals only                                                                                                                                                   | C · Original Polish                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Three-quarter | [Curved whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/A.jpg)        | [Relit whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/B.jpg)        | [Original whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/C.jpg)        |
| Side          | [Curved profile](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/A-side.jpg) | [Relit profile](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/B-side.jpg) | [Original profile](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/curves/C-side.jpg) |

A finer mesh would require a new mapping from triangles to editable faces and
mounts. The experiment first tried relaxing the existing connected surface.
The side profile improved enough to keep the original topology. Seven passes
average offsets and normals only along edges touching both solid and air.
The trial used a uniform displacement limit of 0.24 blocks. A ray at the edge
of a single droplet then missed. Restoring the existing corner limits of 0.125
to 0.22 protects the tip and keeps painted triangles facing outward.

## Cost and verification

An exported 16-layer whale used 4,368 quads in either setting. After one warmup,
25 Node mesh builds per variant took 5.28 ms median with ordinary Smooth and
6.63 ms with Fine curves. The extra temporary typed arrays total 3,850,704
bytes at maximum depth (66 × 66 × 17 corners, 52 bytes each). They are released
after mesh construction. In a 32-frame WebKit sample during a scripted orbit,
median frame intervals were 6 ms in both runs and the 31st sorted sample was
7 ms and 11 ms respectively. These short desktop samples include automation
noise. Total process peak and sustained performance on physical phones remain
unmeasured. Preserve the face count and keep the option off by default.

The [geometry tests](../../../../packages/tests/fjordfall/scene/fine-curves.test.ts)
first exposed a flat normal two cells from a step, then a clipped spray tip.
Both now pass alongside the nine existing smooth-surface tests. The
[visible control test](../../../../tests/playwright/fjordfall/fine-curves.spec.ts)
first failed to find Fine curves. It now compares the canvas before, during
and after the change in WebKit and Chromium, places the drawing and checks
its exported world.

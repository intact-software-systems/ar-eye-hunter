# The first turn and the toy studio

## First turn and light (2A, 3A)

Make 3D already eases from paper to a three-quarter pose over 800 ms.
A fresh reveal turns about 28° and rises 19°. Reduced motion goes straight
to that pose, with manual orbit still available. Reopening an existing
workspace respects its camera. The reveal animates the view and mesh, leaving
the drawing and its travel direction intact. Six workshop tests cover framing,
landing, interruption, reduced motion with manual orbit and local fill.

The default uses matte lighting on the original colours. Applying the existing
Clay finish to every ink would shift the palette, as the green mug and blue
robot below show. Sculpt offers that warmer finish explicitly. The original
grid failed the new low-contrast check. A smaller radial background replaces
the mountain silhouettes, the precision grid stays visible at 29% opacity,
and a warm rear fill inside the workshop lifts the dark edges. The existing
soft contact shadow draws over the grid. The fill needs no shadow map.

[Same smooth trout before and after in Chromium at 390 × 844](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/studio.jpg)

An independent reviewer found the belly and dorsal contrast clearer and
the silhouette unchanged. The phone screenshots use browser emulation.

## Magic paint (3B, 3C)

Compare now starts with Clay, Plush and Toy plastic. Painted wood and Ice
remain in the full picker. Toy plastic uses Polished with a stronger glint.
Porcelain adds a sky reflection over Clay. Both use existing gloss and
reflection values, preserving the chosen ink, grain direction, transparency
and effect. Switching from either glaze to a plain style removes the glaze's
gloss and reflection. Start over restores the full starting mix. Exact
hand-mixed equivalents also show the preset as selected. No new saved style
or shader variant is needed. The existing Magical style covers fantasy glow.

The first browser check failed to find Toy plastic. A reviewer then spotted
a transparency regression. Applying a glaze to Tide exported 0 instead of 16.
The corrected [phone test](../../../../tests/playwright/fjordfall/toy-studio.spec.ts)
checks both saved glazes. Three WebKit checks passed including reduced motion.
Nine Chromium touch checks passed across mixing, offline comparison, protected
paint, undo and first placement before the transparency correction.

### Material comparisons

WebKit, 390 × 844, Low graphics, reduced motion. Redraw the mug and robot
from [the audit strokes](../../../../tests/playwright/fjordfall/drawings/art.ts), choose Smooth and open Magic paint.
Select Pine for the mug and Sky blue for the robot. Turn once in Day.
Each pair of rows reads Clay, Carved wood, Jelly, Crystal, then Magical,
Metal, Porcelain and Toy plastic. The heart and eyes stay separate from the
material. Metal and Magical produce the busiest highlights. Jelly suggests
depth through bead shading. The underlying transparency stays editable.

[Mug and robot with eight finishes each](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/finishes.jpg)

Below, the porcelain mug and plastic robot appear in the workshop, in the
world after saving and in the Day turntable at 28° after a successful local
postcard save. The portrait column shows the source frame. The handle
opening, heart, visor and eyes remain legible. Light changes with the scene.

[Two kept finishes through placement and postcard framing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/placed.jpg)

These captures establish continuity on the tested screens. They leave
physical phone timing and moving-highlight flicker unverified. A Blender
5.3.1 background render of the repository's Pip kettle stopped because the
scene has no camera. A camera-equipped Blender reference for highlights and
contact remains outstanding.

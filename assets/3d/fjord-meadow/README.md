# Fjord meadow

Open [the source scene](fjord-meadow.blend) and isolate one part at a
time in the Outliner. All five parts share the same origin so the game
can plant them separately. The base sits at zero. One Blender unit is one
metre. Keep the root and all mesh transforms at identity, with Blender +Z
pointing up.

| Mesh    | Art direction                      | Height |
| ------- | ---------------------------------- | ------ |
| Grass   | Broad fan with yellow-green tips   | 0.40 m |
| Flowers | Small meadow flowers on slim stems | 0.59 m |
| Reeds   | Rushes with warm seed heads        | 0.90 m |
| Pine    | Layered crown on a short trunk     | 2.60 m |
| Leaf    | A single loose leaf, 0.22 m long   | 0.04 m |

Keep the active vertex colours and a single white, two-sided material.
The blades and petals use both sides. Paint the mesh in place and keep
the five names so the game can find each part. Check the feet at ground
level, the edges in silhouette and the colours against a dark drawing.

Update the revision and bounds in [asset.json](asset.json) after editing.
From the repository root run `npm run assets:author -- export fjord-meadow`,
then `npm run assets:author -- check fjord-meadow`.

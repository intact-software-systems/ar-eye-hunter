# Alpine Flowers

This optional kit replaces two shapes in [Fjord meadow](../fjord-meadow/README.md).
The game keeps its existing plant positions, grass, reeds and loose leaves.

| Mesh    | Appearance                                                  | Width × height × depth in metres |
| ------- | ----------------------------------------------------------- | -------------------------------- |
| Flowers | Violet and pink bells with gold centres above folded leaves | 0.529 × 0.585 × 0.599            |
| Pine    | Blue spruce with three tiers of turquoise tips              | 1.56 × 2.60 × 1.56               |

Import the [editable GLB](fjord-alpine.glb) into Blender and isolate each
mesh under `fjord-alpine` in the Outliner. Their origins coincide at
ground level. Keep both names, dimensions and identity transforms so the
stems and trunk remain anchored when the wind bends the tips. One unit
is one metre. Blender +Z corresponds to glTF +Y.

Paint the active vertex colours and keep one white, two-sided material.
Export the root and both meshes together as a static GLB. Update the
source revision and measured bounds in [asset.json](asset.json), then
run `npm run assets:prepare -- fjordfall`. Check that the index contains
one full-detail file and that both shapes retain their colours in sunlight.

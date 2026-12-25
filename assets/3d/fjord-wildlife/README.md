# Fjord wildlife

Isolate each mesh under `fjord-wildlife` in the Blender Outliner. Their
origins coincide so the game can place them individually. One unit is one
metre. In glTF, +Y is up and +Z points towards each nose or bill. Blender
uses +Z up and −Y forward. Keep transforms applied, active vertex colours
and the single opaque two-sided white material. Both sides of the wings,
ears, fins and flukes need to be visible.

| Mesh   | Dimensions                   | Motion reference in glTF metres                                                                 |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| Puffin | 0.35 m high, 0.52 m wingspan | The feet rest at Y = 0. The wing tips extend beyond X = ±0.11.                                  |
| Rabbit | 0.55 m high, 0.56 m long     | The paws rest at Y = 0. The ears rise from Y = 0.33.                                            |
| Fish   | 0.83 m long                  | Pitch the salmon around (0, 0.16, 0). Sweep the tail sideways behind Z = −0.13.                 |
| Whale  | 9.59 m long                  | Pitch about (0, 1.2, 0). Start the breath near (0, 2.35, 1.7). Lift the flukes behind Z = −2.1. |

Both swimmers have their lowest point at Y = 0. Place the whale base
about 2 m below the surface to show the arched back and dorsal fin. The
salmon’s upper fin is 0.37 m above its base. The static file contains no
clips. Keep the four names and select full detail to preserve each shape.

The [GLB](fjord-wildlife.glb) contains the original geometry and vertex
colours. Import it into Blender with the glTF importer to edit the meshes.
Keep the node names, dimensions and single material. Update the revision
and measured bounds in [asset.json](asset.json) after editing. Run
`npm run assets:prepare -- fjordfall` to check the game selection.

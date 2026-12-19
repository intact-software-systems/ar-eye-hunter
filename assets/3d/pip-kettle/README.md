# Pip the kettle

Open [the Blender scene](pip-kettle.blend). The boots stand on the ground
plane. Kettle faces Blender −Y (exported +Z), with the spout on the right.
Keep Lid, LeftBoot and RightBoot separate so the encounter can animate
them independently. The space between the cheeks is for the same
[eye](../pebble-eye/README.md) that players can borrow.

Preserve the vertex colours and identity root transform. Refresh the
bounds and revision in [asset.json](asset.json) after edits. Run
`npm run assets:author -- export pip-kettle` and then
`npm run assets:author -- check pip-kettle`. Check the lid at rest and
raised, and the outline of the handle at the lowest detail level.

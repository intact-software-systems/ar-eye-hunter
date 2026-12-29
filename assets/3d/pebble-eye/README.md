# Pebble eye

Open [the Blender scene](pebble-eye.blend). Keep the base at the origin
and the front facing Blender −Y (exported +Z). The centre sits half a unit
above the base. Porcelain forms the rim and white. Move Iris and Pupil
together for a glance. The glints belong to Pupil so they follow the gaze.
Keep the vertex colours and neutral material so players can tint just Iris.

After editing, refresh the bounds and revision in [asset.json](asset.json).
Run `npm run assets:author -- export pebble-eye` and then
`npm run assets:author -- check pebble-eye`. Check the extremes of a glance
in both directions with one eye and a pair.

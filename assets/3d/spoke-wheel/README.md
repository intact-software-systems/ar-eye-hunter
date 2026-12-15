# Spoke wheel

In [Blender](spoke-wheel.blend), use front view to edit the five swept
spokes. Keep the pale mark on the tyre aligned with the light spoke and
hub facet. Use active vertex colours on both sides and leave the opaque
Pearl material white for per-instance tinting.

The wheel is one metre across. Keep the root transform at identity and
the origin at the tyre contact point. The axle goes through the hub at
Blender Z = 0.5 m. In the game, mount the exported model at (0, −0.5, 0)
under a parent centred on the axle. Scale the parent uniformly and roll
it about local Z. The bright mark should move with the tyre while the
hub stays centred.

Update the revision and bounds in [asset.json](asset.json) after editing.
Run `npm run assets:author -- export spoke-wheel` followed by
`npm run assets:author -- check spoke-wheel`. Inspect the spoke gaps,
tread mark and axle from both sides during a turn.

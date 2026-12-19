# Feather wing

In [Blender](feather-wing.blend), edit the four feather tips in front view.
The straight leading edge faces +X. The span runs one metre up Blender +Z,
exported as +Y. Keep the narrow hinge centred at the origin and the root
transform at identity.

Rotate the instance about X to spread the wing. A quarter turn puts the
tip on the +Z side. Use the opposite turn on the other side. The game
controls the flap around this hinge. Paint the dark bands and light tips
with active vertex colours on both faces. Keep the opaque Pearl material
white so a player can tint each copy.

Update the revision and bounds in [asset.json](asset.json) after editing.
Run `npm run assets:author -- export feather-wing` followed by
`npm run assets:author -- check feather-wing`. Inspect the panels from above
and below and check that both hinges stay attached through a full flap.

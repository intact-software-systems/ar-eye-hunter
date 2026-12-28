# Striped fin

Open [the editable Blender scene](striped-fin.blend) at 24 fps. The narrow end
sits at the origin. The fork extends along Blender +Z, exported as +Y. The
hinge swings about local X. Fit the narrow end against the chosen face and
scale uniformly. Keep the root transform at identity.

Select Fluke to edit the Flick action. Frames 0 and 24 meet at rest. The two
extreme poses fall on frames 6 and 18. Use the active vertex colours for
the bands and leave the Pearl material neutral so each player can tint it.
Keep the surface opaque and the base centred.

After edits, update the revision and bounds in [the description](asset.json).
From the repository root, run `npm run assets:author -- export striped-fin`
then `npm run assets:author -- check striped-fin`. Inspect the fork and stripes
at each prepared level, then check the hinge in a turning swim preview.

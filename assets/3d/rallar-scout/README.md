# Ridgeline scout

The wider shoulders, longer arms and peaked helmet belong to a separate 17-joint
armature. The six movements come from [Wayfinder](../rallar-explorer/README.md).
The [packed source](rallar-scout.blend) contains a local copy of those Actions.
Editing Wayfinder leaves this version unchanged until you repeat the transfer.

## Transfer a movement set in Blender 5.3.1

1. Compare the destination in Rest Position with the donor. Match the bone names,
   parents, rolls and local axes, including Grip.R. Keep the same leg lengths and
   ground origin for the keyed pelvis corrections. The arm rotations transfer even
   though the shoulder spacing and segment lengths differ. Refit the mesh and
   weights to the destination bones before applying any motion.
2. Work on a copy. Unlink the current Action and remove the old local copies of the
   six Actions, including their fake users. Use File → Append, open the donor blend
   and select Idle, Walk, Run, Jump, Land and Interact inside Action.
3. Select all pose bones and set rotation mode to XYZ Euler. Give each Action a
   fake user, then set Idle active and explicitly choose its armature slot in the
   Action Editor. Leaving the slot empty dropped Idle from the test export.
4. Set 24 fps and frame zero. Save packed and use the Wayfinder export settings.
   Check all six clips in Studio and compare the right grip, feet and gesture in
   Pose viewer. Update the source revision when replacing the pair.

This direct transfer is for compatible rigs. Different bone axes or changed leg
proportions require adjusting and baking the motion in Blender first. Restore
the previous blend, GLB and description together to undo a transfer.

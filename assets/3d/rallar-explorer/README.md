# Wayfinder explorer

Open [the packed Blender 5.3.1 source](rallar-explorer.blend). The explorer faces Blender −Y and stands 1.879 m high. The articulated shell has one material, four packed maps, vertex tint and one armature. Rigid weighting keeps the enamel plates from bending. The right palm includes the named Grip.R attachment. Keep the root and skinned mesh transforms at identity. The glTF validator warns about a skinned child of the common root. The skeleton is its sibling and supplies deformation. Move the complete instance in the game.

Use the action editor to preview Idle, Walk, Run, Jump, Land and Interact. The clips are authored at 24 fps. Preserve the actions with fake users and leave Idle active on frame zero. Foot height is corrected on the pelvis at each keyed frame. Translation through the scene and jump height belong to the game.

Pack resources before saving. Export the full scene as a binary glTF with +Y up, active vertex colours, normals, tangents, skinning and animations in Actions mode. Include the attachment bone. Disable cameras, lights, extra compression and automatic armature removal. Replace [the export](rallar-explorer.glb), update the revision and compare the clips in both renderers.

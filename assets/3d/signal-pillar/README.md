# Signal pillar

Original prop created with Codex for the Rallar games. The model uses no third-party artwork or textures. The editable source is [signal-pillar.blend](signal-pillar.blend), saved in Blender 5.3.1. The game consumes a prepared copy of the [raw export](signal-pillar.glb).

## Edit and export

1. Open the source and select the single mesh named `signal-pillar`. Keep the base centred on the origin. One Blender unit is one metre. The service hatch faces Blender −Y, which becomes +Z in the exported model.
2. Edit in mesh mode. Keep the six-sided profile 4.8 m tall and 1.35 m across the widest corners. Preserve the corner colours and the Graphite material. The arena adds the floating ring separately.
3. Export the selection as glTF 2.0 binary with +Y up, normals, vertex colours and materials. Leave compression, animation, cameras and lights off. Replace the raw GLB beside the source. Keep Blender backup copies out of the commit.
4. Update the source revision in the asset description and run `npm run assets:prepare -- ar-eye-hunter-v1` from the repository root. Compare the result in both renderers before committing changes to the source and export together.

The colours are part of the mesh. If you see a uniform grey object in Blender, choose Vertex as the colour source for solid viewport shading.

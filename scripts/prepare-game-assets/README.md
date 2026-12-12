# Prepare a static game prop

From the repository root, install the locked dependencies and prepare the arena selection.

```sh
npm ci
npm run assets:prepare -- ar-eye-hunter-v1
cat apps/ar-eye-hunter-v1/.artifacts/game-assets/index.json
```

[The selection](../../apps/ar-eye-hunter-v1/game-assets.json) lists unique asset IDs. Each ID selects
`assets/3d/<id>/asset.json` and `<id>.glb`. An empty list produces an empty index. See the
[pillar description](../../assets/3d/signal-pillar/asset.json) for the expected bounds in metres,
base-centred pivot, source revision, rights and per-prop limits.

Export one scene rooted at the ID with applied transforms, opaque triangle meshes and no external
resources, extensions, textures, animation, cameras or skins. Preparation checks both the export
and the optimised GLB against the description, allowing 0.01 m per coordinate. It measures the
geometry in the scene, including repeated mesh instances.

Each index entry gives a relative filename, SHA-256 digest and byte count. Only ship files in the
current index. Older files can remain in the ignored directory so a failed batch leaves the previous
index usable. Repeating the command on unchanged inputs should print the same digest.

For an art change, follow the [Blender instructions](../../assets/3d/signal-pillar/README.md).
A changed hatch should give the same ID a new filename. Check the front and lighting in both
renderers. Automated checks cannot verify that the raw export matches the editable source.

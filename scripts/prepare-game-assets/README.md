# Prepare a game model

From the repository root, install the locked dependencies and prepare the arena selection.

```sh
npm ci
npm run assets:prepare -- ar-eye-hunter-v1
cat apps/ar-eye-hunter-v1/.artifacts/game-assets/index.json
```

[The selection](../../apps/ar-eye-hunter-v1/game-assets.json) lists objects with a unique `id` and
the game's `budget` for that prop. Each ID selects `assets/3d/<id>/asset.json` and `<id>.glb`.
The budget in `asset.json` limits the source GLB. The game budget limits each prepared GLB.
Both specify `bytes`, `triangles` and `materials`. A second game can set a smaller budget
without changing the shared prop. An empty list produces an empty index. See the
[pillar description](../../assets/3d/signal-pillar/asset.json) for the expected bounds in metres,
base-centred pivot, source revision, rights and per-prop limits.

Export one scene rooted at the ID with applied transforms, opaque triangle meshes and no external
resources, extensions, morph targets or cameras. Omit `animation` for static props and export them
without clips or skins. Preparation checks both the export
and every prepared GLB against the description, allowing 0.01 m for each bound, dimension and pivot
coordinate. It measures the geometry in the scene, including repeated mesh instances.

For embedded PNG or JPEG maps, provide the referenced UV sets and add both limits to each budget.
`textureSize` caps the longest edge in pixels. `textureBytes` caps the sum of all image sizes
at four bytes per pixel including every mip level down to 1×1. The source pays for each image
before deduplication. Identical prepared images share one allocation in the estimate.
Preparation decodes every image and scales maps above the game's edge limit to fit, preserving
aspect ratio and writing resized pixels as PNG. Export sRGB base colour and emission separately
from linear normals and packed occlusion (R), roughness (G) and metallic (B). Reference the same
packed map from both occlusion and metallic-roughness. Untextured props can omit both limits.

## Export animation

Add an `animation` object to `asset.json`. Set `kind` to `rigid` for
[moving scenery](../../assets/3d/atlas-beacon/asset.json) or `skinned` for a
[rigged character](../../assets/3d/rallar-explorer/asset.json). List every exported action in
`clips` and every required socket in `attachments` (use `[]` for none). Use unique, nonblank
names. Animation targets, joints and attachments must resolve to named nodes in the scene.

Leave the scene root fixed at identity. On rigid scenery, only animated descendants can retain
local transforms. On characters, animate joints only. Keep the mesh transforms applied and
export inverse bind matrices that cancel each joint's world rest transform. Keep the skeleton
root at its rest translation throughout every clip. Put vertical movement on the pelvis.
Keep horizontal translation fixed on every bone shared by all weighted joint chains.

Start each track at zero. Set `animationSeconds` in both budgets to cover the sum of each
clip's final key time, counting each clip once. Every clip must have positive duration.
For skinned models also set `joints` in both budgets to cover all joint entries across skins.
For example the explorer uses 17 joints including `Grip.R`. The beacon needs six seconds
for `Orbit`.

## Check the output

The index maps sorted IDs to nonempty arrays, highest detail first. Each entry gives a relative
filename, SHA-256 digest, file size in bytes, drawn triangle count, longest texture edge (zero without maps) and estimated texture bytes
including mipmaps. Repeating the command on unchanged inputs should print the same index.
Only ship files in the current index. Preparation publishes that index last and reuses existing
files only when the digest matches. Older files can remain in the ignored directory so a failed
batch leaves the previous index usable. A staging cleanup warning leaves publication unchanged.

Level zero keeps the full geometry. Each lower level starts from that master and simplifies each
material primitive separately, locking vertices on its extreme planes. The targets are 50%, 20%
and 8% of the original triangles with relative error limits of 0.015, 0.035 and 0.054. The
skinned target stops at 12% to retain small features such as the explorer's backpack. Maps start
at the smaller of the original edge, the game limit and 4096 pixels. Their longest edge halves
per step down to one pixel. Preparation skips optional levels outside the declared bounds or
file budget and levels that save neither triangles nor texture memory. A tiny untextured mesh
can have just one level. Check silhouettes, UV seams and animated poses at every available level.

For an art change, follow the [Blender instructions](../../assets/3d/signal-pillar/README.md).
A changed hatch should give the same ID a new filename. Check the front and lighting in both
renderers. Automated checks cannot verify that the raw export matches the editable source.

## Try the arena pilot

Run these commands at the repository root. Use the local API address for a solo preview or point
`API_BASE_URL` at your own development API.

```sh
API_BASE_URL=http://127.0.0.1:8080 VITE_ARENA_PILLARS=1 npm --workspace ar-eye-hunter-v1 run dev
```

Restart the server after exporting a new model. For a production build, replace `run dev` with
`run build`. Omit `VITE_ARENA_PILLARS` and rebuild to return to the procedural comparison scene.

The [browser test](../../tests/playwright/game-assets/pillar.spec.ts) builds the pilot under
`/arena/`, holds back the response until the preview is ready and passes those same bytes to
the [Three.js viewer](../../tests/game-asset-preview/preview.ts). It also exercises failed and
corrupt responses. Run it with Chromium installed.

```sh
npx playwright test --config tests/playwright/game-assets/playwright.config.ts
```

Review the arena, missing-body and Three.js screenshots under `test-results/`. Check the service
hatch from the front, the base against the floor and the rings from a distance. The preview has
its own TypeScript project to isolate Three.js and Babylon's incompatible ambient XR declarations.

## Add another Vite game

1. Place a new selection in `apps/<game>/game-assets.json`. Start with the arena selection and
   choose that game's own limits. A second game can reuse an existing ID without copying the art.
2. Register [createGameAssetPlugin](create-game-asset-plugin.ts) in the game's Vite config with
   the absolute app directory. It prepares the selection on startup and emits only indexed GLBs.
3. Choose an available relative path from the ID's array. Prepend the Vite base for nested
   deployments. Keep loading and cleanup in the renderer and game rules independent of detail.

```ts
const levels: readonly { file: string; textureSize: number }[] = import.meta.env.GAME_ASSET_FILES['signal-pillar'];
const highestDetail = import.meta.env.BASE_URL + levels[0].file;
const lowestDetail = import.meta.env.BASE_URL + levels[levels.length - 1].file;
```

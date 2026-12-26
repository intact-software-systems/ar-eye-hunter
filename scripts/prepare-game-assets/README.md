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

Export one scene rooted at the ID with applied transforms, triangle meshes and no external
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

## Cutouts and tinted surfaces

Use **OPAQUE** for solid surfaces, **MASK** for hard openings and **BLEND** for a
thin translucent pane. The [fern screen](../../assets/3d/fern-screen/README.md)
shows both with the same frame. Inspect **Fern screen** in Studio at Ultra and
Low, then open **Pose viewer** and enable **Fern screen**. Rotate the camera
to see the hunter through the gaps and the blue tint. Both views load the
prepared game files. Neither game requests the screen unless a scene uses it.

Use a straight-alpha PNG for leaves. Keep cutoff in [0, 1] and inspect
coverage at the smallest size. Broaden features that merge or vanish. For a
constant tint use base colour alpha. Keep alpha-sensitive images separate
from opaque, emission and linear data maps. Resize filters visible colours
with opacity as a weight. Opaque maps ignore unused alpha. Preparation
rejects conflicting uses when a resize would alter one surface.

Keep glass panes apart. Intersecting blended triangles and multiple layers
can sort differently between renderers. This workflow provides blended
colour, without physical refraction.

## Export animation

Add an `animation` object to `asset.json`. Set `kind` to `rigid` for
[moving scenery](../../assets/3d/atlas-beacon/asset.json) or `skinned` for a
[rigged character](../../assets/3d/rallar-explorer/asset.json). List every exported action in
`clips` and every required socket in `attachments` (use `[]` for none). Use unique, nonblank
names. Animation targets, joints and attachments must resolve to named nodes in the scene.

Leave the scene root fixed at identity. On rigid scenery, only animated descendants can retain
local transforms. On characters, animate joints only. Keep the mesh transforms applied and
export inverse bind matrices that cancel each joint's world rest transform. Limit each vertex to
four joint influences in `WEIGHTS_0`. The Three.js studio ignores weights in additional sets.
Keep the skeleton root at its rest translation throughout every clip. Put vertical movement
on the pelvis.
Keep horizontal translation fixed on every bone shared by all weighted joint chains.

Start each track at zero. Set `animationSeconds` in both budgets to cover the sum of each
clip's final key time, counting each clip once. Every clip must have positive duration.
For skinned models also set `joints` in both budgets to cover all joint entries across skins.
For example the explorer uses 17 joints including `Grip.R`. The beacon needs six seconds
for `Orbit`.

## Check the output

The index maps sorted IDs to nonempty arrays, highest detail first. Each entry gives a relative
filename, SHA-256 digest, file size in bytes, drawn triangle count, longest texture edge (zero
without maps) and estimated texture bytes including mipmaps. The model's `heightMetres`
is the upper Y bound minus the lower Y bound. This must be positive because a zero-height
model projects to zero pixels at every distance. Each level also includes
`clipSeconds`, a map from clip names to their final key times in seconds, or `{}` for static props.
Repeating the command on unchanged inputs should print the same index.
Only ship files in the current index. Preparation publishes that index last and reuses existing
files only when the digest matches. Older files can remain in the ignored directory so a failed
batch leaves the previous index usable. A staging cleanup warning leaves publication unchanged.

For a prop that always uses the full model, set `"fullDetailOnly": true` beside `id` and
`budget` in that game’s `game-assets.json`. Preparation validates and publishes level zero
and skips generating lower levels. Omit the field or set it to `false` for adaptive detail.

For a model served with gzip, try `"separateVertexAttributes": true` in its game selection.
This groups positions, normals and other attributes into separate buffer views in each GLB.
The default layout interleaves them. Compare compressed transfer bytes and rendering on target
devices before adopting the switch. The raw file can grow and must still fit its byte budget.

Level zero keeps the full geometry. Each lower level starts from that master and simplifies each
material primitive separately, locking vertices on its extreme planes and protecting disjoint UV
bands. The targets are 50%, 20% and 8% of the original triangles with relative error limits of 0.015, 0.035 and 0.054. The
skinned target stops at 12% to retain small features such as the explorer's backpack. Maps start
at the smaller of the original edge, the game limit and 4096 pixels. Their longest edge halves
per step down to one pixel. Preparation skips optional levels outside the declared bounds or
file budget and levels that save neither triangles nor texture memory. A tiny untextured mesh
can have just one level. Check silhouettes, UV seams and animated poses at every available level.

## Check or replace an artist export

Use the author command to update a selected model or layout with a
checked-in GLB. For a new item, create the first portable export and add
the selection using the recipes below. The command needs the existing
export as a comparison point and at least one consumer for validation.

Start with a clean copy or a local commit that keeps the original scene,
description and export together. Keep your own work separate from the
change you want to compare. Find the consumers before editing.

```sh
npm run assets:author -- inspect signal-pillar
npm run assets:author -- inspect layouts/vault-bay
```

A key names a folder under `assets/3d`. The pillar is selected by both games.
Its authored placements include twelve anchors in Arena lanes and two in
Vault bay. Selection means the game can use the model. Code may place other
instances at runtime, such as the hunters. No authored placement is required.

### Run the bundled exporter

Inspection, preparation, game builds and normal CI need no Blender.
For author checks and exports, put `blender` on PATH. The command runs
[export-glb.py](blender/export-glb.py) using Blender's embedded Python.
No separate Python installation, packages or exporter configuration are
required. Use a trusted checkout and trusted scenes. Blender disables
automatic scene scripts and explicitly runs the adapter in this checkout.

The adapter receives the staged GLB path and the mode after `--`.
The preset tested with Blender 5.3.1 uses binary glTF, +Y up, active vertex colour
and tangents with no cameras or lights.

| Mode | What to export |
| --- | --- |
| `static` | The model scene without animations or skins |
| `animated` | The model scene with skins enabled and animation mode Actions |
| `layout` | Select the root and descendant empties only. Exclude reference guides, animations and skins. |

See [GA18](../../docs/decisions/game-assets/ga18.md#ga18) for the adapter boundary.

### Edit and check

1. Save the change in the editable Blender scene. Keep the description,
   source revision and rights current. Map any new leaf in the layout description.
2. Use `check` to diagnose a stale export. A mismatch means a new export
   differs in bytes. Check the Blender version and options as well as the art.
3. Use `export` when the change is intentional. It validates the staged
   file against the affected selections before replacing the GLB. An invalid
   edit leaves the editable work in place for correction.
4. Restart Studio or the game to rebuild the selected content. Inspect the
   same quality, camera and pose before committing the source set together.

```sh
npm run assets:author -- check signal-pillar
npm run assets:author -- export signal-pillar
npm run assets:author -- check signal-pillar
```

For placement changes, use `layouts/vault-bay` or `layouts/arena-lanes`
in place of the model key. See [GA16](../../docs/decisions/game-assets/ga16.md#ga16)
for the consistency check and authoring measurements.

### Try a reversible shared edit

In a clean checkout, check the original pillar and run Studio as described
below. Keep a copy of each game's generated `index.json` outside the
checkout. Use the same window size and reset the view on **Signal pillar**
in both games before and after editing.

In Blender, change the pillar material's Principled BSDF emission strength
to 0.12 and save. Increment `sourceRevision` in its description. Run the
three commands above. Expect the first check to report stale bytes, the
export to list both games and the second check to succeed. Restart Studio.
Compare the two new indexes with the saved copies. Only the pillar levels
should change. Inspect **Arena lanes** and **Vault bay** as well.

To undo just this trial, first confirm the three paths below contain only
your disposable trial changes. If you have other work there, save it
separately first. Restore the matching set from the original commit,
then restart Studio and compare both indexes with the originals.

```sh
git status --short -- assets/3d/signal-pillar
git restore --source=HEAD -- assets/3d/signal-pillar/signal-pillar.blend \
  assets/3d/signal-pillar/asset.json assets/3d/signal-pillar/signal-pillar.glb
npm run assets:author -- check signal-pillar
```

## Inspect the prepared models

Run the studio from the repository root. It prepares both game selections and serves a local
Three.js viewer at [127.0.0.1:5718](http://127.0.0.1:5718/). Blender is only needed to edit
or export the original artwork.

```sh
npm run assets:studio
```

Choose a game under **Selection** and select a model. Drag to orbit, scroll or pinch to zoom
and use **Reset view** to frame it again. Inspect the material under different lighting.
Choose a map to view it without lighting and return to **Material** to see the combined surface.
For the explorer, show the skeleton and attachment, play Interact and drag the timeline to
pause at the reach. Compare **Detail** levels at the same pose. **Quality** shows the closest
view allowed by a device profile. In a game, moving the camera away may reduce detail further.
Restart the studio after changing a selection or export. Stop it before the browser suite,
which uses the same port.

### Find a clip and compare revisions

Type `relic walk explorer` in **Search collection**. Choose the Walk
result to load that game's explorer paused at the start of the action.
Try `vault-bay` for a layout or **Clear search** for the whole collection.

1. Pause playback, choose the game and detail, then use **Reset view**.
   Choose **Save PNG** to download the viewport.
2. Rebuild after the edit. Return to the same view, pose, lighting,
   detail and window size on the same device.
3. Choose the saved file under **Compare PNG**. Review the reference and
   current frame side by side. The pixel count includes any camera or
   lighting difference. A size mismatch needs a matching viewport.
   Choose **Back to live view** to continue.

The image stays on your device. The comparison covers the rendered
canvas only. Verify gameplay separately. See [GA17](../../docs/decisions/game-assets/ga17.md#ga17).

### Transfer a placement to Blender

Choose **Vault bay** and select **PillarWest** under **Inspect**.
Under **Temporary placement**, try changing world X, Y and Z, yaw in
degrees and positive uniform scale. **Reset view** reframes the scene.
**Reset placement** restores just the selected model. Switching layers
or selecting another placement keeps your edits. Reopening the layout
or reloading the page discards them. Record the values before leaving.

Studio shows the world pose in metres. Enter the Blender values
for the named empty, before applying any game-specific field scaling.
For example, the Studio position (−3.5, 1.25, 4.25) maps to Blender
Location (−3.5, −4.25, 1.25). A yaw of 35° stays positive around Z.
For a scale of 1.4, set all three axes to 1.4.

1. Select the empty in Object Mode. For the original `PillarWest` under
   `VaultBay`, enter the values under **N → Item → Transform** with XYZ Euler
   rotation. Both the parent transform and parent inverse are identity.
2. If the parent is transformed or the parent inverse is uncertain, first
   note the parent. Select only the leaf, then use **Alt+P → Clear and Keep
   Transformation**. Enter the world values. Shift-select the original
   parent last and choose **Ctrl+P → Object (Keep Transform)**.
3. Save the Blender file and update the layout revision. Run
   `npm run assets:author -- export layouts/vault-bay` and restart
   Studio. Verify the pose and review the separate collision boxes. Moving
   a visual does not move a gameplay obstacle or a sibling proxy.


## Assemble a layout in Blender

1. Open [Vault bay](../../assets/3d/layouts/vault-bay/vault-bay.blend) in Blender 5.3.
   Keep the origin at floor centre with one unit per metre. Move `PillarWest` under `VaultBay`.
   Use translation, rotation about the vertical axis and positive uniform scale. Only a
   [collision box](#inspect-collision-boxes) or [navigation surface](#inspect-navigation-surfaces)
   leaf can use different scales on each axis.
   Nested groups compose in parent order. Save the editable source.
2. Select the `VaultBay` root and all descendant empties. Leave the wire guides in
   **Reference only - exclude from export** unselected. Use **File → Export → glTF 2.0**,
   **glTF Binary**, **Selected Objects**, **+Y Up**. Disable animations, skinning, cameras
   and lights. Replace [vault-bay.glb](../../assets/3d/layouts/vault-bay/vault-bay.glb).
3. Run `npm run assets:prepare -- relic-hunters-v1`, then restart `npm run assets:studio`.
   Choose **Vault bay** and switch **Inspect** between PillarWest and PillarEast. The
   outline follows the selected object. Check the metre grid, axes, position, yaw and scale.
   The layout uses the game's full-detail models at rest. **Reset view** frames all placements.
   The studio reports glTF poses. A half-turn about local Y on the displayed model compensates
   for Babylon's X reflection when comparing the vault across the layout's mirrored Z axis.

Each [layout description](../../assets/3d/layouts/vault-bay/layout.json) identifies the source
revision, creator and rights. Map each model leaf's unique Blender object name to one stable
placement ID and a selected model. Moving a leaf preserves its mapping. For a new layout,
add its ID to the game's [layout selection](../../apps/relic-hunters-v1/game-layouts.json).
Omit this file for a game with no layouts. The model index still lists only model files.

For example, changing the Blender name to `West` without updating the description produces
`relic-hunters-v1 vault-bay PillarWest expected a unique leaf mapped exactly once`.
Restore the name and export again or update the mapping while keeping the placement ID.
Invalid layouts stop preparation before publication. Restore a known-good source, GLB,
description and selection together to undo a broken edit.

## Fit scenery to an arena

Open [Arena lanes](../../assets/3d/layouts/arena-lanes/arena-lanes.blend). The wire square
matches the 120 m span in [layout.json](../../assets/3d/layouts/arena-lanes/layout.json).
Move `Acid1` and export the selected empties as above. Keep the `acid-` and `magenta-`
placement IDs stable. AR Eye Hunter uses these IDs to colour the rings. The four beacons
carry contact shadows. Run `npm run assets:prepare -- ar-eye-hunter-v1` and restart Studio.
Compare **Arena lanes** at the authored span with the game at its current arena size.

Pass the selected layout from `import.meta.env.GAME_ASSET_LAYOUTS` to
`models.placeLayout(root, layout, spanMetres)`. For a layout with a positive
`referenceSpanMetres`, this multiplies the composed X and Z offsets by
`spanMetres / referenceSpanMetres`. For example, a pillar 30 m east in the source
stands 20 m east in an 80 m arena. Height above the floor, orientation and model scale
stay as authored. Omit the requested span to preserve the original offsets. Fixed rooms
such as Vault bay omit the reference span.

## Inspect proposed spawns

In **Arena lanes**, select `Spawn1` under **Inspect**. Leave only **Proposed spawns**
checked to isolate the six arrows. Leave only **Models** checked to see the scenery.
The reference grid spans 120 m with 5 m between lines. The pose panel reports
right-handed glTF metres and yaw in degrees. For example, the first proposal at
(−45, 1.72, 45) in Studio corresponds to (−45, 1.72, −45) in the left-handed arena.

In Blender, move a spawn empty or rotate it around Z. The wire arrow points along
local −Y, which exports as glTF +Z. Keep the arrow mesh in the excluded reference
collection. Export the root and all descendant empties together. To add a new
proposal, give its leaf a unique name and add an entry such as
`{ "id": "spawn-7", "anchor": "Spawn7" }` to the optional `spawns` array.
IDs and leaf names must be unique across all layers in one layout. Rebuild Studio
and compare the arrows with the walkable space.

These markers are for visual review. Game builds omit them. AR Eye Hunter still
gets spawn points from its [arena layout](../../packages/ar-eye-hunter/arena-layout.ts).
The viewer does not certify clearance or reachability. See [GA4](../../docs/decisions/game-assets/ga4.md#ga4).

## Inspect interactions

Choose **Vault bay** and select `SearchKiosk` under **Inspect**. The diamond marks
the proposed centre of the search target, 1.5 m above the room floor. Its pointer
shows local +Z. Turn off the other layers to see it alone. Compare this with
`PickupNorth` in **Arena lanes**. The same **Interactions** layer shows nine pickup
locations at the authored arena size. Drag to orbit before judging height.

To propose another interaction, add a named empty under the root. Point local −Y
towards the intended approach and use a positive uniform scale. Add an entry such as
`{ "id": "search-desk", "anchor": "Desk", "action": "search" }` to the optional
`interactions` array in `layout.json`. Give the action a lowercase kebab-case ID.
Multiple anchors can describe the same action. Save the source, export all empties
and restart Studio. Select the new name and check the action and pose.

The action is a label for review. Editing it cannot register a game command.
Relic still creates the [search target](../../apps/relic-hunters-v1/src/game/scene/neon/relic-facility.ts)
in each room. AR Eye Hunter still supplies its own pickup locations. Review the
proposal against the game after changing either source.

## Inspect collision boxes

Open **Vault bay**. Select `PillarWestProxy` under **Inspect** and compare the wire
box with the pillar from above and from the side. Read the centre under **XYZ** and
the dimensions under **Size XYZ**. The box and pillar are separate leaves. Moving
one leaves the other in place. In **Arena lanes**, leave only **Collision boxes** checked
to compare the orientation of `CoverAudit1` and `CoverPolicy1`. These reference the
arena's game-owned scenery, which is separate from the models in the Blender layout.

1. In Blender add an **Empty → Cube**. Set its display size to 0.5 m. At unit scale
   the guide then spans one metre. The display size itself stays in Blender.
2. Put the origin at the box centre. Rotate around Blender Z and set the three scale
   components to the desired full dimensions. For a 6.8 m wide, 2.8 m tall and 1.2 m
   deep box under an unscaled parent, use Blender XYZ scale (6.8, 1.2, 2.8). Studio
   reports local glTF XYZ dimensions (6.8, 2.8, 1.2) m. Parent scale multiplies them.
   Leave scale unapplied. Keep every component positive and give the box no children.
3. Add an entry such as `{ "id": "desk-box", "anchor": "DeskBox" }` to the optional
   `collisionBoxes` array. Use a separate empty for any interaction. Save the source,
   export the empties, prepare the game and restart Studio. Check the box in isolation
   and together with the other layers. **Reset view** frames the whole layout.

These boxes support visual comparison only. They cannot block movement or establish
that a route is clear. Game builds omit them along with proposed spawns and interactions.
See [GA5](../../docs/decisions/game-assets/ga5.md#ga5).

## Inspect navigation surfaces

In **Vault bay**, select `VaultApproach` and leave only **Navigation surfaces**
checked. Orbit above the floor. The rectangle runs towards the kiosk. Read its
full width and depth under **Size XZ**. Turn interactions and boxes back on to
compare the route with the props. In **Arena lanes**, `ArenaCrossing` spans the
central pickup at the reference size.

1. Put an empty at the centre of the proposed floor patch. Rotate around Blender Z.
   Set Blender X and Y scale to the full width and depth in metres under an unscaled
   parent. Use positive Z scale, normally 1. It adds no thickness. Parent scale
   multiplies both lengths. Leave the scales unapplied.
2. For a visible guide, duplicate the sample empty with its unit square wire child.
   Keep the wire in **Reference only - exclude from export**. Export empties only.
3. Add an entry such as `{ "id": "west-path", "anchor": "WestPath" }` to the
   optional `navigationSurfaces` array. Save, export and prepare as above. Restart
   Studio. If the rectangle is missing, check that the named empty is a selected
   leaf in the export and has its own ID and name across all layers.

Each patch is a flat rectangle. Overlapping patches do not establish a connected
route. Studio does not calculate clearance, slopes or a navigation mesh.

## Author the light colours

Edit `environment` in a selected layout description. Each palette contains
three six-digit hex colours. The [outdoor lanes](../../assets/3d/layouts/arena-lanes/layout.json)
and the [vault interior](../../assets/3d/layouts/vault-bay/layout.json) start
with the games' original colours.

```json
{
  "environment": {
    "sky": "#BBD9FF",
    "ground": "#35405E",
    "key": "#FFD39F"
  }
}
```

**Sky** lights surfaces facing up. **Ground** controls the underside fill.
**Key** colours the directional light. Keep the palette together. The games
set directions and intensities. A lighting marker is still a proposal and
does not create a light.

Restart Studio and choose **Arena lanes** or **Vault bay** under **Lighting**.
Keep the camera fixed when comparing the two looks on the same object.
Repeat in Pose viewer with playback paused. The viewers apply the colours to
their inspection lights. Check the result with each game's own camera, light
strength and effects before accepting a change.

With an authored lighting preset selected, enable **Reflections** in Studio.
The sky, key and ground colours form a small environment map. Look for glints
on curved armour or the pillar. Uncheck the box to release the map. Studio
uses its native prefilter, which can pause briefly on first use. In Pose viewer
and both games choose **Ultra** explicitly for reflections on capable hardware.
A palette describes surrounding light. It cannot mirror nearby actors or rooms.
See [GA13](../../docs/decisions/game-assets/ga13.md#ga13).

## Inspect lighting markers

In **Vault bay**, select `VaultLantern` above the kiosk. Check the warm centre
and the three rings outlining a 2.4 m radius. In **Arena lanes**, select
`ArenaLamp` above the wall and compare its 12 m radius with the grid. Uncheck
the other layers to see the marker alone. The viewport lighting preset controls
the actual illumination independently.

1. Add a **Sphere** empty with a display size of 1 m. Put its origin at the
   proposed point light. Give all three axes the same positive scale. Under
   an unscaled parent, a scale of 3 means a 3 m radius. A parent scaled by
   2 doubles this to 6 m. Leave the scale unapplied.
2. Add an entry such as
   `{ "id": "entry-lamp", "anchor": "EntryLamp", "color": "#FFBC54" }`
   to the optional `lightingMarkers` array. Use six sRGB hex digits after
   the hash. Edit the colour here and the position and range in Blender.
3. Save and export selected empties as above. Prepare and restart Studio.
   If preparation fails, check the colour string, uniform scale, unique binding
   and export selection. Exclude native lights, cameras and wire meshes.
   Restore the previous source, export and description together to undo an edit.

The marker shows a proposed range. It has no intensity, shadows or falloff.
Game builds omit both layers. See [GA6](../../docs/decisions/game-assets/ga6.md#ga6).

## Review a change

Open the packed [pillar](../../assets/3d/signal-pillar/README.md),
[beacon](../../assets/3d/atlas-beacon/README.md) or
[explorer](../../assets/3d/rallar-explorer/README.md) in Blender. Follow its recipe to save the
editable source and export a matching binary glTF. Increment the source revision and keep the
rights statement current. Review the source against the export, then restart running Vite servers.

```sh
npm run assets:prepare -- ar-eye-hunter-v1
npm run assets:prepare -- relic-hunters-v1
API_BASE_URL=http://127.0.0.1:8080 npm --workspace ar-eye-hunter-v1 run dev
```

Substitute `relic-hunters-v1` to preview the vault. Use your development API address.
For a production build replace `run dev` with `run build`.
Inspect the service hatch and luminous bands from the front, feet against the floor during
locomotion and the hand attachment during Interact. Walk away and return. Simplification protects
axis-separated texture regions, but narrow details may disappear and some triangles can collapse
to a line in UV space. Review the result at its intended display size.

```sh
npx vitest run packages/tests/repo/prepare-game-assets packages/tests/game-assets
npx playwright test --config tests/playwright/game-assets/playwright.config.ts
```

The browser suite uses a nested deployment and a separate Three.js TypeScript project. Check
late loads, bad downloads and the rendered output with Chromium installed. To roll back an art
change, restore the last working source, export, description and affected game selections
together, then rebuild. Generated filenames are content hashes. Never edit the generated index.

## Add another Vite game

1. Create `apps/<game>/game-assets.json` using the arena selection as a starting point. Set the
   game's limits for each ID. A model shared across games has one editable source.
2. Register [createGameAssetPlugin](create-game-asset-plugin.ts) with the absolute app directory.
   The plugin prepares the selection on startup and emits only indexed GLBs. Vite supplies
   `GAME_ASSET_FILES[id]` as an ordered array of relative paths, model heights, texture edges and
   clip durations so playback can track action timing before a model finishes loading.
3. For Babylon, create one [AdaptiveModels](../../packages/game-assets/adaptive-models.ts) per
   scene. Use a game-owned transform at the feet. Preparation derives the unscaled height
   in metres from the validated model bounds.
   Projection assumes upright art that fits within a radius of 75% of its height around its
   midpoint. Keep simulation, player identity and collision independent of model availability.

```ts
const models = new AdaptiveModels(scene, {
    files: import.meta.env.GAME_ASSET_FILES,
    baseUrl: import.meta.env.BASE_URL,
    quality: 'auto',
    fetch: globalThis.fetch,
    requestRedraw
});
const actor = models.place('rallar-explorer', playerRoot);
```

On each frame, apply accepted player transforms first. Pass elapsed seconds and horizontal
metres per second to each moving actor. Supply an action only when it starts. Then update the
scene once before drawing.

```ts
actor.update({ elapsedSeconds, speed, action });
models.update(camera, elapsedSeconds);
scene.render();
```

### Animate a walking interaction

The explorer idles below 0.05 m/s, walks until 2.75 m/s and runs at or above
that speed. Author Walk at 1.5 m/s and Run at 4 m/s. Align the same supporting
foot at frame zero in both loops. Babylon carries the fraction of the stride
between them and advances it by distance at the new rate. Starting from idle
begins a fresh cycle. Jump and Land take over the body until their clips end.

For a walking gesture, keep a joint named `Chest` as a child of `Pelvis`.
Parent the arms and the hand socket within the chest subtree.
Key the gesture in Interact. Send `action: 'Interact'` on one update, then
continue sending elapsed time and speed. The inspector in Three.js plays the
source clip. Babylon blends its upper body over the moving legs. A new pulse
restarts the gesture. Jump and Land cancel it and ignore gestures while active.
The reported clip is Interact during a gesture even as the stride advances.
Rigs without the mask play the full action.

Give the explorer an item with `actor.attachItem('Grip.R', item)` on the
placement returned by `models.place`. Use an unparented node from the same
scene. Set its position, orientation and scale relative to the palm. A false
return leaves ownership with the caller. On success the placement manages
visibility and disposal, even during download. An absent joint hides the item.
Dispose the item to remove it early. For pose inspection use
`actor.model?.joint('Hand.R')`. A joint belongs to one detail level.
Direct children added by hand retire with that rig. Release any materials
you created when the item is disposed.

For the shared explorer and its palm light, call
[`placeExplorer(models, parent)`](../../packages/game-assets/place-explorer.ts).
The light turns from teal to amber at the midpoint of Interact, then fades.
Read `actor.interactions` or the placement's `interactions` in diagnostics
for the cumulative crossing count. A restart before halfway cancels that
crossing. A frame spanning the entire action counts once. The clock can
advance while hidden, so returning to view shows only the current pulse.
Use this for presentation only. See [GA8](../../docs/decisions/game-assets/ga8.md#ga8).

Watch the two walkers at the arena entrance. One gestures before both settle.
Then join with a second client and move on the ground. The remote explorer
greets once per avatar, waiting for any jump or landing to finish. In Relic,
review a room move to see the same gesture in transit. Search still uses the
existing action cue. To distinguish a moving gesture from a stationary one,
look for `clip` equal to Interact and `baseClip` equal to Walk or Run.
During a download `baseClip` reports the whole-body prediction until the
rig confirms support for layering. Changing quality or moving off camera
should preserve animation time. Keep movement and scoring in the game.
See [GA7](../../docs/decisions/game-assets/ga7.md#ga7).

The beacon loops Orbit. Other clip names can be inspected in Three.js but
require an explicit playback policy in Babylon.

### Walk sideways

To keep the torso facing the camera's direction while moving, call
`computeModelTravel({ deltaX, deltaZ, facing, elapsedSeconds })` with the
actor's horizontal displacement in metres and current yaw in radians.
Pass the returned speed and direction with elapsed time to `actor.update`.
Positive local Z is forward. A direction of π/2 travels right and −π/2
travels left. Omit direction for ordinary forward playback.

The explorer bends its knees and opens its stance on side steps. This
uses the lengths of its straight, positive local Y shin and thigh segments
and the pitch animation in Walk and Run. Preserve the Pelvis, Chest and
paired Thigh, Calf and Foot chains when editing the rig. For directional
steps and ground offsets, keep the pelvis and its ancestors aligned with
the model axes at unit scale in every body clip. A missing rotation or
scale track uses the corresponding rest transform. Inspect full turns,
side steps and reversals in the games. Studio shows the authored clips.
Unsupported chains keep the original pose. Directional blending can reduce
sliding but does not lock a foot to the ground. See [GA9](../../docs/decisions/game-assets/ga9.md#ga9).

### Inspect a game pose

Open **Pose viewer** from the Studio collection to load the same Babylon explorer
as the games. The source viewer still plays isolated exported clips in Three.js.
Select a game and quality, orbit the explorer and compare the boots against
the two platforms. The sliders use centimetres. Left and right belong to
the explorer, so its right foot appears on your left when facing you.

Set one surface above the other. Choose Walk or Run, change direction, press
Interact and pause. Change the step heights with playback paused. Switch
quality to check that the pose and interaction count survive replacement.
Choosing another build or body starts a fresh placement and resets the count.

Choose a **Scout** entry to try the transferred movements on wider shoulders
and longer arms. [Transfer compatible Actions](../../assets/3d/rallar-scout/README.md)
in Blender before preparing a different body. Both rigs use the same playback code.
In Relic the local hunter uses Wayfinder and other hunters use Scout. Changing
viewpoint retains the player anchor and loads the new body with fresh playback.

Use **Helmet lamp** and **Shoulder guard** to dress either running rig. Toggle
them with playback paused or during Interact. The field kit follows the head
and arm through quality changes. Removing a piece releases it. For game code
create one `ExplorerOutfit(actor, scene)` per placement and call
`outfit.update({ headlamp: true, shoulderGuard: false })` when the kit changes.
These rigid pieces do not simulate cloth or affect play. See [GA11](../../docs/decisions/game-assets/ga11.md#ga11).

For a game, pass `ground: { left: 0.08, right: -0.06 }` in the motion input
for an 8 cm rise and a 6 cm drop. Values are model-local metres relative to
the authored floor. Supply fresh heights each update. Omit the pair to clear
the offset. Each side is limited to ±15 cm. The explorer follows two level
supports and retains its authored foot lift. A drop lowers the visual pelvis.
Airborne actions ignore the offsets. This is a pose adjustment only. The
caller supplies surface heights and still owns movement and collisions.

Enable **Reach with right hand** or **Look at target** and move the gold ring.
The shared target uses model-local axes. Right is positive X, height is Y
and forward is positive Z. **Reach error** shows the distance between Grip.R
and the centre of the ring, including any remaining gap on an unreachable
target. The light mesh extends beyond its socket. Look at the ring from
the side to judge depth.

Set `ModelMotion.reach` and `ModelMotion.gaze` independently to `{ x, y, z }` in
model-local metres. Omit either to restore the authored motion for that chain.
For reach, keep `Grip.R` under `Hand.R` and the wrist straight. A stationary
wrist or grip needs no rotation keys. Keep rotation tracks on `Arm.R` and
`Forearm.R` so playback can restore them after a reach.
Reach stops at full extension and fades back to the clip inside the 150° elbow
bend limit or within 10° of directly behind the shoulder. The head turns up
to 60° to either side and 36° up or down relative to the chest. These controls
are visual only. See [GA10](../../docs/decisions/game-assets/ga10.md#ga10).


### Handle redraws and detail changes

Have `requestRedraw` schedule a draw when a load finishes. Use zero elapsed time for a
camera-only redraw. Dispose each placement when it leaves and dispose the collection at scene
teardown. Live instances keep their source even while hidden. The final cancelled
caller releases an unfinished download. A later request may fetch it again.
The loader admits four downloads or decodes at once and evicts the oldest idle
sources when the scene exceeds its source estimate.

`models.setQuality(choice)` accepts auto, low, medium, high or ultra. Auto uses GPU texture limits
and available processor and memory hints. In both games and World route, Auto
also uses sustained draw times. After two slow seconds it can drop a tier.
Recovery takes at least four steady seconds per tier. Choose a manual level
to hold detail steady within device limits. Pose viewer is a fixed inspection
view. See [GA15](../../docs/decisions/game-assets/ga15.md#ga15).

In another live view, call `models.observeLiveDraw(nowMs)` before updating
models. Supply a monotonic draw timestamp in milliseconds, or undefined
for an idle redraw. The shared sampler measures intervals only on Auto.
Use `models.resetFrameHistory()` when a scene pauses without another draw.
Keep elapsed motion time separate.

From low to ultra the maximum texture edges are 512,
1024, 2048 and 4096 pixels. The [selection policy](../../packages/game-assets/model-quality.ts)
also caps geometry. Camera coverage chooses among eligible levels with a 10% margin around
240, 110 and 45 pixels. Distant actors sample poses less often while their clocks continue.
Use `models.diagnostics()` to inspect actual levels, projected sizes, sample counts and errors.

### Cross connected areas

Open **World route** in Asset studio. Choose 1, 10, 50 or 100 actors.
Pause and drag the time slider from the west arena through the vault to
the east arena and back. Watch active areas, visible actors and pending
loads. The interior blends toward the vault sky and ground colours. Changing population rebuilds this inspection scene.

Use [WorldRoute](../../tests/game-asset-preview/world-route.ts) as the example.
Keep a single AdaptiveModels for the scene. Put local visuals under each
area root so departure releases them. Update the camera and actor poses before calling
`models.update(camera, elapsedSeconds, areas)` each frame. Keep authoritative
objects outside these disposable roots. Existing single-room games use the
same cache without a route.

Set `sourceBudgetBytes` on the collection to tune the 16 MiB soft target.
Read `models.diagnostics().sources` for idle and retained counts, pending
work, evictions and estimated bytes. The estimate covers GLBs and texture
mips. Live models take priority over the target. See [GA14](../../docs/decisions/game-assets/ga14.md#ga14).

### Local floor shadows

Choose **Ultra** explicitly in the arena or vault to add directional shadows
on supported WebGL 2 devices. Auto leaves them off even when it chooses the
finest models. Return to another setting to release the shadow map and restore
the original floor appearance. Camera movement changes which objects cast.
The lighting markers remain independent proposals.

In a new scene, create the directional key first. Register each receiver
with `models.addShadowFloor(floor)` after creating the key. The renderer uses
one 1024 px depth map around the view and up to 16 nearby caster meshes.
A strongly emissive floor can hide the shadow. The arena supplies a temporary
material adjustment. Avoid sharing an adjusted material with unrelated meshes.
See [GA12](../../docs/decisions/game-assets/ga12.md#ga12) for colour, compression
and lighting comparisons.

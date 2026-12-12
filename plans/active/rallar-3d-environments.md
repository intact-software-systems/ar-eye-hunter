# Blender environments in Rallar | First two slices

Deliver the first demonstration in [phase 1](rallar-3d-product.md#1-author-environments-and-levels).
An artist moves two pillars once in Blender and sees the edit repeated in every Relic Hunters
vault room. The same room identifiers, movement trace and search actions still work.

Start from [#1182](https://github.com/intact-software-systems/ar-eye-hunter/pull/1182).
The proposals below are testable choices for the pilot. Confirm the export and coordinate
conventions against both renderers before recording a durable contract in the
[game asset decisions](../../docs/decisions/game-assets/).
Keep preparation and runtime changes in TypeScript. Use Blender's export UI for authoring.

## Slice 1. Export a vault bay and inspect it in the studio

**Deliverable.** A contributor can select the Relic layout in the Three.js studio, identify
each pillar by name and verify a re-export. Both games still render their existing scenes.

### Start with failing tests

1. In [preparation tests](../../packages/tests/repo/prepare-game-assets/), use a temporary
   selection with one layout and two anchors sharing one model. Expect two ordered placements,
   one set of model files and the original model index shape. Run twice and compare bytes.
   Require an app without layouts to produce an empty layout collection.
2. Test an off-centre anchor under a translated, rotated and scaled group. With glTF coordinates,
   parent translation (2, 0, 3), yaw +90°, scale 2 and child translation (1, 0, 0), expect
   (2, 0, 1). Include a child yaw and scale to catch lost rotation or repeated scaling.
   Compare against hand-calculated values, independent of the converter.
3. Reject duplicate IDs, missing or ambiguous anchors, extra leaves, unselected models, unsafe
   paths, malformed graphs, external data, unsupported content and invalid transforms. Change a
   model and break the layout in the same run. Assert the prior index and files still work,
   staging is cleared and the error identifies the app, layout and offending object or field.
4. In [studio.spec.ts](../../tests/playwright/game-assets/studio.spec.ts), select the layout,
   inspect both names and positions, switch to an individual asset and return. Check the
   rendered scene and object counts so a populated selector alone cannot pass.

### Implement the smallest authoring contract

- Add `assets/3d/layouts/vault-bay/` with an editable `vault-bay.blend`, exported
  `vault-bay.glb` and `layout.json`. Use a floor-centred origin, metres, named Blender
  empties and optional transform-only groups. Keep reference geometry in an excluded collection.
  Export only the placement hierarchy. Reopen the GLB and check names, axes and scale.
- In the sidecar record the layout ID, revision, creator, rights and a placements array.
  Each entry maps a stable placement ID to one exported node name and a selected model ID.
  Start with `west` → `PillarWest` and `east` → `PillarEast`, both using `signal-pillar`.
  Store poses only in the GLB. A move requires no sidecar edit.
- Select `["vault-bay"]` in `apps/relic-hunters-v1/game-layouts.json`. Only absence of this
  optional file means no layouts by default. Keep the existing
  [model selection and budgets](../../apps/relic-hunters-v1/game-assets.json) unchanged.
  Constrain all paths to their expected local roots. Reject redirected files and directories.
- Add a dedicated layout reader beside [prepare-game-assets.ts](../../scripts/prepare-game-assets/prepare-game-assets.ts).
  Reuse container validation. Keep the existing model checks intact. Require one static scene,
  a tree of reachable nodes and one mapping per leaf. Disallow meshes, lights, cameras, skins,
  animation and extensions in this export. Compose parent and child transforms in scene order.
  Accept finite translation, upright yaw and positive uniform scale. Reject tilt, shear,
  reflections, degenerate scales and non-finite results. Report the unsupported component.
- Define the prepared placement data in [game-assets](../../packages/game-assets/).
  Return layouts keyed by ID with placements sorted by stable ID, including model ID,
  translation in metres, yaw in radians and uniform scale relative to the layout root.
  Validate before publishing any staged model changes. Return layouts alongside the index in
  `PreparedGameAssets`. Leave the on-disk model index unchanged.
- In the [studio build](../../tests/game-asset-preview/vite.config.ts) collect layouts by game
  from the same preparation result. In [preview.ts](../../tests/game-asset-preview/preview.ts)
  add a layout view with a metre grid, axes, fit-to-view and named selection. Reuse the
  selected game's model URLs and material handling. Share loaded resources between placements,
  release them on view change and ignore late results from a previous selection.
- Document collection selection, export settings, rebuild steps and one broken-anchor example
  in the [asset guide](../../scripts/prepare-game-assets/README.md). Record the time and file
  changes for a successful move and a rejected export.

### Demonstrate and review

Run from the repository root. Run focused tests red before implementation and green afterwards.

```sh
npx vitest run packages/tests/repo/prepare-game-assets packages/tests/game-assets
npm --workspace @ar-eye-hunter/game-assets run typecheck
npm run assets:prepare -- relic-hunters-v1
npm run assets:prepare -- ar-eye-hunter-v1
npx playwright test --config tests/playwright/game-assets/playwright.config.ts studio.spec.ts
```

Run `npm run assets:studio` separately. Move only the west pillar in Blender, export and restart
the studio. Verify the west pose changed, the east pose and model hashes stayed fixed and the
arena gained no layout. Restore the reference pose for slice 2. Retain before and after views
and the failed-export diagnostic in the implementation PR. If Blender drops empty nodes, resolve
the export settings or revise the proposed format here before integrating the game.

## Slice 2. Render the same bay in every Relic vault room

**Dependency.** Slice 1 produces a verified arrangement. Replace only the decorative pillar
loop in [createRoomBundle](../../apps/relic-hunters-v1/src/game/scene/neon/relic-facility.ts).
The floor, walls, lights, kiosk, beacon, interaction volumes, avatars and rules stay game-owned.

### Capture the existing behaviour first

1. Extend [scene lifecycle tests](../../apps/relic-hunters-v1/tests/scene/relic-scene-lifecycle.test.ts)
   to capture the current two room-local poses at x ±5.85, y `FLOOR_Y`, z 5.86, yaw 0,
   uniform scale 1.17 and unscaled model height 4.8. Check two distinct room origins.
   Record a fixed-camera reference and a movement, search and replay trace before replacement.
2. Write a failing test injecting a moved, rotated west anchor. Require both rooms to reflect
   the move exactly once, leaving both east anchors and kiosk pick targets unchanged.
   Verify a missing layout produces a playable room with no pillars and a diagnostic.
3. In [runtime tests](../../packages/tests/game-assets/) resolve a delayed load after room
   disposal, rebuild twice, change detail and dispose the scene. Require no orphan nodes,
   duplicate requests for the same cached level, callbacks into a disposed room or leaked
   observers. Disposing one room must leave the other room intact.
4. Extend [vault.spec.ts](../../tests/playwright/relic-hunters/vault.spec.ts) to repeat the
   recorded actions at low and high detail and with pillar downloads blocked. Compare accepted
   actions, room transitions, search results and replay state using the same game inputs.

### Integrate and remove the old placements

- Extend [create-game-asset-plugin.ts](../../scripts/prepare-game-assets/create-game-asset-plugin.ts)
  to embed the prepared layouts as `import.meta.env.GAME_ASSET_LAYOUTS` alongside the files
  for development and production. Test nested base URLs and an empty selection. Ship only
  placement data and existing selected models. A layout edit requires a rebuild or dev restart.
- Pass the typed collection through [Relic scene configuration](../../apps/relic-hunters-v1/src/game/scene/neon/relic-scene-runtime.ts).
  Inject fixtures explicitly in tests. Keep lookup and room identity in Relic.
- In the shared Babylon placement code convert the prepared right-handed pose once at the
  layout boundary. Test the proposed Z reflection and yaw sign change with an asymmetric
  landmark and a rotated parent. For the reference export, glTF z −5.86 should give room
  z +5.86. Verify facing as well as position in both viewers. Preserve the model loader's
  own vertex conversion. Resolve any mismatch here before replacing the loop.
- Parent one layout root to each room at (0, `FLOOR_Y`, 0). Create a transform per placement,
  apply local scale once and call [AdaptiveModels.place](../../packages/game-assets/adaptive-models.ts)
  with the selected model and its unscaled height. Use the existing 4.8 metre pillar value
  in Relic for this pilot. Require a measured height for each newly supported model.
  Keep placements outside picking and collision. Let room disposal cancel pending placements
  through their parent. Keep scene-level cache ownership with the existing runtime.
- Delete the hard-coded loop. On a missing runtime entry or failed model load, omit the
  affected decoration and report the problem once per distinct failure. Invalid selected
  input still fails preparation. Never substitute coordinates from a second source.

### Demonstrate and review

Repeat slice 1 checks, then run the game checks with the normal Relic build environment.

```sh
npx vitest run apps/relic-hunters-v1/tests/scene packages/tests/game-assets
npm run test:playwright:relic -- vault.spec.ts
npm --workspace relic-hunters-v1 run build -- --base /vault/
```

Serve the build under `/vault/` and inspect the network log for correct model paths, shared
downloads and absence of source files. Compare reference views, then repeat the one-pillar edit
in two rooms with no game source changes. Check that doors, walkways and search remain visible.
Repeat room rebuilds with slow downloads. Compare frame time, first input, bytes, draws and
retained resources using the [product measurements](rallar-3d-product.md#how-we-will-judge-progress).
Attach the traces, views, hardware and measured deltas to the implementation PR.

**Recovery.** Restore the last good source, export and selection together and rebuild for a bad
art edit. Revert slice 2 as a unit for a runtime regression. Slice 1 remains usable independently.

## Decision after the pilot

Use the arena's variable dimensions to test whether the same placement representation works
for a second consumer. Review the coordinate proof, model height ownership, artist effort and
bundle cost before generalising. Spawn markers, navigation and collision remain outside these
two slices. They require separate game-owned validation and replay evidence.

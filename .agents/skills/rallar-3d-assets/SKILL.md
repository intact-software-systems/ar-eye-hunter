---
name: rallar-3d-assets
description: Guides the Blender-to-Rallar game asset pipeline. Use when reusing, authoring, preparing, integrating or validating GLB models, textures, skeletal animation, scene layouts, lighting or adaptive levels of detail (LOD), including Asset Studio work.
---

# Rallar 3D Assets

**REQUIRED SUB-SKILL:** Use `rallar-code-writing` for code changes or review.

Use the [pipeline README](../../../scripts/prepare-game-assets/README.md) as the
authority for commands, export settings, supported formats and validation.
Read the sections linked below for the task at hand.

## Find the source and consumers

Check `assets/3d/` and the relevant `apps/<game>/game-assets.json` before
creating new art. Reuse an existing ID where it fits. Each game can set its own
budget. Before editing a shared model or layout, find its consumers with
`npm run assets:author -- inspect <key>`. A game can place a model at runtime
even when the layout has no placement for it.

## Choose the workflow

- **Edit existing art.** Follow [Check or replace an artist export](../../../scripts/prepare-game-assets/README.md#check-or-replace-an-artist-export)
  for `assets:author`. Inspection works without Blender. Checks and exports
  run the bundled exporter in Blender on trusted scenes. Keep the editable
  source, description, rights, revision and checked export together.
- **Introduce a model.** Start with [Prepare a game model](../../../scripts/prepare-game-assets/README.md#prepare-a-game-model)
  and the nearest asset recipe. The first portable GLB and a game selection
  must exist before the author command can compare exports. Check the
  [material](../../../scripts/prepare-game-assets/README.md#cutouts-and-tinted-surfaces)
  and [animation](../../../scripts/prepare-game-assets/README.md#export-animation)
  requirements for textured surfaces, rigs and clips.
- **Integrate a game.** Follow [Add another Vite game](../../../scripts/prepare-game-assets/README.md#add-another-vite-game)
  for the selection, `createGameAssetPlugin` and generated index. For Babylon,
  reuse `packages/game-assets` and its scene-owned `AdaptiveModels`. Keep
  gameplay functional while assets load or if they fail.
- **Compose a scene.** Start with [layout assembly](../../../scripts/prepare-game-assets/README.md#assemble-a-layout-in-blender)
  and [lighting](../../../scripts/prepare-game-assets/README.md#author-the-light-colours).
  Check `apps/<game>/game-layouts.json` and compare proposed spawns,
  interactions, collision boxes and navigation surfaces
  with the game rules. Verify which markers the game actually consumes.
- **Investigate animation or LOD.** Use [pose inspection](../../../scripts/prepare-game-assets/README.md#inspect-a-game-pose)
  and [live detail changes](../../../scripts/prepare-game-assets/README.md#handle-redraws-and-detail-changes).
  Compare the same camera and pose across detail levels. Check live diagnostics
  to distinguish device limits, projected size and sustained frame timing.

## Verify the result

Follow [Review a change](../../../scripts/prepare-game-assets/README.md#review-a-change)
for `assets:prepare` and the relevant unit and browser checks. Verify each
affected selection against its own budget using [Check the output](../../../scripts/prepare-game-assets/README.md#check-the-output).
Use [Asset Studio](../../../scripts/prepare-game-assets/README.md#inspect-the-prepared-models)
(`assets:studio`) to compare the prepared result, then check affected gameplay
in the consuming app. Stop Studio before the browser suite uses its port.

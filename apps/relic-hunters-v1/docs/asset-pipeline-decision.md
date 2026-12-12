# Expedition models

[game-assets.json](../game-assets.json) selects the three prepared models and
limits their transfer size, geometry, materials, textures and animation. Vite
publishes content-addressed GLBs under the app base URL. Source files, revision,
export notes and rights live with the original artwork.

The opening uses one static image. When the expedition mounts,
`RelicSceneRuntime` creates one shared `AdaptiveModels` owner for its Babylon
scene. `relic-facility.ts` places Signal pillars along the room perimeter and
Atlas beacons at search pads. `relic-avatars.ts` anchors each Rallar explorer
at floor height beneath the existing hunter pose. The Visor hides the local
hunter. Received room-relative positions and review cues feed presentation only.

**Model quality** defaults to Auto. The shared selector uses device capabilities,
projected size and available levels. Low, Medium, High and Ultra cap model
texture edges at 512, 1024, 2048 and 4096 pixels respectively. A game budget
or hardware limit may lower the available detail. The first frame starts at
the selected camera pose. Subsequent camera movement can change detail.

Loading never gates the turn. Room surfaces, nameplates, rings, search pads,
pickup prompts and plan controls remain available if a GLB fails. Leaving the
scene releases its placements and cancels outstanding loads. See
[scene contracts](scene-contracts.md) for diagnostics and
[the browser tests](../../../tests/playwright/relic-hunters/vault.spec.ts)
for stationary entry, quality changes, failure and re-entry.

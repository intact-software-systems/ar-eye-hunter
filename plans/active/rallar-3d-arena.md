# Arena scenery and proposed spawns

Continue [phase one](rallar-3d-product.md) from 54dc63a5a0 on draft #1183.
GA3 already places a fixed vault twice. The arena still creates twelve pillars in four
columns and four beacons in createArenaWorld. Its size comes from layout.halfSize.
DEFAULT_ARENA_SIZE is 120 metres. FALLBACK_ARENA_LAYOUT owns six spawn points.
The starting preparation, model, Relic scene and arena package suites pass 547 tests.

Use the existing TypeScript pipeline and real Blender sources. Keep the games playable
without art. No gameplay, authority, replay, network or release changes. Prove each
new behaviour before editing its owner. Reproduce any suspected defect with a failing
test at the responsible boundary before fixing it. Remove superseded paths. Review
changed files and recursively affected support files in full. Revert slices in reverse
order if needed. Model files and saved games require no conversion.

## Task 1: Place variable-size arena scenery

1. Capture the existing positions, yaw, ring colours, scale and shadow attachment from
   apps/ar-eye-hunter-v1/src/game/scene/arena-world-view.ts. Exercise two widths
   (120 and 80 m), a moved fixture and the fixed vault. Demonstrate the current
   absence of arena selection and size-aware placement.
2. Author assets/3d/layouts/arena-lanes with 16 named Blender leaves, a 120 m
   reference square and transform-only GLB. Select it in AR Eye Hunter.
   Keep acid and magenta bindings stable by placement ID, independent of sort order.
3. Extend scripts/prepare-game-assets and packages/game-assets/layout.ts. Validate
   an optional positive referenceSpanMetres. Use a single shared transform for
   horizontal offsets at requested span. Preserve elevation, yaw and model size.
   Source LOD heights from validated model bounds once. Remove the vault height map.
4. Have AdaptiveModels.placeLayout expose placed anchors and model handles. Replace
   both arena coordinate loops. Keep rings instanced and unpickable, shadows attached
   and game-owned props unchanged. Verify missing decoration, reflected yaw, size,
   and that moving one anchor moves only its decoration. Show the prepared arena
   in Studio at authored size. Preserve vault selection and inspection.
5. Run preparation, game-assets, arena scene and Relic scene tests plus affected
   type checks. Compare all 16 real poses to the pre-change world at both widths
   as a one-time check. Allow future art edits without rewriting golden coordinates.

## Task 2: Inspect proposed spawn markers

1. Start from task 1. Demonstrate that a spawn leaf currently fails preparation.
   Add six named empties to the arena at the fallback positions, facing inward.
   Use an optional spawns array of id and anchor in layout.json. Keep fixed layouts
   valid. Share leaf resolution, world transform checks and ID uniqueness across
   kinds. Reject ambiguous, duplicate, stale and unmapped leaves before publication.
2. Expose proposals separately from models in the prepared layout. Keep them outside
   gameplay and model creation. Exercise nested transforms and verify arena placement
   is unaffected. Compare the six proposals to fallback points once in game coordinates.
3. In tests/game-asset-preview add independent visibility, selection, facing arrows
   and labelled pose readout for proposed spawns. Support inspecting markers alone
   and alongside models. Fit the camera, clear stale selections and dispose resources
   on layout changes. Preserve model-only layouts. Document Blender orientation
   and the inspection workflow in scripts/prepare-game-assets/README.md.
4. Exercise tests/playwright/game-assets in Chromium, including toggles, switching to
   the vault and back, and the production arena. Run focused suites, type checks,
   both game builds under nested bases and changed-file standards review. Re-export
   from saved Blender sources, compare bytes and verify an isolated edit. Keep the
   PR draft. Further kinds and authoritative binding remain separate product work.

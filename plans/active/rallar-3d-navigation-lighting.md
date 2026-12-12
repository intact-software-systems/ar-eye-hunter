# Inspect navigation surfaces and lighting markers

Continue [phase one](rallar-3d-product.md) from bf9923e943 on draft #1183.
The baseline passes 133 asset tests. Both games project scenery only. Preserve
that boundary for serve and build. Compare against the captured definitions and
prepared assets. Each layer is a proposal, with no pathfinding, physics, live
lighting, game, replay or platform changes. Keep the PR in draft.

Use the existing transform-only hierarchy, shared binding inventory, preparation
errors, layer controls and selection lifecycle. No second loader. Keep previous
layouts valid without the new arrays. Reproduce failures before fixing them.
Review whole touched files and affected support files. Commit TypeScript and tests
separately from controller-owned art, decisions and artist documentation. The
controller supplies real fixtures and proves deterministic exports, isolated
edits, publication stability, nested game builds and final validation. Restore a
matched source, description and export to roll back. Revert slices in reverse order.

## Task 1: Inspect navigation surfaces

1. Show rejection before adding optional navigationSurfaces bindings with id and
   anchor in scripts/prepare-game-assets. Represent a horizontal centred unit
   square on the glTF XZ plane. Use full composed X and Z lengths in metres
   (width and depth), centre and yaw. Allow positive nonuniform leaf scale for
   boxes and surfaces only. Positive vertical scale has no effect on the plane.
   Preserve uniform parents. Reuse unique IDs, leaves, sorting and diagnostics.
2. Extend tests/game-asset-preview with a distinct translucent surface and
   visible oriented border, highlight, independent Navigation surfaces control,
   dimensions, pose, selection reset, bounds and disposal. Preserve empty layers
   and phone usability. Use shared geometry and the existing inspector.
3. Prove nested rotations, non-square extents, invalid transforms, repeated
   bindings, omitted arrays and game projection in the existing layout suite.
   Exercise actual Studio via tests/playwright/game-assets/studio.spec.ts,
   including isolated layers and visible orientation. Keep previous assertions
   meaningful. Real examples are VaultApproach and ArenaCrossing.

## Task 2: Inspect point-light proposals

1. Show rejection before adding optional lightingMarkers entries with id,
   anchor and color (six-digit #RRGGBB sRGB string). Uniform world scale gives
   the radius in metres of a unit point-light guide. Use the existing anchor
   transform and common validation. Keep Blender lights and meshes excluded.
2. Extend the same Studio lifecycle with an independent Lighting markers control,
   colour-matched centre and three orthogonal range rings, visible selection,
   full radius framing, colour and radius readout, reset and resource disposal.
   Markers must stay legible alongside surfaces without illuminating the scene.
   Real examples are VaultLantern and ArenaLamp.
3. Prove composed scale, malformed colour, nonuniform scale, shared binding
   rules and unchanged game definitions. Verify marker-only inspection,
   switching, empty selection and colour/range in Chromium. Keep the existing
   mixed layers, model-only layouts and narrow screen controls working.

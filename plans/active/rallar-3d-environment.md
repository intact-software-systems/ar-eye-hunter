# Art-directed lighting and reflections

[Phase three](rallar-3d-product.md) · slices 21 and 22 · draft #1183

The arena and vault hardcode their hemisphere, ground and key colours. Studio
shows arbitrary inspection presets. Let the artist tune each game's light through
its selected layout without moving markers, replacing game rules or bundling
unselected data. Keep shared behaviour in game-assets, renderer-specific bindings
in their own packages. No new dependency, external requests or handset claim.
Use test-first fixes, real scenes, real prepared assets and both renderer proofs.
Controller owns Studio Three and Babylon UI, guide, decisions, proof and publication.
Revert changes in reverse order if colour, performance or teardown regress.

## Task 1: Author the environment palette once per layout

Add an optional complete environment palette to GameLayout and the two layout.json
descriptions, validated in read-game-layouts and forwarded via the existing plugin.
Use six-digit hex sky, ground and key colours, keep the current scene values as
the initial artwork. Controllers still own light directions, strengths, glow and
rim lights. Use shared Babylon code to apply these colours to both existing game
setups. Provide a reasonable fallback when no layout is present without copying
per-game palettes into multiple places. Preserve the existing separation of
proposal markers from shipped placements. Test invalid and changed input, prove
the distinct palettes reach actual scenes, verify unchanged model digests.
No new game state. Communicate API early. Scope package, prep, both layouts,
both game scenes and focused tests. No Studio, docs or browser files.

## Task 2: Add opt-in sky reflections

Use the real pillar experiment in tmp/reflect1183. Median cold navigation
through first readback rose 63.5 ms in Babylon and 218.6 ms in Three with its native
prefilter on SwiftShader. Avoid that work on default load. No use of internal Three
atlas APIs. Share a pure cube data function without importing renderer code. Add a single shared, renderer-neutral
generator for a small six-face RGBA sky cube using the environment's sky, key for
horizon and ground colours. Use the proven native Babylon RawCubeTexture path with
mips for explicit Ultra on capable devices. Respect existing environment ownership,
release on downgrade or disposal, restore scene settings and avoid work per frame.
Keep lower tiers cheap. Both games use it. The controller will bind the same data to
Three's native CubeTexture on explicit Studio selection. No private Three atlas layout,
HDR loading, global postprocess or per-actor probes. Prove colour sensitivity, quality
switches and lifecycle. Share the API promptly. Scope packages/game-assets, game scenes
and focused tests. No Studio, docs, browser files or commits outside the task.

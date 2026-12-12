# Inspect interactions and collision proxies in authored layouts

Continue [phase one](rallar-3d-product.md) at 9297e23aff on draft #1183.
The baseline passes 122 preparation and model tests. GA3 and GA4 give Studio separate
model and spawn layers. The importer has one leaf inventory. The Vite game plugin
projects only placements and reference span. Preserve that boundary for both slices.
Neither proposal creates game rules, hit tests, physics, network state or replay data.

Keep editable Blender sources with selected empties and deterministic transform-only GLBs.
Use TypeScript for repository tooling. Show the current limitation before each change.
Reproduce bugs before fixes at the responsible boundary. Share validation and Studio
selection across kinds. Remove superseded code and review all changed and recursively
affected files in full. Revert in reverse order with matching description and export.
Exercise both preparation and Chromium on each slice. Compare both games' Vite inputs
before and after isolated edits, then verify both nested builds, type checks, formatting,
repository checks and the full game-asset browser suite. Keep the stack in draft.

## Task 1: Author and inspect interaction anchors

1. Start with the search target in Relic's createSearchKiosk (room-local centre 4.1,
   1.5, 2.85 relative to the floor) and the nine pickupAnchors in FALLBACK_ARENA_LAYOUT.
   Add matching named empties to vault-bay and arena-lanes. Use the existing Z reflection
   and local +Z facing convention. Compare these initial poses once with the game sources.
2. Demonstrate rejection of the new input. Add optional interactions entries in
   layout.json with id, anchor and a descriptive action ID (search or pickup here).
   Use the shared schema and pose resolution in scripts/prepare-game-assets.
   Validate malformed action IDs, cross-kind duplicate IDs and leaf reuse. Test nested
   transforms, layouts with absent kinds and unchanged game outputs for serve and build.
3. In tests/game-asset-preview give interactions a distinct, directional glyph and
   independently labelled visibility control. Show action, ID, position, yaw and scale.
   Keep one selection lifecycle for all visible layers, including none, stale loads,
   changes of asset, framing, resource disposal and phone layout. Preserve model-only
   inspection. Update tests/playwright/game-assets/studio.spec.ts using source-derived
   poses. Prove mixed and isolated inspection on both layouts with a rendered change.
   Moving an interaction must leave every other layer and both games unchanged.

## Task 2: Inspect oriented box collision proxies

1. Build on task 1. Add collisionBoxes entries with id and anchor to the same two
   layouts. Author unit cube empties with display size 0.5 m at box centres. Fit two
   pillar envelopes in the vault and four rotated arena wall and pillar proposals
   using the first four fallback props as art references. Prove the original layout
   contract cannot represent these boxes.
2. In the same importer allow positive nonuniform scale only on mapped box leaves.
   Convert it once to full glTF XYZ dimensions in metres, including ancestor scale.
   Use composed translation and yaw. Keep parents and other kinds uniformly scaled,
   upright and finite. Test a nested rotated asymmetric box, rejected invalid sizes,
   name conflicts and previous publication after failure. Keep proposals out of games.
3. Reuse the Studio layer controls and pose inspector. Render distinguishable oriented
   wire boxes with visible selection and labelled dimensions. Frame all corners,
   dispose resources on switch, keep the grid and other layers usable. Prove independent
   toggling, correct dimensions and orientation, empty selection and reset on desktop
   and phone. Compare a moved, rotated and resized box against an unchanged export.
4. Document both workflows, axis mapping, excluded guides, recovery and limits in
   scripts/prepare-game-assets/README.md and record the decision. Studio shows proposed
   volumes only. Clearance, navigation and game binding remain separate roadmap work.

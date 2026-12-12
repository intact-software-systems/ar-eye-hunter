# Blender game art for AR Eye Hunter and Relic Hunters

## Goal

An artist can edit a textured environment and a rigged explorer in Blender, export each once and see both games draw them at an appropriate cost for the device. A developer can inspect all prepared versions and animation clips without installing Blender. The end demonstration is a walking explorer in a detailed environment that changes detail automatically as the camera moves.

## Global Constraints

- Use original editable artwork with packed dependencies, a self-contained GLB, export recipe, revision and rights. Keep repository tooling TypeScript. Temporary Blender scripts run outside the repository. Use metres, ground pivots and exported +Z front.
- Extend [preparation](../../scripts/prepare-game-assets/prepare-game-assets.ts) and [Vite selection](../../scripts/prepare-game-assets/create-game-asset-plugin.ts). Keep deterministic content hashes, selected outputs only, nested URLs, staged publication with the index last, no external fetches and per-game ceilings. Preserve the valid untextured case. Reject unsupported features with actionable asset errors.
- Both games use Babylon. Share actual repeated loading, quality and animation behaviour. Keep engine imports isolated from shared browser entry points. Retain an independent Three.js consumer of the exact prepared bytes. Avoid parallel checkers, legacy switches and duplicate loaders.
- [Arena rendering](../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts) and [Relic presentation](../../apps/relic-hunters-v1/src/game/scene/) own visual placement and teardown. Preserve initial Rallar setup, post-login start, room scope and authority. Follow [motion smoothing](../../examples/motion-smoothing/README.md) for accepted poses. No asset, bone, clip, loading callback or LOD choice can move the simulation, change collisions or scores, or require new network traffic.
- Start each change with a measured example or failing behavioural test. Reproduce defects at their owning boundary before repairs. Review touched files and their support files in full. Remove superseded paths as each capability lands. Keep independent code out of scope.

## Task 1 — Textured materials

Build a textured signal pillar with brushed metal, panel wear, recessed details and luminous markings. Keep its existing dimensions and separate lane rings. Support embedded PNG and JPEG with UVs, base colour, normal, packed occlusion/roughness/metallic and emissive maps. Use sRGB for colour and emission, linear data for other maps. Preserve untextured vertex colours. Validate actual decoding, dimensions, texture references, UV availability, aggregate decoded memory and file budgets. Downsize oversized source maps to game limits, share equal data and account for mipmaps. Keep source ceilings separate from prepared limits so resizing can occur. Evaluate KTX2 against baseline transfer, memory and decode costs before adding a decoder.

Prove a texture edit changes the URL. Malformed images, external dependencies, missing UVs and over-budget exports must leave the last good index intact. Test actual prepared pixels and channel meaning. Compare the old and new pillar at fixed views in Babylon and Three. Confirm one set of textures for twelve placements, clean disposal and continued play during failure.

## Task 2 — Rigged and animated models

Build a textured explorer with articulated limbs, a hand attachment and named Idle, Walk, Run, Jump, Land and Interact clips. Include a rigid animated scenery example. Validate allowed transforms at the correct hierarchy levels, unique targets, skeleton reachability, bind poses, joint and weight data, clip names, times, durations, channels, budgets and attachment retention before and after optimisation. Preserve the static transform rules for ordinary props. Use in-place animation and derive playback from accepted movement and actions.

Prove independent skeletons and playback for two actors sharing immutable assets. Check locomotion speed, crossfades, looping, one-shot completion, grounded feet, attachment motion, scene replacement, cancellation and disposal. Sample known poses at fixed times in both renderers and verify that changing animation leaves match state unchanged.

## Task 3 — Automatic scenery detail

Generate and publish simplified versions from master geometry. Start near 100%, 50%, 20% and 5–10% triangles, adjusting for silhouette, seams, material boundaries and measured cost. Demonstrate projected-size selection, hysteresis, offscreen culling, available-level selection and stable camera transitions. Prove useful reductions on repeated scenery in both games.

## Task 4 — Animated detail

Preserve deformation, bind poses, weights, attachments, clip time and blend continuity across mesh changes. Reduce distant pose work while preserving elapsed animation time. Demonstrate multiple independent explorers moving between distance bands without jumps, duplicated actors or new downloads per frame.

## Task 5 — Device quality and game integration

Deliver complete playable art upgrades in both games. Keep each game's identity, environment layout, silhouettes, prompts and readable actors. Use the arena and Relic's existing scene and budget evidence to decide placement and density. Replace obsolete procedural equivalents and stale policy claims. Keep gameplay usable on failed downloads. Provide low, medium, high and ultra choices with automatic selection using available capabilities and game budgets. Start with texture ceilings of 512, 1024, 2048 and 4096 pixels respectively. Avoid downloading unused higher tiers. Test switches, slow loads, scene exit and re-entry.

## Task 6 — Asset inspection

Evolve the existing preview into a usable development viewer for all selected assets. Browse models, orbit, inspect lighting and maps, toggle skeletons and attachment markers, play and scrub clips, compare detail and device profiles, and show consumers and measured costs. Derive facts from selections and prepared outputs. Keep developer tooling out of game bundles.

## Evidence and handoff

Extend [preparation fixtures](../../packages/tests/repo/prepare-game-assets/prepare-game-assets.test.ts), scene tests and [browser acceptance](../../tests/playwright/game-assets/pillar.spec.ts) at distinct failure boundaries. Exercise visible controls, missing and corrupt bytes, late loads, simultaneous actors and repeated disposal. Build both games from clean inputs and inspect emitted files. Record a decision when a new contract is adopted. Document authoring, game adoption, inspection and rollback by reverting a bad source selection and rebuilding.

Compare fixed views and three equivalent 60-second runs per scene and configuration. Record device, renderer, viewport, first playable frame, asset appearance, transferred bytes, texture decode and estimated resident memory, animation work, triangles, draws, p95 frame time and retained resources. Aim for 60 fps desktop and 30–60 fps mobile, at most 5% p95 regression and 100 ms additional startup at equivalent workload. Report noisy measurements and physical device availability separately from emulation. Review the whole change and publish evidence on the draft PR without a release handoff.

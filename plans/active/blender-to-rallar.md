# Implementation plan for Blender assets in Rallar games

## Proposal and definition of success

An artist should be able to change a bevel in Blender, export once, and see the change in two browser renderers without editing game code. A developer should be able to build a game from a clean checkout without installing Blender. Start with static props. The first proof is one original signal pillar shown twelve times in AR Eye Hunter and independently in a Three.js test scene.

Share the format, preparation tools and acceptance tests. Each game chooses its art, asset budget and loading policy. Keep engine dependencies out of Rallar's shared browser entry points. No changes to room traffic, simulation, collision, scoring or saved data are proposed.

## Why start here

- [AR Eye Hunter's arena](../../apps/ar-eye-hunter-v1/src/game/scene/arena-world-view.ts) builds four columns of three pillars. Each tapered body is 4.8 scene units tall, with a base diameter of 1.35 and a top diameter of 0.7. A separate ring carries the lane or warning colour. One body model tests repetition, placement and lighting while the game keeps control of the ring.
- [The arena runtime](../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts) builds the world synchronously and owns scene disposal. It gives us a concrete test for downloads finishing after the player leaves.
- [Dropworks scenery](../../apps/dropworks/src/scene/add-set-dressing.ts) uses Three.js. An isolated preview using the same engine version can expose accidental Babylon dependencies without changing Dropworks art.
- [Relic Hunters policy](../../apps/relic-hunters-v1/src/game/scene/assetPipeline.ts) and [tests](../../apps/relic-hunters-v1/tests/asset-pipeline.test.ts) require an approved set and measured headroom. Leave that game procedural. Its limits belong to that game.

## Proposed ownership

| Location                                   | Responsibility                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `assets/3d/signal-pillar/`                 | Keep the original, raw export and description together. The directory name matches the stable ID. |
| `scripts/prepare-game-assets/`             | Own the TypeScript entry point, validation, optimisation, output and worked example.              |
| `packages/tests/repo/prepare-game-assets/` | Exercise the command with temporary input and output directories.                                 |
| `apps/ar-eye-hunter-v1/`                   | Select assets by ID and own the Babylon integration, placement and teardown.                      |
| `tests/playwright/`                        | Verify the production arena and isolated Three.js preview using the same prepared file.           |

These paths and limits are proposals for the pilot. Record adopted design decisions in the repository decision record during implementation.

## First slice — turn a Blender export into a checked game asset

**Artist workflow.** Create a graphite, six-sided pillar with bevels that catch light, recessed panels and one asymmetric service hatch for checking orientation. Use the arena's dynamic lights. Keep the coloured ring separate. Use a single opaque material with standard metallic and roughness controls. Avoid baked directional shadows. Save a small, self-contained editable Blender file, the Blender version, export settings, creator and reuse rights together. For this pilot, keep the small original and raw GLB in version control outside the browser build. Revisit binary storage before accepting a large collection.

**Export contract.** Export the selected body as a self-contained glTF 2.0 binary. Use metres, Y up and a marked front facing positive Z in the exported file. Centre the origin on the base, apply transforms and name the root after the stable asset ID. For this pilot map one metre to one arena unit. Check dimensions within 0.01 units. Exclude cameras, lights, animation and external references. Propose initial ceilings of 256 KiB, 2,000 triangles and one material for this body only. Start without textures or extra decoders.

**Developer workflow.** Provide one TypeScript preparation command under `scripts/` and a short worked example. Its inputs are a raw GLB and a per-asset description with ID, source revision, rights, expected bounds, pivot and budget. Validate the input, prune unused data and deduplicate with glTF Transform, then validate the result against glTF and the asset description. Preserve required named nodes. Stage output before replacing anything. Report the asset ID, failed rule, actual value and expected value on error.

Emit one content-hashed GLB and a small generated index mapping ID to file, digest and byte size. Build each app with only its selected outputs. Keep preparation tools out of browser bundles. For the pilot, regenerate from the tracked raw export with locked tools during builds and CI. Ignore generated copies. Changing the editable source requires a fresh manual export and visual review. CI can verify the GLB but cannot establish that it matches the Blender file.

**Acceptance.** Start with a valid fixture and bad cases for a missing dependency, wrong pivot, wrong scale, oversized mesh and missing rights. Prove that failures preserve the previous output. Run twice from the same inputs and compare digests. Change the hatch, re-export and prove the ID stays stable while the URL changes. Check a clean build without Blender. Include a second, differently sized prop fixture to prove the tool has no pillar-specific rules.

### Implementation order

1. Write the fixture tests first. Include duplicate IDs, path traversal and an external URI. Reject these before reading any referenced resource. Check the actual bounds and triangle count from geometry independently of the description.
2. Add a proposed root command `npm run assets:prepare -- ar-eye-hunter-v1`. Resolve the app's selection against the source directory. Fail with a nonzero exit on any invalid input. Sort by ID and omit timestamps and machine paths so identical exports produce identical output.
3. Write validated files into an ignored, app-specific staging area. Publish hashed files first and atomically replace the index last. A failed batch must leave the last working index and all files it references intact. Ship only files referenced by the current index.
4. Invoke preparation before the app's development server and production build. Resolve URLs relative to the deployed app base. Test both a root and a nested deployment path. Check the production output with the pilot disabled to ensure it includes neither the model nor the optional loader.

**Exit check.** A clean checkout can prepare and inspect the selected prop without a renderer. A failure identifies the offending asset and leaves the previous successful output usable. Stop here if the same input produces different digests.

## Second slice — prove visual quality, reuse and safe failure

1. Capture the current arena from fixed near and far viewpoints. Record the browser, device, viewport, build mode, first playable frame, transferred bytes, draw calls, resource counts and p95 frame time on desktop and a representative phone.
2. Add the matching Babylon loader dependency to [AR Eye Hunter](../../apps/ar-eye-hunter-v1/package.json). Load the body once per scene and share geometry and material across twelve placements. Anchor each base at ground level, preserve the existing rotations and ring heights, and keep the imported geometry out of picking and collision. Avoid per-frame asset work.
3. Keep the pilot opt-in during evaluation. On load failure, keep the separate rings visible, report the failed asset once and allow play to continue. Dispose resources on exit and discard late results. Revert the pilot integration if the missing body harms readability. Avoid shipping two permanent body implementations.
4. Load the identical output bytes in a Three.js test scene. Check physical bounds, ground contact, hatch direction and material appearance under comparable lighting. Compare each renderer against its own reference view. Differences in tone mapping are expected.

**Acceptance.** Exercise normal entry, blocked download, corrupt bytes, exit during load and repeated re-entry. Verify one body download on cold entry, twelve visible bodies on success, no duplicates or growth in retained resources, and unchanged gameplay. Review paired screenshots for visible improvement at play distance, readable rings and unobstructed sightlines. Repeat the baseline route three times per configuration. Propose a maximum 5% increase in median p95 frame time and 100 ms in median time to first playable frame on each device. Treat noisy results as inconclusive. Report loader bytes separately from the GLB. Keep the pilot out of the default experience until visual and device checks pass.

Run focused preparation and scene tests, the [arena state tests](../../packages/tests/ar-eye-hunter-v1/arena-scene-state.test.ts), a production AR Eye Hunter build and a browser test entering through visible controls. Inspect the built app for missing files and accidental source art. Demonstrate that a second developer can follow the example from a clean checkout.

### Rollout and rollback

Use a build-time opt-in for the pilot. Keep one shared placement calculation. In the pilot build, start the import once during arena construction, attach all twelve bodies together when ready and invalidate the load when the scene is disposed. Keep the normal build unchanged during comparison. Verify the missing-body case from a player's camera before accepting that failure mode.

Compare both builds on the same route, hardware and graphics settings. Measure startup from navigation to the first interactive arena frame and record when the bodies appear separately. Measure frame times over the same 60 seconds of play after loading. If the pilot fails, disable the opt-in, rebuild and verify that the original view returns without GLB requests. If it passes, review the results before changing the default and remove the experiment switch when the choice is settled.

## What the pilot should tell us

A successful pilot earns a reusable static-prop workflow. A second production consumer should demonstrate whether a shared runtime package would remove real duplication. A larger art collection should justify its storage and distribution costs. Animated characters need evidence for skeleton, clip and attachment conventions. Compression and levels of detail should address a measured download, memory or rendering bottleneck. Automated Blender export remains optional and would require separate approval for Python in this repository.

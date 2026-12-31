# Living Clay implementation plan

**Goal** — Test whether a novice can pull, bend and recover a continuous volume on mobile before choosing Fjordfall's future drawing engine.

**Boundary** — Work on a branch based on the reviewed My First Friend v2 change. Keep v3 experiments in apps/fjordfall/living-clay and focused tests in packages/tests/fjordfall/living-clay. Import reusable geometry read-only. Do not change the v2 site, production routes, save records, dependencies or services. A playable v3 will use a separate owner-only origin, worker cache and local store.

## First experiment — a continuous ear

- [x] Write a failing Vitest example in packages/tests/fjordfall/living-clay/clay-volume.test.ts. Start with a round body. Pull a tapered ear from the top, then bend its tip sideways. Sample the tip, old tip, root and opposite belly. Confirm that the old tip moves away and the far side stays fixed.
- [x] Implement ClayVolume in apps/fjordfall/living-clay/clay-volume.ts. Keep the first field bounded and deterministic. Blend a tapered stroke into the body, then warp existing material locally. Preserve the pre-gesture state for cancellation and undo. Reject detached starts, non-finite inputs and moves outside the safe border.
- [x] Extract one indexed mesh using the existing creature/volume/to-surface-nets.ts. That routine repairs diagonal contacts in place, so give it a copy. Verify finite output, one connected component and two oppositely oriented faces per edge on the fixture. Check repeated extraction and exact undo.
- [x] Exercise the existing creature volume tests alongside the new cases. Report both the strengths and limitations of this fixture. It cannot establish arbitrary topology safety, phone performance or a winning engine.

A local Node probe of the 65³ field used the ear test coordinates, a fresh body per iteration, five warmups and 30 measured runs. Median and p95 milliseconds were 1.24 and 11.33 for pull, 0.92 and 7.51 for bend, and 9.18 and 35.46 for mesh extraction. One snapshot costs 1,098,500 bytes. The bent fixture has 10,312 triangles. The gesture model supports cancellation and one undo per completed drag. Full surface extraction is the next cost to investigate. These numbers exclude input, rendering and display latency and say nothing about phone performance.

## Second experiment — what follows the finger

- [ ] Create an isolated TypeScript interaction bench under apps/fjordfall/living-clay. Give the same contact and release traces to v2 geometry, the volume experiment and a hybrid with a fast deformation preview and settled volume. Keep cameras, initial silhouette, device, pixel ratio, warmup and workload matched. Label unsupported operations explicitly.
- [ ] Test at least a short ear, a long bend, a hollow, a tight join and repeated undo. Verify one commit per drag, cancellation on a second finger, no stale worker result replacing a newer edit and no delayed jump when a preview settles. Keep controls outside the hand. Capture phone portrait, short landscape, tablet in both orientations and desktop.
- [ ] Record separate input-to-visible-preview and release-to-settle timings, frame times, geometry bytes and peak memory where available. Report p50 and p95 with sample counts after warmup. Check a ten-minute session, backgrounding, rotation, offline reload and recovery. Never substitute a headless render for a physical-device result.
- [ ] Target 60 fps on capable devices and 30 fps sustained on the lowest supported phone, with p95 preview response under 50 ms. Compare silhouettes and seams after 100 edits. Reject lost strokes, broken undo, disconnected joins or a performance win bought by changing the player's design.

Begin with a dense reference field to make correctness measurable. If full extraction dominates, evaluate local dirty regions, adaptive tiles or a worker before increasing resolution. If a fast preview diverges, constrain the edit or retain the v2 path. Choose the simplest candidate that passes the same tests. No engine is selected by this plan.

## Later outcomes and decision gates

| Outcome                            | Evidence needed to advance                                                                                                                                                                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drawing and intelligent assistance | The same source stroke survives repair, preview, dismissal and undo. Fingertip occlusion and wrong-tool errors improve against v2.                                                                                                                                         |
| Emerging life and camera           | Anatomy responds to the player's actual shape. Motion pauses under contact. Both companions remain visible through creation, movement and re-entry.                                                                                                                        |
| The Other Island                   | Prove independent creature, bridge and terrain crossings and safe return. Undo, reload or interruption cannot strand either character.                                                                                                                                     |
| Private offline game               | Serve all required assets locally after verified installation. Use Rallar Data for versioned local records. Validate before writing, protect previous saves and expose recovery. Test a disconnected cold launch and an interrupted update.                                |
| Amateur trials                     | Meet or revise the explicit targets in the [product plan](fjordfall-living-clay-product.md) using anonymized physical observations. Keep v2 accessible throughout.                                                                                                         |
| Fjordfall integration proposal     | Trace existing create, edit, place, play and reopen paths to owners and tests. Inventory old saves and public contracts. Compare one replacement journey against current production in an isolated build. Obtain separate approval for migrations, retirement and release. |

## Working method

Write the smallest observable failure before each change, implement only that behaviour, then review the whole touched surface. Use independent review for geometry and interaction risks. Keep only the next two experiments detailed. Adapt later work to the evidence and record the chosen architecture separately once a decision is justified.

Run from the repository root with the Node version in .nvmrc or later.

```sh
node_modules/.bin/vitest run packages/tests/fjordfall/living-clay packages/tests/fjordfall/drawing/creature
node_modules/.bin/tsc -p apps/fjordfall/living-clay
```

A production release needs its own decision even if every automated check passes.

## Private playtest checkpoint

The v3 playtest uses the same bounded volume for preview and release. The [comparison command](../../apps/fjordfall/living-clay/README.md) tries the same starting circle and contact coordinates against v2, the editable volume and a mesh preview followed by a volume edit. In the shared Linux experiment the hybrid pull preview was faster at the median, but height jumped from 2.299 to 2.431 on release. The exact volume kept its height. V2 had no equivalent solid bend. Timing varied substantially between runs. This result favors predictable release for the playtest and leaves engine selection open.

The private build covers freehand and starter shapes, optional open-line inflation, paint, pull, bend, press, a wing suggestion and guided actions. A friend can fly, walk over a bridge or cross on three raised stones. A flower carried home marks discovery. The drawing and the two islands use separate camera framings. The explorer leaves the frame during close-up work. Edits run synchronously on the main thread. The worker only installs and serves the offline copy.

Still to measure on hardware are preview latency, long sessions, heat, rotation, Pencil behavior and unaided first use. Stress arbitrary shapes and joins, long histories, interrupted installations and save recovery before discussing an integrated build. No human trials have been counted. Production remains frozen.

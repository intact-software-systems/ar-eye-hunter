# From a Blender edit to a playable room

## Product outcome

An artist can introduce a prop, see it in a running game and revise its placement without writing application code. A designer can propose a gameplay location in Blender and see exactly which game rules would change before accepting it. A player can still enter, move and interact when a model is missing or the graphics tier changes.

Prioritise those three journeys before spending another cycle on rendering effects. A successful demo ends with a playable change in both games and a safe way to undo it. An attractive Studio screenshot alone cannot establish that.

## Starting point

- Five models and two layouts already round-trip through the [bundled Blender exporter](../../docs/decisions/game-assets/ga18.md). Follow the [pipeline README](../../scripts/prepare-game-assets/README.md) for the current workflow. Preparation and game builds work from portable exports.
- [Authoring measurements](../../docs/decisions/game-assets/ga16.md#replaying-the-phase-one-edits) showed one fewer manual operation for existing assets, with extra processing time. There is no measured first-asset time saving yet. The command needs an existing GLB and selection. [Studio placement edits](../../docs/decisions/game-assets/ga17.md) require manual transfer.
- Both games currently emit 20 GLBs totalling 5,473,040 bytes each. The [arena selection](../../apps/ar-eye-hunter-v1/game-assets.json) includes Scout and Fern Screen for inspection. Only [Relic](../../apps/relic-hunters-v1/src/game/scene/neon/relic-avatars.ts) places Scout. Neither game's current layout places the screen. Emitted bytes and requested bytes are separate measurements.
- [The Vite plugin](../../scripts/prepare-game-assets/create-game-asset-plugin.ts) publishes placements, span and palette. Other layers are proposals under [GA4](../../docs/decisions/game-assets/ga4.md), [GA5](../../docs/decisions/game-assets/ga5.md) and [GA6](../../docs/decisions/game-assets/ga6.md). The games own commands, movement, collision and scoring. Preserve that boundary throughout the following proposals.

## Phase 1 — Reduce work between source and preview

### Slice 1 — First export for a static prop

Start with a new, original untextured sign for Vault bay. In a clean copy, have a contributor use the documented manual path, then repeat with a comparable prop and the proposed workflow. Record elapsed human time, Blender processing time, edits outside Blender, attempts, and the first error the contributor cannot resolve. Counterbalance task order on a second trial.

1. Begin with the packed scene, stable ID, intended game, creator, rights, revision and explicit game limits. Offer a reviewable draft of the description and selection. Show measured bounds and pivot alongside the intended scale. Never infer rights or increase a budget to fit an export.
2. Extend the [author command](../../scripts/prepare-game-assets/author-game-asset.ts) with a distinct first-export operation. Reuse the staged exporter, selection reader and preparation checks. Keep existing replacement and byte comparison semantics. Detect collisions, unsupported scene contents and changes made during the preview.
3. Show the affected paths, prepared levels and cost before applying. Publish the reviewed source set together. On cancellation or failure keep the artist's scene, current selection, prior index and existing assets intact. Show the failing object, actual value, limit and correction.
4. Place the sign using an existing layout path, inspect it in Studio, then load the vault. Select it in the arena with an independent budget and verify that both games resolve the same source. Reuse requires no Blender installation.

**Proof of value.** A new contributor reaches a visible prop with no manual GLB export or JSON editing. Compare the trials above and report regressions as well as gains. Test duplicate IDs, missing rights, excessive triangles, a changed scene and interrupted publication on disposable inputs. Reopen a clean checkout and reproduce the prepared hashes. Expand to animated models and new layouts only after the static workflow succeeds.

### Slice 2 — Separate inspection from delivery

Let an artist keep comparison assets in Studio without bundling them into every game. First trace both games' static and dynamic placements and capture entry, avatar swap and quality-change requests. Never prune solely because a placement is absent from a layout.

1. Propose an explicit inspection-only selection alongside game selections. Reuse the same model IDs, budgets, preparation and cache. Make consumer inspection distinguish shipped and preview uses. Resolve and validate references before publication, including dynamically equipped bodies.
2. Pilot Fern Screen in Studio only and Scout in Relic plus Studio. Preserve pose comparison against both games' settings. Reject a production layout referencing an inspection-only model with the game, placement and missing ID.
3. Compare clean production builds against the baseline. With today's content, expect the arena to omit eight GLBs (2,147,104 bytes) and Relic four (73,488 bytes). Measure actual network traffic separately. Confirm the fern comparison, remote Scout, shared gestures and missing-download fallback still work.

**Proof of value.** A contributor can explain why every shipped model is present. Adding an inspection example leaves production indexes unchanged. A game can promote a model deliberately without duplicating its art. Restore the prior selections and rebuild to roll back.

## Phase 2 — Make placement review useful to designers

Let a designer move PillarWest, compare the result in context and carry a reviewed change back to Blender without retyping coordinates. Compare time, pose error and corrections with today's manual transfer. Preserve stable IDs and show the old and new world poses, parent transform, coordinate conversion, arena scaling and any unmoved proxy. Reject stale revisions and ambiguous mappings. Reopening the edited source and re-exporting must reproduce the reviewed pose.

Demonstrate a second edit in Arena lanes at two arena sizes. Keep any write-back proposal separate from today's export-only Python permission. Evaluate a Blender-readable interchange or assisted manual import before proposing additional Blender scripting.

## Phase 3 — Connect authored locations to game rules

Pilot the [Vault bay search marker](../../assets/3d/layouts/vault-bay/layout.json) against the [existing kiosk](../../apps/relic-hunters-v1/src/game/scene/neon/relic-facility.ts). First report differences without changing play. Then propose an explicit, reviewed mapping from a stable location ID to an existing game capability. Start by matching the current coordinates. Move the accepted target once and verify that the rendered object, prompt and usable target agree. Verify that an ineligible player still cannot search.

Use [arena pickup and spawn locations](../../packages/ar-eye-hunter/arena-layout.ts) as the second consumer. Show unintended changes before accepting a revision. Keep selection weights, eligibility and respawn rules in the game. Compare multiple field sizes, mirrored axes and occupied locations. Test two clients, reconnect and replay with the same accepted layout. Reject unknown actions, duplicate bindings, incompatible revisions and invalid positions before publishing. A delayed, corrupt or absent GLB must leave the accepted gameplay state identical.

Before promoting any proposal into shared game data, record the authority, version compatibility and rollback decision in the [decision record](../../docs/decisions/README.md). Keep one accepted source for each location. Roll back the game and its accepted layout together.

## Phase 4 — Validate playable spaces and reusable characters

- **Spaces.** Compare oriented collision proxies with existing movement rules. Demonstrate a blocked doorway, a valid detour and a spawn inside an obstacle. Require the game's clearance and reachability checks to agree with the preview before adopting proxies. Flat navigation rectangles alone cannot prove a route.
- **Characters.** Let a second game declare movement, actions and sockets for a different body using the shared playback runtime. Test missing clips and incompatible rigs at preparation. Demonstrate a new action, an equipped item and a body change across quality levels with unchanged command results. Use existing compatible rig transfer first. Fund general retargeting only if measured authoring effort justifies it.

## Product review before more effects

Repeat the artist trials on a clean checkout with someone unfamiliar with the pipeline. Compare first playable asset time, revision time, manual edits, failed attempts, emitted bytes and observed downloads. Publish the actual comparisons with the work. Revisit any step that merely moves work to a developer.

Play the same room entry, interaction and quality switch in both games under normal, delayed and failed asset delivery. Compare sustained frame times, memory, quality changes and interaction responsiveness on physical mobile hardware using matched camera paths. Handset evidence is outstanding. Browser emulation can check controls and layout only.

Reconsider new lighting, materials and post-processing after these workflows have demonstrated value. Prioritise a measured visual problem in a real scene and state its device cost before selecting an effect.

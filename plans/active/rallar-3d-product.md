# Rallar 3D product plan

## The outcome

An artist assembles a playable space in Blender. A game developer connects its named locations
to game rules. Players on different hardware see the same doors, objectives and players at the
same locations, with detail suited to their device. A second game can reuse the kit and the
tooling without copying a loader or adopting the first game's rules.

The first demonstration is deliberately small. Move a pair of ornamental pillars in Blender,
re-export the room and see the change in two instances of the Relic vault. Search the same
kiosk, walk the same routes and replay the same turn. Then use the same placement system for
a section of the AR Eye Hunter arena. The longer-term demonstration is an expedition across
several authored areas with animated characters, changing light and a bounded memory footprint.

## Starting point and constraints

[PR #1182](https://github.com/intact-software-systems/ar-eye-hunter/pull/1182) supplies the
[asset workflow](../../scripts/prepare-game-assets/README.md), a Three.js inspection studio
and the [Babylon runtime](../../packages/game-assets/). Both games select the same pillar,
beacon and explorer. Each currently ships twelve GLBs totalling 3,325,936 bytes. The explorer
has 17 joints and six clips. The games still construct spaces and position props in code.

[GA1](../../docs/decisions/game-assets/ga1.md#ga1) and [GA2](../../docs/decisions/game-assets/ga2.md#ga2)
remain in force. Keep editable sources, rights, portable exports, reproducible preparation and
Blender-free game builds. Keep shared behaviour in packages, preparation in TypeScript and
game-specific decisions in the games. A changed layout should reuse unchanged model bytes.

Follow the [game and motion boundary](../../docs/architecture.md#data-crdt-motion-and-game-stay-separate).
The game owns accepted state, movement, scoring and collisions. Visual loading, camera position,
device quality and animation timing cannot decide a result. An authored gameplay marker is a
proposal for validation. A future change that makes one authoritative needs its own game contract,
version agreement and replay proof. Missing decorative art must leave a playable game.

## Five phases

The order follows the work an artist and a player should be able to complete. Each phase ends
with an observable demonstration. Formats, library choices and subsequent implementation slices
remain proposals until tested against the preceding demonstration.

### 1. Author environments and levels

**Artist outcome.** Assemble modular rooms, courtyards and complete levels from reusable
assets. Preserve parent transforms, local origins, stable instance names and repeated pieces.
Preview the same arrangement in the studio and games. Report missing assets and invalid
transforms against their original Blender objects.

**Developer outcome.** Start with visual placement in Relic. Prove reuse in the arena, including
its variable dimensions. Extend the workflow to named spawns, interaction anchors, collision
proxies, navigation surfaces and lighting markers. Make each kind inspectable independently.
Keep layout and game-specific binding separate so an artist can safely move decoration.

**Proof.** Deliver a modular vault and an arena section. A visual edit changes their rendered
placement with no game code change. Two clients at different quality settings agree on room
identity and interaction outcomes. Invalid layouts leave the previous selection usable.
Before any gameplay binding ships, verify blocked routes, spawn clearance, pickup reach and
replay against the game-owned rules with art present and absent.

### 2. Animate and customise characters

**Player outcome.** A character can turn, move sideways, hold an item and gesture while walking.
Feet follow uneven ground and the head can track a point of interest. Characters can change
appearance without losing their identity or playback state.

**Developer outcome.** Extend current locomotion and one-shot actions with explicit states,
directional blends, bone masks, upper-body layers, named sockets, animation events, foot and
hand inverse kinematics, head tracking, modular outfits and retargeting between compatible rigs.
Define how unsupported rigs and distant actors degrade. Keep events cosmetic unless separately
accepted by game logic. Preserve the current four-influence export limit until both renderers
demonstrate equivalent deformation.

**Proof.** Two different rigs share a movement set. A walking interaction preserves foot phase,
the held item and the event count through culling, slow downloads and detail changes. Show the
same sequence in a live arena and a Relic replay. Measure foot sliding, attachment drift and
animation CPU time at several actor counts against the existing explorer.

### 3. Improve rendering quality

**Artist outcome.** Author daylight and interior lighting, reflections, surface cutouts and
transparent elements. Preview what players see at each quality setting.

**Developer outcome.** Evaluate HDR environment lighting, baked lightmaps, scalable shadows,
alpha cutouts and blending, atmospheric effects and post-processing. Compare compressed textures
with the current PNG and JPEG path on representative large maps. Include decoder cost, cold
startup and GPU memory. Introduce support only for material features that preparation can
validate and both renderers can demonstrate.

**Proof.** Compare fixed views of a lit vault, an outdoor arena, foliage and glass on desktop
and physical mobile hardware. Record exposure, legibility of objectives, transparency ordering,
lightmap seams, shadow cost and frame time. Low quality must keep routes and actors readable.
Retain a lower-cost lighting configuration if a device lacks the required capability.

### 4. Scale to larger worlds and crowds

**Player outcome.** Cross several connected areas, revisit an earlier one and encounter groups
of animated characters without a loading pause or steady growth in memory.

**Developer outcome.** Partition authored environments into loadable areas. Prioritise visible
and approaching areas, cancel obsolete work, share resources and evict unused assets under a
measured memory budget. Evaluate hierarchical LOD, occlusion, crowd batching and reduced pose
work. Add frame-time feedback with hysteresis while respecting manual quality ceilings.
Today's cache keeps requested levels until scene teardown.

**Proof.** Replay the same out-and-back route at 1, 10, 50 and 100 actors where supported.
Record visible counts, frame percentiles, stalls, requests, outstanding loads and retained
resources over repeated circuits. Report the largest sustainable population per device.
Memory must settle under the agreed budget after warm-up. Shared actors must survive eviction
of a neighbouring area. A failed optional area download cannot change room membership or scores.

### 5. Shorten the artist and developer workflow

**Creator outcome.** Edit a reusable kit, export it once, find every affected game, inspect
the result, compare it with the previous version and revert it safely.

**Developer outcome.** Add an author-only one-command Blender export, source/export consistency
checks, dependency discovery, visual comparisons, scene inspection and placement editing, and
searchable asset and animation libraries. Decide how edits round-trip to the editable source
before adding write controls. Keep CI and player builds independent of a Blender installation.
Any new repository language requires separate approval.

**Proof.** Have a contributor follow the guide from a clean checkout, change an asset shared
by both games and diagnose a deliberately stale export. Show the affected scenes, unchanged
unrelated hashes and a successful rollback. Compare elapsed authoring time and manual steps
with the workflow recorded in phase 1.

## How we will judge progress

Use fixed cameras, input traces, content and hardware for comparisons. The draft PR recorded
desktop p95 frame times of 16.7 ms in the arena and 33.4 ms in Relic. Initial desktop transfer
rose from 1.21 to 2.24 MB and 1.27 to 2.54 MB respectively. Relic's
[rendering contract](../../apps/relic-hunters-v1/docs/scene-contracts.md#rendering-and-diagnostics)
limits its cadence. These are reference observations from particular views, not device guarantees.
Phone emulation does not establish sustained performance on a handset.

- **Authoring.** Record time and files edited for one visual relocation, one kit reuse and one
  rejected export. A relocation after integration should require zero game source edits.
- **Correctness.** Compare transforms, visible controls, accepted commands, replay outcomes and
  teardown. Test failed and delayed art separately from a successful path.
- **Cost.** For equivalent content, start with three 60-second runs after warm-up. Investigate
  over 5% worse median p95 frame time or over 100 ms extra time to first playable input.
  Record bytes, draws, geometry and retained resources. Set explicit budgets before increasing
  scene density. Separate measured memory from estimates and emulation from hardware.
- **Adoption.** Require a second distinct consumer before generalising a game-specific feature.
  Document supported exports, unsupported features and recovery steps alongside the tooling.

These are product targets for evaluating tradeoffs. This planning PR adds no release gate.
Restore a known-good selection and rebuild to undo an art change. Revert the owning implementation
slice if it changes gameplay or resource lifetime. Avoid parallel permanent rendering paths.

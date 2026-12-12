# Rallar 3D character sockets and events

[Phase two](rallar-3d-product.md) · slices 11 and 12 · draft #1183

Keep presentation independent of game rules. No changes to accepted actions, simulation, picking,
collision, transport or saved state. Use the existing explorer and real prepared LODs. Inspect and
exercise current behaviour before extending it. Reproduce bugs before repair. Each task owns focused
tests and implementation together. Run npx vitest run packages/tests/game-assets and affected app
tests. The controller owns decisions, browser checks, publication and retiring this plan.
Revert in reverse order if playback or teardown changes unexpectedly.

## Task 1: Carry an item on a named joint

Replace SceneModel.grip and its blanket transfer of children with named joint lookup and explicit
placement-owned attachments in packages/game-assets. Migrate repository tests, leave no grip alias.
Prove the limitation on a real joint that has child bones. Keep only explicitly registered items
across detail changes, preserving local transform, identity and each rig's own hierarchy.
Support attaching before download, hiding until resolved, culling and restoration, removal and
disposal including a never-loaded placement. Keep missing joints harmless and the actor playable.
Define lifetime clearly. Prevent cross-scene or cyclic adoption. Test two sockets, multiple actors,
replacements and disposal using the existing package fixtures. Keep one owner of attachment logic.

## Task 2: Pulse a held light once at the interaction midpoint

Extend the shared motion calculation and adaptive placement to expose a cosmetic Interact midpoint
crossing count to consumers. Derive it from existing action progression. Avoid a second timer,
duplicate delivery during speculative layered playback, samples or redraw, and replay on restore.
Test exact boundary, overshoot, restart, interruption, unsupported motion, pending, culled,
throttled and LOD replacement against an uninterrupted reference. Keep actor counts independent.
Use task 1's socket on Grip.R and one shared, disposable non-pickable light ornament for arena
explorers (preview and live peers) and Relic avatars. Pulse visibly on the marker, settle back to
rest, and avoid stale flashes on reveal. Reuse existing interaction cues. Expose counts in existing
model diagnostics. Test consumer behaviour and teardown. No new gameplay cue or lighting system.

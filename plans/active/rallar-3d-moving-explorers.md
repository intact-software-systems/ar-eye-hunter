# Moving explorers in live play and replay

[Phase two](rallar-3d-product.md) · slices 13 and 14 · draft #1183

Use existing accepted movement only. Cosmetic motion must never change commands, replay ordering,
movement, collision, network traffic, score or camera. Start with measured evidence, reproduce any
bug in a failing test before fixes. Exercise real normal and low detail actors. Run focused Vitest
for packages/tests/game-assets, relevant packages/tests/ar-eye-hunter-v1 and Relic scene tests.
Parent owns independent Chromium probes, guide, decisions and publication. Revert in reverse order
if the game root or outcomes diverge. No new platform service, asset format or animation clock.

## Task 1: Signal once during actual movement

Two local arena clients recorded Walk with zero interactions. Relic's search proof never moved
during the cue. Give each live arena peer a cosmetic greeting on its first grounded horizontal
stride after observation. Do not trigger from spawning, redrawing, jumping, landing, an idle
peer or repeated movement after a greeting. Use arena-peer-view.ts and avatar lifetime.
In Relic's relic-review.ts give a single Interact pulse at the start of a valid nonzero camera_move
avatar journey. Respect existing cue deduplication and search behaviour. Use the shared GA7/GA8
playback for both. Test each source at its owner with loaded and delayed behaviour covered at
the shared level. Expose the current underlying locomotion clip alongside the reported clip in
existing model diagnostics so observers can distinguish a moving gesture from a stationary one.
Avoid adding a second action policy.

## Task 2: Blend directional strides while preserving facing

Demonstrate the same forward feet when an actor travels sideways before changes. Use the actual
joint axes and measured contact motion to implement continuous directional pose blends for
forward, lateral, diagonal and backward movement in shared game-assets playback. A procedural
directional layer on the authored Walk and Run is acceptable. Keep the upper body facing the
game's direction, with stable turns through wraparound and a planted-looking stride. Derive local
travel once from world displacement and facing for live arena peers and moving Relic avatars.
Do not swivel the game root. Respect Interact, airborne priority, phase, zero-time redraw, throttling,
late load and replacement, including direction changes during culling. Preserve existing forward
animation for unsupported rigs and callers without direction. Prove signed foot movement and
continuity at a direction change, root invariance, forward parity, fallback and attachment stability
on real prepared explorer levels. Record limitations and measured differences.

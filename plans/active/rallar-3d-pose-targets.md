# Foot placement, reach and gaze

[Phase two](rallar-3d-product.md) · slices 15 and 16 · draft #1183

Use model-local metres in the games' axes (+X right, +Y up, +Z forward). All targets are
optional visual input to ModelMotion. No simulation queries, game root edits, networking or
automatic actions. Keep the current target with the actor across culling, pending downloads
and detail replacement. Pose-only redraws use zero elapsed time. Reuse the directional layer
and sampled joint references. Measure real prepared explorer poses first. Prove bugs with
red tests before fixes. Keep one owner per calculation and unsupported chains on authored
motion. Run focused Vitest under packages/tests/game-assets and package typecheck.
The controller owns the artist-facing Babylon pose demonstration in tests/game-asset-preview,
browser proofs, guide, decisions and publication. Revert in reverse order for unexpected
pose, lifetime or runtime cost changes.

## Task 1: Ground the explorer on unequal support heights

Add optional ground input with left and right vertical offsets in metres relative to the
authored floor. Use the existing two-segment leg solution to place each foot over a step
or depression, preserving authored lift, sole orientation and directional stride. Include
Idle. Keep legal bone lengths, clamp unreachable offsets safely, share a bounded visual
pelvis correction for drops when needed, and leave airborne poses alone. Do not move the
game-owned anchor. Zero or absent ground must reproduce prior output. Removing input
restores the unadjusted pose. Document level assumptions and any limits. Measure both
soles against the respective heights at rest and in motion. Test non-finite and extreme
input, unsupported chain, direction and Interact together, and restoration through loading
and quality changes. Share the input shape promptly with the controller.

## Task 2: Reach with the light and track a point of interest

Add optional independent right-hand reach and gaze targets in actor-local metres.
Use the actual arm joint hierarchy to solve a bent elbow toward a reachable target after
the upper body layer. Define the endpoint, preserve Grip.R, reuse the leg solver's shared
geometry where applicable, avoid flipping or stretching on close, far and singular targets.
Turn the head toward the point with bounded yaw and pitch. Neither input may move the legs
or change the cosmetic event clock. Resolve both targets on an already grounded actor.
Prove measured error on real explorer levels, including simultaneous moving interaction,
zero-time editing and clearing, delayed arrival, hidden/revealed and LOD swaps. Check
unsupported, missing and invalid input without NaNs or leaking transforms into another actor.
Share the input shape promptly with the controller.

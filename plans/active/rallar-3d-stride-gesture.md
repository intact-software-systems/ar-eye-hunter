# Preserve character stride through gait changes and gestures

Begin [phase two](rallar-3d-product.md) at bc2c05fb96. The real explorer's
right foot world matrix differed from a phase-matched run by 0.4053 in its
largest component after a quarter walk plus 0.2 seconds running. An Interact
pulse during a walk changed the foot by 0.2890 against the walking control.
Reproduce in focused tests first. Use the packed explorer in Babylon.

Keep animation cosmetic. No authority, transport, simulation, art or platform
changes. Share one timing policy in packages/game-assets. Keep existing model
inputs, speed thresholds, distance rates, fades, static models, Orbit, culling,
throttling, zero-time redraw, per-instance isolation and teardown. Review all
touched files including support changes. Commit only owned files on the feature
branch. Controller owns documentation, decision, production browser checks,
independent measurements, publication and plan retirement. Revert in reverse
order. Stay in draft.

## Task 1: Keep a shared locomotion clock

1. In packages/tests/game-assets use actual bone transforms to demonstrate
   Walk to Run and Run to Walk lose the previous cycle fraction. Exercise
   repeated switches during a slow first download, hidden frames and detail
   replacement. Include a mid-fade comparison and an idle reset.
2. In packages/game-assets model-motion, model-playback and placement as needed,
   make the locomotion and full-body action state explicit. Carry normalised
   cycle phase between Walk and Run, then advance by the new clip's rate and
   duration. Start fresh on idle entry and exit. Keep Jump and Land exclusive,
   consuming overshoot once. Preserve Interact as a full-body action until task 2.
3. Use the same bounded timing logic before and after load. Remove superseded
   history or duplicate clocks. Avoid accumulating frame lists or sampling
   culled skeletons each frame. Preserve transition poses across LOD and track
   compatibility failures. Run focused game-assets tests, package and maintained
   test types, changed formatting and style review.

## Task 2: Layer a walking interaction on the explorer

1. Show Interact displaces the legs compared with an identical walking trace.
   In the shared playback owner blend Interact into the Chest subtree, including
   the arms and Grip.R. Leave the locomotion root, pelvis and legs untouched.
   Derive the mask from the loaded hierarchy. Keep rigs without that subtree on
   the existing whole-clip action path. Do not hardcode the asset ID.
2. Keep locomotion advancing throughout the gesture, including gait switches.
   Fade the upper body in and out. A fresh pulse restarts the gesture. Jump and
   Land take priority and cancel it. Ignore a gesture during those actions.
   Keep clip reporting Interact during the gesture. Preserve clocks, mask,
   held-item transforms and pose through delayed attachment, culling and detail
   switches. No duplicate action on redraw. Prove those behaviours in the real
   model and adaptive tests. Update obsolete exclusive Interact expectations.
3. In the existing AR Eye Hunter entrance preview trigger one gesture for one
   walking explorer when the preview starts moving. Preserve the other walker,
   existing duration and idle frame contract. Verify the cue once with a
   deterministic test. Relic already emits Interact from review cues. Verify
   that path with the existing scene tests, without adding a second trigger.
   Run focused tests, types, formatting and style review. Controller will run
   both builds, arena and Studio Chromium, and Relic vault replay checks.

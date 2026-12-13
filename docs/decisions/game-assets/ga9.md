# Stride direction and movement signals

### GA9

- Date: 2026-12-13
- Status: In force
- Other entries: extends GA7 and GA8
- Question: How should a moving explorer signal its presence while travelling obliquely to its facing?
- Options: Turn the game root toward every step, author separate clips for each heading or redirect the existing stride relative to facing.
- Decision: Derive local travel from observed horizontal displacement and yaw. Blend forward and lateral components through turns. On a compatible articulated leg, redirect the ankle in the sampled pose and solve hip and knee rotations while preserving the angle of the sole. Keep authored playback when the leg geometry is unsupported. Report the body clip separately from the active gesture.
- Ownership: Each game owns position and facing. The arena requests one greeting per peer avatar on its first eligible grounded stride. Relic requests a gesture for a nonzero room journey when the review cue starts. Shared playback controls the pose, action priority and cosmetic midpoint. A move still completes on the game timeline.
- Reason, as the plan states it: Speed alone gave sideways and backward travel the same forward stride. Turning the root would change the facing observed by other players.
- Code and tests: `packages/game-assets/model-motion.ts`, `packages/game-assets/directional-stride.ts`, `packages/game-assets/model-playback.ts`, `packages/tests/game-assets/`, `packages/tests/ar-eye-hunter-v1/arena-avatar-lifecycle.test.ts`, `apps/relic-hunters-v1/tests/scene/relic-scene-lifecycle.test.ts`
- Source: [Moving explorers plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/5f02dac0d5c59e9dc1f21c0660eb756e1284e163/plans/active/rallar-3d-moving-explorers.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

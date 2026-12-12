# Locomotion and walking interactions

### GA7

- Date: 2026-12-12
- Status: In force
- Other entries: confirms GA2
- Question: How can a gesture survive a gait or detail change without displacing the explorer's feet?
- Options: Restart whole clips on every change, or carry a shared cycle fraction between gaits and layer the gesture over the moving body.
- Decision: Use accepted horizontal speed and elapsed time to advance a bounded animation state. Walk and Run share phase. Idle and full-body actions break the stride. Use the Chest subtree for Interact when supported. Retain whole-body interaction on rigs without the mask. Jump and Land have priority. The preview can request a gesture locally. Relic supplies its existing review pulses.
- Ownership: The game supplies motion, action starts and placement. Shared playback resolves visual time through loading, culling and detail switches. Animation never moves the game-owned root, accepts commands or drives replay.
- Reason, as the plan states it: Whole-clip restarts changed the supporting foot on a gait switch and moved the legs away from the walking control during an interaction.
- Code and tests: `packages/game-assets/model-motion.ts`, `packages/game-assets/model-playback.ts`, `packages/game-assets/model-placement.ts`, `apps/ar-eye-hunter-v1/src/game/scene/arena-model-view.ts`, `apps/relic-hunters-v1/src/game/scene/neon/relic-review.ts`, `packages/tests/game-assets/`
- Source: [Stride and gesture plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/e1d0b6871b2a6fc18beccb27372ee87437792fd6/plans/active/rallar-3d-stride-gesture.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

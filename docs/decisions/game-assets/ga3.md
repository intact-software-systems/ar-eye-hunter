# Authored scenery

### GA3

- Date: 2026-12-12
- Status: In force, amended by [GA5](ga5.md#ga5) for collision box leaf scales
- Other entries: confirms GA1 and GA2
- Question: How can artists rearrange repeated decoration while each game retains ownership of its world?
- Options: Store a second copy of the scenery geometry in a room export, or bind named empty nodes to each game's selected models.
- Decision: Select transform-only Blender layouts per game. Prepare the layout and model selection together. Each mapped leaf supplies a stable placement ID, model ID, anchor name and pose relative to the layout origin. Embed the prepared collection in the consumer build. The game places the origin and owns interactions, collision and replay.
- Coordinates: Use right-handed glTF metres, Y up, yaw in radians and positive uniform scale. For Relic's left-handed scene reflect Z and negate yaw on each placement. Keep the Babylon model loader's existing orientation. Within a Three.js layout, turn the model half a revolution around its local Y axis under the anchor. Individual model inspection still shows the raw export.
- Reason, as the plan states it: Reuse unchanged model files, let a single visual edit reach every room and preserve gameplay when art is unavailable. The loader comparison in the implementation PR showed that matching anchor positions alone left model landmarks facing opposite directions.
- Code and tests: `assets/3d/layouts/vault-bay/`, `scripts/prepare-game-assets/`, `packages/game-assets/`, `tests/game-asset-preview/`, `apps/relic-hunters-v1/src/game/scene/neon/relic-facility.ts`, `packages/tests/repo/prepare-game-assets/`, `packages/tests/game-assets/`, `tests/playwright/game-assets/`, `tests/playwright/relic-hunters/vault.spec.ts`
- Source: [Vault bay implementation plan, slices 1 and 2](https://github.com/intact-software-systems/ar-eye-hunter/blob/0874515146407367b855982b9e7102d15a7a0d53/plans/active/rallar-3d-environments.md), [implementation and renderer comparison](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

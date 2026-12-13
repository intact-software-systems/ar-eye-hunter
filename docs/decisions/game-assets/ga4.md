# Arena proportions and authoring markers

### GA4

- Date: 2026-12-12
- Status: In force
- Other entries: confirms GA3
- Question: How can artists use one Blender layout across arena sizes and propose spawn locations safely?
- Options: Scale the whole root, or scale only horizontal offsets. Bind markers to game state, or inspect proposals separately before considering game rules.
- Decision: A layout can declare a reference span in metres. Compose its parent transforms before scaling X and Z offsets to the requested span. Keep Y, yaw and scale unchanged. Fixed layouts use authored offsets. Use validated model bounds for projection height. Bind rings and shadows in the game.
- Markers: A named spawn shares the layout's ID and leaf checks. Its local forward direction is Blender −Y, exported as glTF +Z. Studio can show spawns independently of models. Only the game supplies accepted spawn points. No marker enters simulation, collision or replay.
- Reason, as the plan states it: The original arena varies distances while keeping the same physical props. Artists need a way to inspect suggestions without changing gameplay by moving a Blender object.
- Code and tests: `assets/3d/layouts/arena-lanes/`, `scripts/prepare-game-assets/`, `packages/game-assets/`, `apps/ar-eye-hunter-v1/src/game/scene/arena-world-view.ts`, `tests/game-asset-preview/`, `packages/tests/repo/prepare-game-assets/`, `packages/tests/ar-eye-hunter-v1/`, `tests/playwright/game-assets/`
- Source: [Arena implementation plan, slices 1 and 2](https://github.com/intact-software-systems/ar-eye-hunter/blob/daff0eaab80fcb19435bbcb2586b5e0d3e3fcaf2/plans/active/rallar-3d-arena.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

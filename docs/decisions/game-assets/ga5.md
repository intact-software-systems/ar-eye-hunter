# Interaction anchors and collision boxes

### GA5

- Date: 2026-12-12
- Status: In force, amended by [GA6](ga6.md#ga6) for navigation surface leaf scales
- Other entries: amends GA3, confirms GA4
- Question: How can an artist describe an interaction or an oriented volume without changing an accepted game layout?
- Options: Copy coordinates into game code, put dimensions in a sidecar, or export poses and box dimensions from Blender and inspect them separately.
- Decision: Keep action labels and stable leaf bindings in the layout description. A proposed interaction uses the spawn facing convention. A collision box is a centred unit cube. Its leaf scale gives full dimensions in metres along local axes after parent scale. Compose the centre and yaw in glTF space. Only collision box leaves can have unequal positive scales. Parents remain upright and uniformly scaled.
- Ownership: One importer validates shared IDs, leaves and transforms. Studio displays proposals as independent layers. Both development and production game definitions keep only model placements and the optional reference span. Proposed actions never dispatch commands. Proposed volumes have no physics or navigation effect.
- Reason, as the plan states it: Artists can change poses and dimensions directly in Blender. Games retain their own interaction and collision contracts. The Studio comparison can expose drift without silently accepting it.
- Code and tests: `assets/3d/layouts/`, `scripts/prepare-game-assets/read-game-layouts.ts`, `scripts/prepare-game-assets/create-game-asset-plugin.ts`, `tests/game-asset-preview/`, `packages/tests/repo/prepare-game-assets/layouts.test.ts`, `tests/playwright/game-assets/studio.spec.ts`
- Source: [Interaction and collision plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b8f4883ee4c329de6af1614a3cff2de19a6419f1/plans/active/rallar-3d-interaction-proxies.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

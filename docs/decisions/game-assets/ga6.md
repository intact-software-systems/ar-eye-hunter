# Navigation and lighting proposals

### GA6

- Date: 2026-12-12
- Status: In force
- Other entries: amends GA5, confirms GA4
- Question: How can artists compare a walking surface and a light's reach with the same props in two games?
- Options: Export meshes and native lights, or describe the proposed areas with named empties in the existing layout.
- Decision: Bind an upright unit square or a unit sphere to a unique leaf. A square is horizontal in glTF XZ. Its full width and depth include parent scale. Its vertical scale must be positive and adds no thickness. Navigation surfaces join collision boxes as the only leaves that can have unequal positive scales. A point marker's uniform world scale is its radius in metres. The layout description holds its sRGB colour as six hexadecimal digits after a hash.
- Ownership: Studio shows independently selectable layers. Neither enters game definitions. Route connectivity, clearance and actual illumination remain separate decisions for each game.
- Reason, as the plan states it: Artists can inspect these proposals against existing scenery while keeping the transform-only export and the game-owned simulation.
- Code and tests: `assets/3d/layouts/`, `scripts/prepare-game-assets/read-game-layouts.ts`, `scripts/prepare-game-assets/read-layout-graph.ts`, `tests/game-asset-preview/`, `packages/tests/repo/prepare-game-assets/layouts.test.ts`, `tests/playwright/game-assets/studio.spec.ts`
- Source: [Navigation and lighting plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/9fa63e022ddf208b6204286a0c63fcbe8fef3db2/plans/active/rallar-3d-navigation-lighting.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

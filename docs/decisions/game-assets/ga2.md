# Animated game assets

### GA2

- Date: 2026-12-12
- Status: In force
- Other entries: amends GA1
- Question: How can two games share textured and animated artwork while keeping their own rules and presentation?
- Options: Share a Babylon runtime across both games, or implement loading and animation separately in each game.
- Decision: Publish an ordered list of self-contained GLBs per selected model, highest detail first. Derive each level from the same export. Share source loading within a Babylon scene. Each actor owns its skeleton and playback. The game supplies placement and accepted motion. Swapping a model preserves the pose and any held item. The independent Three.js viewer reads prepared files.
- Reason, as the plan states it: Artists export once. Reusing preparation and playback keeps model cost adjustable on different devices without changing the simulation or network traffic.
- Code and tests: `scripts/prepare-game-assets/`, `packages/game-assets/`, `packages/tests/game-assets/`, `packages/tests/repo/prepare-game-assets/`, `tests/game-asset-preview/`
- Source: [Blender game art plan, global constraints and tasks 2–6](https://github.com/intact-software-systems/ar-eye-hunter/blob/f78a11b985508f1dec2a3f4bee476cff6535155d/plans/active/blender-game-art.md#global-constraints)

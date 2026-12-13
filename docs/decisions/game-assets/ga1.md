# Static props

### GA1

- Date: 2026-12-12
- Status: In force, amended by GA2
- Question: Where should Blender artwork become a browser asset?
- Options: Require Blender during each game build, or check in a portable export and prepare it during the build.
- Decision: Store small editable sources with their self-contained GLB exports and reuse information. Prepare selected exports with TypeScript outside the browser. Each renderer owns its loading and scene lifetime. The game owns placement, rules and collision.
- Reason, as the plan states it: Developers can build without Blender and artists can change geometry once for both Babylon.js and Three.js. The tradeoff is that a reviewer must check that the export matches the editable source.
- Code and tests: `assets/3d/signal-pillar/`, `scripts/prepare-game-assets/`, `packages/tests/repo/prepare-game-assets/`
- Source: [Blender-to-Rallar implementation plan, first slice](https://github.com/intact-software-systems/ar-eye-hunter/blob/de56f742245dbccd537416822e2277fb3ec836e3/plans/active/blender-to-rallar.md#first-slice--turn-a-blender-export-into-a-checked-game-asset)

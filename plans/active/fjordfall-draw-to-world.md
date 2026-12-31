# Fjordfall drawing implementation plan

> Use subagent-driven development and TDD on the game itself.

**Goal** — Draw on paper, make a 3D creation, then place it in the world. A curling creature and a precise house must both work. Keep the opening artwork, walking and the full extent of each world.

**Architecture** — Extend the existing React studio and Three.js renderer in apps/fjordfall. The drawing owns the editable ink. Studio creates a draft and commits a confirmed placement. Keep the existing save contract, offline worker, Rallar setup and post-login start. No new services or network requirements.

**Spec** — The player flow and regression examples below define this integration. The earlier private builds are evidence only.

## Global constraints

- Freehand starts unassisted. Hide the grid on new paper. Preserve intentional curves, colours, layers, erasing, undo, redo and keyboard use.
- Keep direct placement, returning to paper, existing creation tools, animation, offline re-entry and cooperative play. Use the same model in preview and the world.
- Test real controls with mouse and touch, including small portrait, short landscape, tablet and desktop. Record device limitations.
- Before each change demonstrate the gap, then test at the owner, implement, rerun and review. Document decisions, failures and outcomes in the PR.

## Review focus

- Jitter should straighten only on request. A hooked arm stays curved.
- Taps, cancellation and changing tools cannot add stray marks.
- A cube needs equal dimensions. Soft bodies need smooth silhouettes and legible painted details.
- Returning to paper, revising and reloading offline must preserve work.
- Slopes meet at chunk edges, with unchanged walking, water and picking.

## Next two slices

### Task 1 — Paint without a grid

- [ ] Verify existing paint tools and history through the production drawing board. In packages/tests/fjordfall/drawing and tests/playwright/fjordfall cover a shaky line, a near square and circle, a curved stroke and disabled correction.
- [ ] Extend drawing/board and drawing/drawing-tools.tsx. Expose optional Snap on paper, use one stroke calculation for preview and commit, and preserve precise tools, visibility preferences, pressure and editable layers.
- [ ] Run focused Vitest and Playwright journeys, typecheck, review the diff and compare the result to the house and creature goals.

### Task 2 — Give drawings volume

- [ ] Trace drawing/forms, world/studio/creation-mode.ts and scene/creations through existing shape and surface tests. Demonstrate the gaps with a hard shape and an irregular curved outline.
- [ ] Make geometric and rounded choices easy to reach in the same draft. Preserve the drawn colours and dimensions wherever representable. Show limits and allow reversal.
- [ ] Check the preview from the side and after placement. Test smooth and hard forms together with protected edits.

## Remaining outcomes

- Pull and turn with visible feedback. Preserve a curved drag, and support resizing straight solids. Provide reversible smoothing, rounding, straightening and creative details.
- Keep the journey from paper to a confirmed world location clear. Check revision, undo, companion animation and offline restoration through visible actions.
- Soften natural terrain and the distant skyline without shrinking the world or altering gameplay. Measure chunk cost and verify editing.
- Review the whole PR, build the game and check performance, responsive layouts, saved creations and offline play. Resolve findings with reproductions before fixes.

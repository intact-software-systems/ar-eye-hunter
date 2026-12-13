# Find, compare and place art in Studio

[Phase five](rallar-3d-product.md) · slices 29 and 30 · draft #1183

The current Studio has zero search boxes, comparison buttons or editable
placement fields for Vault bay (tmp/workflow1183/visual.ts). A WebGL canvas
copy between frames had zero painted pixels versus 69,294 just after render.
Capture only upon request inside that frame. No second renderer, persistent
drawing buffer, server write, external upload, new runtime dependency or
game change. Use the prepared catalog and shared inspection controls.
Use TypeScript, browser proof, focused checks and scoped commits. Fix bugs
test first. The controller owns the guide, decisions, clean checkout trial
and publication. Revert the affected Studio commit to roll back a tool.

## Task 1: Find and compare

Make models, layouts and animations searchable by title, identifier, game
and clip. Give keyboard-accessible results, no-match feedback and a clear
way back. A clip result opens the right game and paused action from zero.
Use levels[0].clipSeconds and the existing selection and load lifecycle.
Avoid stale selection on rapid changes. Test with real assets.

Let an artist download the rendered viewport as a reference PNG and
compare that file after rebuilding. Keep the file local and label the
reference distinctly. Never silently scale mismatched frames. Return
to live view, handle decode failures and discard stale work on teardown.
Exercise download, reload, unchanged and changed pixels in Chromium.
Scope tests/game-asset-preview and tests/playwright/game-assets.

## Task 2: Rehearse placement edits

Edit only a selected visual model in Studio layouts. Expose world X/Y/Z
metres, yaw degrees and positive uniform scale. Show the resulting pose,
selection and bounds, reset to authored values and handle invalid edits
without corrupting the view. Preserve edits per placement while switching
layers. Discard on layout reload and state that clearly. Keep markers,
collision, gameplay and original catalog data untouched. Reuse the layout
owner and controls. Test model edits, reset, switching and invalid values
in Chromium. Scope Studio and its tests.

Blender remains the editable source. Transfer using Blender world
(x, −z, y), Z yaw and uniform scale. A transformed parent distorted a
direct local edit in a saved Blender test. Clearing and keeping the world
transform before editing and reparenting with Keep Transform reproduced
the intended pose within 0.00001 (tmp/placementproof1183/report.md).

# A second explorer and modular field kit

[Phase two](rallar-3d-product.md) · slices 17 and 18 · draft #1183

Use evidence from actual rigs and built levels. Retarget offline in Blender by appending
the six Wayfinder actions to a separate armature with the same hierarchy, local axes and
lower body but different shoulders and arm lengths. Keep the game loader and format.
The controller authors the packed rallar-scout Blender source, export, description and
selection in both games, owns Studio controls, documentation and browser checks.
No extra rig downloads unless selected. No authoritative state or changes to rules.
Run focused tests under packages/tests/game-assets and both games' affected scene suites,
typecheck and verify Studio plus nested builds. Reproduce bugs with red tests first.
Revert in reverse order if motion, disposal or asset budgets regress.

## Task 1: Share movement between the two rigs

In packages/game-assets/place-explorer.ts accept either explorer id, defaulting to
rallar-explorer. Use the shared helper to place the new rallar-scout for a distinct
role in Relic (remote hunters) and keep the existing explorer for local hunters. Keep
identity tied to the same player. Inspect consumers first. Add focused evidence in
packages/tests/game-assets against the actual prepared rigs proving that proportions
differ, all six actions transfer and movement, gestures, ground, reach and Grip.R work
on both. Exercise Relic scene ownership with the affected app tests. No runtime retarget
loader or redundant validation. Communicate API to controller. Own only package code,
Relic avatar integration and focused tests. Controller provides assets shortly.

## Task 2: Change outfit pieces in place

Build interchangeable helmet and shoulder accessories in packages/game-assets for both
explorers using the existing joint attachment lifetime. Use distinct, legible fitted shapes,
no per-frame reconstruction. Independently toggle both pieces on a live actor without
losing movement, grip, interactions or placement. Provide a simple shared API usable by
Studio and both games. Put an example on arena peers and remote Relic hunters. Keep cost
bounded, avoid hidden unused meshes, and dispose removed resources. Prove replacement,
culling, delayed loads, LOD swaps and disposal in focused tests. Report exact controls
to the controller for the Studio demonstration. Own packages/game-assets, focused tests
and the two peer integrations.

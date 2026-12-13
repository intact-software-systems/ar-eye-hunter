# Export once and identify affected games

[Phase five](rallar-3d-product.md) · slices 27 and 28 · draft #1183

Preparation accepted an unrelated .blend beside a valid pillar GLB in an
isolated checkout (tmp/workflow1183/audit.md). Blender 5.3.1 with a trusted
local exporter reproduced all seven GLBs byte for byte (verified.log).
Keep TypeScript in the repository. No inline or tracked Python. Never
require Blender for builds or ordinary CI. Reuse existing decoders and
preparation. Use test-first fixes and scoped commits. The controller owns
the workflow guide, decisions, real author trials and publication. Roll
back by restoring the source, description and matching export together.

## Task 1: Discover consumers and placements

Expose a shared TypeScript selection discovery API under scripts/prepare-game-assets
for author tooling and Studio. Reuse the existing decoded game selections and
readGameLayouts in one owner. Remove duplicated discovery or checks, including
Studio game enumeration. Avoid repeating expensive preparation for each lookup.
Distinguish a selected asset from an authored placement and from possible dynamic
code use. Support unambiguous targets by relative source key (signal-pillar or
layouts/vault-bay). List app names, selected layouts, bound anchors and model IDs
in deterministic order. Do not silently omit invalid selections. Verify both
real games, a synthetic subset, removal and invalid data. Communicate the API
early. Scope shared prep, Studio config and focused tests. No commands yet.

## Task 2: Stage, validate and publish author exports

Add npm run assets:author -- <inspect|check|export> <key> to the TypeScript
tooling. Show affected games and authored placements. Use inspect without
Blender. Check by fresh temporary export and exact byte comparison. Export
preflights the candidate with the existing preparation path for every affected
selection before replacing the single GLB by rename. Keep source and rights
under artist control. Print affected paths and changed digests or layout
transforms. No partial overwrite on rejection or stale concurrent change.
Reject invalid keys, redirections and missing input. Clean scratch on failure.
Use execFile with explicit argv and a trusted absolute RALLAR_BLENDER_EXPORTER
outside the repo. Invoke blender --background --factory-startup --disable-autoexec
<absolute blend> --python-exit-code 1 --python <exporter> -- <absolute staged.glb>
<static|animated|layout>. No shell construction. Missing exporter should explain
setup. Keep tests independent of Blender with a controlled exporter boundary.
Cover rejection, stale, success, both consumers and unchanged unrelated hashes.
No backup implementation here. Authoring uses version control for the original
source set. Scope scripts, package command, associated command contract if required,
and focused tests. No tracked assets, docs, browser code or CI changes.

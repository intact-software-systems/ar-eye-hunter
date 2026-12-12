# Foliage, glass and local shadows

[Phase three](rallar-3d-product.md) · slices 19 and 20 · draft #1183

Use the actual prepared GLBs, Three Studio and Babylon game renderer. No gameplay
binding, release handoff, decoder dependency or physical handset claim. Keep current
opaque bytes stable and cheap lighting available. Prove defects before fixes. The
controller owns fern-screen art and budgets, Studio comparison UI, browser checks,
measurements, documentation and publication. Revert by removing the showcase
selection and lighting integration before reverting material support.

## Task 1: Prepare and preserve cutouts and tinted panes

In scripts/prepare-game-assets and focused package tests extend the existing core
glTF pipeline to accept validated MASK and BLEND alongside OPAQUE. Start from the
existing rejection and the actual fern-screen GLB supplied by the controller in
/tmp/rallar-art.gxuqr3Qq/fern-screen.glb. Preserve base colour alpha when consumed at
every level, respecting sRGB filtering, while keeping unused alpha ignored on opaque
materials. Avoid ambiguous shared texture semantics. Check cutoff and factor validity,
retain missing-material diagnostics and cover malformed input. Demonstrate cutout
coverage and partial alpha after resizing and ensure unrelated opaque hashes stay
stable. Use existing check owners and maintained prepare-game-assets tests. No new
loader or format. Controller handles both renderer demonstrations and app selections.

## Task 2: Offer bounded directional shadows in both games

Use the measured treatment in tmp/lighting1183/lighting.ts (sun and renderShadows)
and its fixed views as evidence. Implement shared optional local floor shadows under
packages/game-assets with minimal wiring in the two games. Only explicit Ultra on
capable hardware opts in. Preserve the existing cheap look otherwise and on quality
changes. Use the existing directional key and actual floor. Give the arena receiver
enough shading headroom only while shadows are active. Keep the caster list bounded
and near the view, avoid repeated scans of the scene, stale entries and leaks.
Support moving actors, culling, replacements, camera movement and disposal. Keep
mesh selection and lifecycle owned by the shared model runtime. Do not run extra
simulation steps or change game authority. Test at the owning layers, prove on both
game scenes and document tradeoffs to the controller. No speculative shader features.
Scope packages/game-assets plus both game scene integrations and focused tests.

# Fjordfall · Offline drawing prototype implementation plan

Pair this experiment with the [product plan and player tasks](fjordfall-offline-creation-product.md). This branch contains plans only. If approved, run the experiment in a separate TypeScript build on a dedicated HTTPS origin. Give it its own worker scope, caches and disposable local drafts. Keep it out of the production entry, installer, shared rooms and release assets. Remove the experimental deployment to roll back. Never open or upgrade the player's existing saves.

## Baseline and choice of approach

Trace [gesture handling](../../apps/fjordfall/src/controls/profiles/spatial-input.ts) through the [view](../../apps/fjordfall/src/controls/profiles/spatial-view.ts), [stage](../../apps/fjordfall/src/controls/profiles/spatial-stage.ts) and [spatial stroke](../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts). Today [FJ200](../../docs/decisions/fjordfall/fj200.md) supports starting in air, turning and grouping edits on Apply. The [model](../../apps/fjordfall/src/drawing/extrusion.ts) allows a 64 by 64 grid with at most 16 depth layers. A soft preview that silently becomes stepped on save would fail the product test.

Compare the existing workshop against a separate experiment that keeps source strokes, attachments and edits. Reuse Three.js and existing camera and input calculations where their semantics match. Avoid a second production editor. Smoothing the existing mesh alone is cheaper but cannot recover the part the player meant to bend. A full clay simulator adds uncertain memory and remeshing costs. Try a rounded silhouette and attached curves first. The trade-off is limited freeform carving and imperfect joins. Inspect those from behind before expanding.

Reconfirm the current checkout, tests, worker and saved data boundaries before implementation. Use the existing Fjordfall app workspace for experimental browser code, the [drawing tests](../../packages/tests/fjordfall/drawing) for geometry and [Fjordfall browser tests](../../tests/playwright/fjordfall) for touch and offline journeys. The experimental entry must require a deliberate build selection. Verify the normal artifact excludes it.

## Slice 1 · Draw, pull, turn and recover offline

**Prove the interaction first.** Write failing tests for a crooked outline, a tail rooted on the visible side and a cancelled pull. Add one browser journey starting with blank paper, using the same movements as the player task. Confirm each failure, then implement the smallest path that passes.

1. Bind the canvas after the scene, camera and draft are ready. Capture the first contact, surface hit, view and selected grip. Disambiguate tap from drag with a small movement tolerance in CSS pixels. A stationary pause changes nothing. Resolve paper, body, background or grip once per gesture. A second touch cancels the tentative mark before orbit or zoom. On pointer loss, rotation, backgrounding or cancellation discard the preview and release capture. Provide labelled turn, select, dot and pull alternatives for keyboard and single-pointer use.
2. Keep raw points and colour. Resample a working copy at even spacing, preserve corners and preview small gap closure. Use a bounded local grid inside a simple outline. Estimate distance to the edge, smooth the interior height and join front and back at the rim. Scale thickness with the fullness grip. Until the first body exists, a nearby endpoint continues the previous line. An open, crossing or tiny outline stays editable as a stroke. Never silently fill an ambiguous crossing.
3. Anchor a new curve at the visible hit. Keep the drawing plane through the anchor facing the starting view. Round and taper the swept curve, overlap its base with the body and shade the seam. Blend a tip drag along the curve while keeping its root attached. Recompute attachments from their positions on the body when fullness changes. Reject invalid previews without changing the draft. Check front, side, rear and tilted views.
4. Keep original strokes, ordered edits, part identities, local attachment coordinates and undo position in a versioned prototype record. Rebuild geometry from it. Never persist a screenshot as the editable work. Save each completed edit atomically through the existing browser-local data facility under an isolated key. Mark saved only on success. Keep the prior good record on failure, show retry and warn before leaving. Preserve both original and finished versions when restoring. Fork the first edit of a restored sketch so it cannot destroy the prior finish. Never infer the source by reversing smoothing. A view change creates no edit.
5. Use the existing [installation behaviour](../../apps/fjordfall/README.md) and [worker](../../apps/fjordfall/offline.ts) as references. Install all required code, guide content and assets together. Signal readiness only after verifying the complete build. No external fonts, models, analytics or remote fallback during offline use. Disconnect before drawing, close all tabs, relaunch from the installed origin and edit again. Simulate interrupted installation, blocked storage and a failed write. Never claim offline readiness or a saved edit falsely.

**Exit evidence.** On an offline reload compare raw points and independently observed silhouette, colour, tail root, fullness and undo state. Turning must leave geometry unchanged. Moving a grip back to its origin leaves no edit. A drag crossing the background never switches to rotation. Compare accidental marks, tap selection versus dot placement and rear attachment with the baseline. Stop to repair lost work, unreliable depth or an unattractive rear view before adding assistance.

**Legacy boundary.** Preserve the current air-start gesture, precision grid, protected parts and saves in the baseline. Re-run existing input and offline tests. No production conversion or compatibility adapter is proposed.

## Slice 2 · Offer a possibility and teach one gesture

**Start with failing behaviour tests.** A lopsided ear stays single until accepted. Dismissing a mirror leaves the exact draft and undo history unchanged. Leaving the guide halfway preserves the player's strokes and removes the overlay. Both paths must work after offline restart without ever opening help online.

- Select an attached stroke and request Sparkle. Reflect its points across the body's original centre plane in model coordinates. Check that the reflected root can attach to the other side, stays within bounds and does not duplicate an existing part. Hide impossible suggestions and explain an unavailable match on request. No animal classifier is needed.
- Derive the faint preview from the current draft. Invalidate it on source edits, undo or selection changes. Accept once as an independently editable part with a new identity and one undo entry. Undo a later stretch without altering the first ear. Dismissal, interruption and reopening must never apply a pending suggestion.
- Offer **Help me make** explicitly. Bundle one illustrated creature recipe as small local drawing paths. Demonstrate a loop, an attachment and a pull over the same canvas using the same editing operations. Make every step skippable. Keep guides out of hit testing and saves. Test replay, reduced motion, exit and resumption of free drawing.
- Cover the normal polished view, original comparison, reversible restoration and optional enhancement in a single disconnected session. Store only committed facts. Verify the same raw strokes survive a restart and independently editable parts remain distinct.

**Exit evidence.** Compare against the [player tasks](fjordfall-offline-creation-product.md). Separate voluntary assistance, successful discovery and facilitator rescue. If assistance adds interruptions or erases personality, simplify the proposal before expanding the catalogue.

**Legacy boundary.** No production assistant, menu, public export, saved-format change, generated media or new dependency is assumed. Review every touched implementation and test file in full. Remove obsolete experimental paths and check the unchanged production journey before any integration proposal.

## Measurement and repeatable checks

These are trial targets, not measured results.

- Measure the same 60-second drawing, pulling and turning sequence on a lower-powered supported phone and an iPad in both orientations. Record device, browser, power mode, build and sample count. Aim for 95th-percentile frame intervals at or below 33 ms while dragging and input to next rendered preview below 50 ms at the 95th percentile. Browser frame timing is a proxy for display latency. Check finger tracking directly too.
- Begin with a bounded 128 by 128 working grid per active body, at most 256 resampled points per preview curve and one update per animation frame. Preserve source data. Reuse buffers and lower preview detail before sacrificing input. Recompute final geometry on release. Reject stale results after undo. Repeat 20 create, undo and reopen cycles. Check for growing retained meshes, context loss or browser reloads. Record unavailable memory metrics honestly.
- Measure compressed install bytes for both builds. The normal [cold visit test](../../tests/playwright/fjordfall/first-visit.spec.ts) must stay below 2,000,000 gzip response bytes. Report the isolated prototype total and delta separately. Reconcile any excess before proposing production integration.
- In a clean profile install the experimental production build once. Block the network before the first drawing. Check the request log for remote dependencies, relaunch after closing and use every control including Help. Verify Safari and Home Screen installation separately on iOS and iPadOS. Do not rely on a development server or a previously open tab.

Use the Node major from the repository and run focused Vitest cases first. Then run these existing baselines and the new prototype journeys against the deliberately selected build. Add a separate launch command for the experimental build when its entry exists.

```sh
npx vitest run packages/tests/fjordfall/drawing/spatial-stroke.test.ts packages/tests/fjordfall/drawing/space-stroke.test.ts
npm run build --workspace fjordfall
npm -w fjordfall run test:browser -- spatial-input.spec.ts spatial-drawing.spec.ts offline.spec.ts first-visit.spec.ts --workers 1
```

Use visible controls in Chromium and WebKit. Verify actual geometry, recovered data and cancelled edits alongside screenshots. Record failed attempts separately from retries. A successful automated run cannot establish physical comfort or creative satisfaction.

## Decision after the experiment

Compare the same shapes from several angles, including seams and silhouette drift. Require safe recovery, acceptable measured responsiveness and improved first-time control before considering a larger experiment. If the benefit comes only from the gestures, carry that learning back to the existing renderer. If rounded geometry matters, first prove that appearance, attachment, collision and editing survive transfer into play. A later island, house or companion experiment needs its own evidence. Nothing here lifts the freeze.

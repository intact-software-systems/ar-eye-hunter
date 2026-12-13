# Fjordfall workshop

## Outcome

A player can draw any shape, inspect it up close, edit it, test it and then place it in a world. No map interrupts Make 3D. Keep the existing TypeScript SPA, React, Three.js, Rallar and offline solo workflow. Preserve the existing twelve abilities, advanced rules, old saves, export and room authorization. Use the tugboat mockups from the design conversation as visual references for desktop and portrait layout. The drawing is its illustrated face. Forward for travel can differ.

## Delivery

Use only draft PR #1181. Publish this plan before code. Each numbered phase starts with a failing behavioral test on the previous implementation, then the smallest working change, green tests and refactoring. Check the affected app build and device interactions. Push to the same branch. Review the cumulative PR independently at that commit. For each finding reproduce first, fix, push and repeat review until no actionable findings remain. Only then begin the next phase. Keep the review evidence on the PR. No release handoff. Keep the next two slices detailed and adapt the later outcomes as real ownership and test evidence warrant.

## 1. Preserve the three workspaces

1. In the studio view and command owner separate Draw, Create, Build and temporary Play. Make 3D snapshots the sketch into a private draft. Place in world opens a pending placement. Only Place commits to the world. Keep Build available independently. Restore each workspace's tools, selection and pending placement. Preserve separate undo and redo across switches in a session. Never publish workshop keystrokes as world changes.
2. Store bounded versioned local drafts keyed by world, independent of world exports and shared history. Restore the active workspace, draft geometry, ink, tools and placement after reload. Check source identity and revision before applying. Surface failed saves and stale sources without overwriting good data. Keep different worlds and rooms isolated. Exercise tab switching, reload, undo, placement cancellation, quota failure and malformed state. Update real browser journeys to pass through Create.

## 2. Reveal the object

Use the existing scene, mesh generator and camera owners. Center on the bounds of the edited blocks in an isolated blue-grey workshop with a voxel platform, subdued mountains, soft lighting and shadows. Fit about 70% of the available limiting dimension including portrait and resize. Animate the drawing gaining real depth and orbiting into three-quarter view in about 800 ms. Reduced motion and interruption settle immediately. Restore independent camera poses across navigation, testing and reload.

Provide always visible Focus, zoom, orbit and pan. Support F in editing modes outside inputs and double-click or double-tap selection. Offer 3D, Front, Side and Top shortcuts plus a rotating interactive cube with six labeled orthographic faces and angled corners. Pick and paint through the active projection. Set as front and quarter-turn arrows change travel and camera orientation without rotating geometry. Verify asymmetric bounds, each projection, bottom visibility, picking, saved forward, animation interruption and WebGL cleanup.

## 3. Shape and redraw

Support orbit, add, remove, paint, variable brushes, line, rectangle, connected surface fill, face push and pull and mirror. One gesture makes one reversible edit. Keep explicit volume limits, stable part and camera references and a nonempty shape. Change depth by inserting or removing interior slices, preserving exterior edits when possible. Preview affected details, including thin or asymmetric shapes. Round-trip the source drawing. Preview differences and offer Update creation, Create a copy or Cancel before destructive changes. Preserve compatible settings, materials, abilities, animations and rules. Test a detailed car, front and back edits, conflicting parts, undo and a cancelled redraw.

## 4. Place and revise

Transition into the world keeping the translucent preview visible. Follow pointer or touch, snap to terrain, water and supporting surfaces, support height, rotation and optional grid snap. Show valid green or invalid red outline plus a text reason, Map and Focus. Place once or return to Create. Validate positions consistently in the editor, runtime, saves and room admission. Edit creation opens an isolated working copy. Apply changes preserves identity, transform and external references. If it no longer fits, require repositioning. Save as new leaves the original intact. Cancel restores the world. Test collisions, nonzero height, stale edits and undo.

## 5. Library and collections

Extend My Library with finished independent copies, drafts, thumbnails, names, descriptions, duplication and reuse across worlds. Preserve editable sources and behavior. Select by tap, multi-select or rectangle, highlight linked objects and offer inclusion. Group, anchor, move, rotate, duplicate, edit members and ungroup. Round-trip the collection as a unit. Allocate new IDs as a batch, remap internal references, keep unresolved external rules disabled with Choose object until reconnected. Check repeated imports, ID collisions, saved versions, file limits and compatibility. Reject partial placements atomically.

## 6. Test abilities

Try it runs a private disposable simulation using existing play behavior. Offer roads with ramps, flight rings, water, bounce platforms, walking space for Follow and immediate lights and sound. Combine compatible features in one environment. Support instant restart and return to the same camera, tool and selection. Test combined abilities, input cleanup, repeated restart and zero authored or room changes.

## 7. Collaborate

The host arbitrates exclusive leases per creation, bound to room, actor, epoch and source revision. Show who is editing and a bounded transient live preview. Use existing room messages for commands and volatile updates. Keep preview data out of committed CRDT versions, saves and simulation. Apply via existing validated edit authority. Cancel, disconnect, expiry, revocation, host loss and late packets cannot retain or resurrect locks. Test simultaneous requests, forged owners, edits elsewhere, stale apply, cancellation and recovery with independent profiles.

## 8. Adaptive graphics

Deliver selectable Low, Medium, High, Ultra and automatic quality with stable frame-time thresholds and hysteresis. Scale shadows, sunlight, surface detail, ambient occlusion, animated reflective water, fog, atmospheric mountains, cloud depth and environmental motion. Respect reduced motion, graphics loss and battery-limited devices. Keep simulation and picking deterministic. Test manual override, fallback, frame pacing and GPU resource disposal over repeated transitions. Distinguish device measurements from emulation.

## 9. Layout and learning

Maintain the navy, mint and yellow visual language throughout. Refine collapsible inspectors, expandable touch sheets, labeled tools, keyboard help, portrait and landscape. Drag empty space to orbit, use the selected tool on geometry, pinch to zoom, pan with two fingers, long press for actions and offer explicit Orbit. Cancel accidental strokes on gesture changes. Provide skippable replayable onboarding, contextual hints, gesture demonstrations, editable starters, guided boat, flight and door challenges, searchable illustrated help and local completion memory. Test keyboard, focus, touch, readability and reduced motion without gating tools.

## 10. Integration and verification

Exercise drawing through placement, editing, testing and collection reuse on desktop Chromium, tablet touch and phone WebKit. Run live profiles separately from CPU-heavy suites. Verify offline recovery, transfer, room convergence and cleanup. Check app types, production build, affected shared tests, structure, style, test reachability and repository tests. Review the full PR again and repeat strict regression cycles until clean. Document evidence, limitations and rollback on the same draft. Export before switching builds. Roll back dependent changes together and never overwrite unsupported saves.

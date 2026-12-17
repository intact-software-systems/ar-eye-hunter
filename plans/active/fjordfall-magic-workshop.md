# Fjordfall • The Magic Workshop

**Draw anything. Shape it. Bring it alive.**

Draw a wonky circle, two ears, four short legs and a curly tail. Tap **Make 3D**.
Turn the pig around. Its belly is round, its ears are thin and the curl still
looks like the line you drew. Pull out its snout, paint it blue, give it wings
and fly it home. A child should be able to do this on a phone without knowing
what extrusion means.

This is the drawing and modelling expansion of [Fjordfall](fjordfall.md).
The ten phases below describe the intended experience. Try the first nine
phases in the [workshop](../../apps/fjordfall/README.md#from-drawing-to-workshop).
The [phone view](../../apps/fjordfall/first-play/phone-create-actions.png)
keeps the whole creation in sight. A [shape preview](../../apps/fjordfall/first-play/phone-outline.png)
lets the player fill a body while keeping a tail open.
Give [one wing](../../apps/fjordfall/first-play/phone-wing-thickness.png)
a thinner profile, [watch the drawing rise](../../apps/fjordfall/first-play/phone-rise.png)
and compare the [hollow shell](../../apps/fjordfall/first-play/phone-hollow.png)
with a solid shape.

Try moving a [live preview](../../apps/fjordfall/README.md#from-drawing-to-workshop)
away from your drawing hand. In Shape, [sculpt both sides](../../apps/fjordfall/first-play/phone-mirror.png)
or [bend a tail](../../apps/fjordfall/first-play/phone-tail-bend.png).
Turn the same key in [Blocky](../../apps/fjordfall/first-play/phone-key-blocky.png)
and [Smooth](../../apps/fjordfall/first-play/phone-key-smooth.png) to check its
opening and stripe. Compare a [carved trout in daylight](../../apps/fjordfall/first-play/day-carved.png)
with [the same finish at night](../../apps/fjordfall/first-play/night-carved.png).

Use **Parts** to find pairs or [try a hinge](../../apps/fjordfall/first-play/phone-hinge-fit.png)
on a copy of another drawing. **Shape → Draw another view** gives the player
two optional ways to change the depth. Sketch a [car roof and tyres](../../apps/fjordfall/first-play/phone-car-after-nose.png)
from the end or [drag one edge](../../apps/fjordfall/first-play/phone-boat-width.png)
to taper a [boat](../../apps/fjordfall/first-play/phone-boat-sail.png) from above.
Use the end to narrow the roof while keeping the chassis wide. Use the top
to narrow the bow while keeping the stern wide.
Keep one sketch at a time and reopen the tool to combine the changes.

## What needs to change

- The [original phone workshop](../../apps/fjordfall/first-play/phone-bottom-create.png)
  leaves a narrow band between camera and tool controls. **Hide tools** can
  recover space, but a new player needs a good view while choosing a tool.
- [Basic extrusion](../../apps/fjordfall/src/drawing/extrusion.ts) repeats the
  painted cells of a 64 × 64 grid through six layers by default, up to 16.
  A ring stays open and a painted disc has a flat end. The existing
  [shape presets](../../apps/fjordfall/src/drawing/shape-presets.ts) remove
  blocks to shape edges or interiors. They cannot supply a missing belly.
- [Draw and Create](../../apps/fjordfall/README.md#from-drawing-to-workshop)
  already offer gap repair, layers, a live preview, camera gestures and
  detailed editing. Keep that work accessible. Make the easy path visible
  before asking for dimensions, camera settings or a name.

## Recommended direction

Start with a large, touchable model and a local, reversible interpretation of
the drawing. Keep editable blocks, adjustable depth and the original layers.
Generate the preview offline from the player’s marks. Even an unnamed
scribble works without a template or an online service.
Use the same accepted shape in Create, placement and play. See
[FJ83](../../docs/decisions/fjordfall/fj83.md#fj83).

A circle might be a ball, a hoop or a wheel. Show the likely result on the
actual drawing. Let the player correct one region without losing the rest.
Keep **Blocky** for precise builds, **Flat** for signs and wings, and distinguish
a hole through a shape from an enclosed hollow shell.

## Phase 1 · Put the creation centre stage

### Slice 1A · Turn, shape and finish on a phone

**First delivery.** Open a new solo draft through **Draw → Make 3D**.
Fit the entire model immediately. Drag to turn, pinch to zoom and use two
fingers to pan. Keep a labelled way to centre the model and an accessible
camera menu with equivalent keyboard and button controls. In Paint and
Sculpt, a stroke on the model edits it. Drag empty space to turn. A second
finger must never leave a stray mark.

Use a compact top bar for Back, the editable title, save state and undo/redo.
Show one active tool strip and one main action. **Bring to life** opens Life.
Keep **Place in world** directly reachable for objects that stay still.
Preserve context-specific actions such as applying an edit or cancelling
placement. Do not let a new primary action discard a draft.

| Category | First choices | More detail when requested |
| --- | --- | --- |
| Shape | Visual styles, thickness, sculpt | Six views, depth in blocks, orientation, dimensions |
| Paint | Colours, brush, materials | Face finishes, patterns, glow and transparency |
| Parts | Eyes, wings, wheels, my drawings | Mounts, joints and mechanisms |
| Life | Walk, fly, swim, drive, companion | Crawl, tricks, animation, abilities and rules |

Surface existing capabilities first. Add new choices as their slices land.
Reuse the [workshop panel](../../apps/fjordfall/src/controls/workshop-panel.tsx)
and [layout](../../apps/fjordfall/src/controls/workshop-panel.css). Move each
command once and remove duplicate controls. Keep advanced pins, focus order,
text labels and touch targets of at least 44 × 44 CSS pixels. In portrait,
collapse the bottom tray to the active row. In landscape, place tools on
the sides. Keep desktop shortcuts and the selected tool across rotation.

**Evidence and exit.** Capture the same trout, tiny scribble and wide winged
model before and after. At rest, with the default tools visible, measure
the largest unobstructed rectangular area available for the model as a
percentage of the visible app viewport. Exclude overlapping controls and
safe areas from the usable rectangle. Also check the projected artwork
bounds so a large empty canvas cannot pass with a tiny or clipped model.

| Viewports in CSS pixels | Target usable area |
| --- | --- |
| 320 × 568, 360 × 740, 390 × 844, 430 × 932 | 65–75% |
| 844 × 390 | 75–85% |
| 820 × 1180 | 75–85% |
| 1366 × 768 | 80–90% |

Treat the lower bounds as design targets. Report misses by size and revise
the layout before shrinking text or touch targets. Exercise the visible
controls to turn, select a style, paint, undo, rotate the device, open Life
and return. Place an inert copy separately. Neither finish path should
require scrolling through advanced settings. Compare taps, accidental marks
and overlaps with the baseline. Extend the [phone workspace checks](../../tests/playwright/fjordfall/phone-workspace.spec.ts)
and [workshop journeys](../../tests/playwright/fjordfall/workshop.spec.ts).

## Phase 2 · Give outlines a solid body

### Slice 2A · From an unfilled fish to a rounded preview

**Second delivery.** Draw a closed fish outline with a coloured eye and
stripes. Tap **Make 3D** once. Offer a solid, gently inflated preview without
requiring Fill or a depth setting. Let the player turn it, compare the
original extrusion, tap a region to keep an opening and undo the choice.
The first comparison can use two plain labelled thumbnails.

1. Read visible layers without modifying them. Find outside space from a
   padded border. Test diagonal joins, border contacts and separate islands.
   Preserve painted pixels, interior markings, their colours and layer order.
2. Suggest a body for enclosed empty regions. Use an editable contrasting
   fill from the player's palette and show it before accepting. Show nested
   openings explicitly. Give **Fill** and **Keep open** equal access when
   intent is ambiguous. Keep open strokes playable as drawn.
3. Reuse the existing outline repair for isolated one-pixel breaks. Preview
   the join and require a tap to accept. Leave wider gaps and deliberate
   open strokes alone. Never flood the background.
4. Compare a solid extrusion with a first rounded version. Use distance
   from the silhouette edge to vary thickness about the centre plane.
   Retain at least one occupied layer for every painted stroke. Keep thin
   fins connected. Respect the depth limit and any explicit layer placement.
   Keep colour details on the visible surface.
5. Commit the chosen result as one undoable edit through the existing
   draft and revision flow. Cancel returns the exact source. For a sculpted
   or painted draft, compare on a copy and preserve the original, including
   hidden edits, face paint, parts and motion. Reopening old work never
   triggers automatic reshaping.

**Evidence and exit.** Show the empty centre in the old outline conversion
and the constant thickness of the filled example. In the new fish verify
occupied interior cells, a thicker belly than fin, a visible eye and stripes,
and a clean silhouette from the front. Verify an intentional hole stays
open through the full depth. Compare preview, accepted draft, placed copy
and offline reopen. Undo and cancel must restore the exact prior artwork.
If conversion cannot preserve an edit, explain why and keep the draft intact.

Extend [extrusion tests](../../packages/tests/fjordfall/drawing/extrusion.test.ts),
[outline repair](../../packages/tests/fjordfall/drawing/outline-repair.test.ts)
and [preset coverage](../../packages/tests/fjordfall/drawing/shape-presets.test.ts)
at their existing boundaries. Keep the original ring test valid for Blocky.
Check Make 3D through the visible controls on all three browser profiles.

## Later phases and slices

Each slice below describes an enjoyable result that can be tried on its own.
Use the first two deliveries to decide which improvements are needed most.

### Phase 3 · Natural volume

- **3A · Round bodies and tapered tails.** A circle approaches a ball within
  the available depth. A dragon has a thick torso, a tapering tail and
  connected legs. Compare local width with the first distance-based result.
  At depth six, that first version leaves 21 of a 25-pixel circle's columns
  equally thick across the middle. Compare the side and top after fitting
  curved sections inside the outline. Offer **Round depth** for an unlayered
  drawing. Respect a player's chosen depth and keep narrow attachments
  connected, including those mounted on just the front or back layer.
- **3B · Choose thickness by region.** Tap a butterfly wing to make it thin,
  puff the body and turn the antennae into tubes. Show editable region
  suggestions and keep manual selection available for unusual silhouettes.
  Start with a painted butterfly where both wings share a colour. Change
  one wing, turn the model, undo and compare the opposite wing. Repeat on
  a single-colour drawing. Accept the changes together and reopen offline.

### Phase 4 · The Make 3D moment

- **4A · Watch the drawing rise.** Lift the artwork from the paper, reveal
  the volume and settle it in a three-quarter view. Allow immediate input,
  replay, a still reduced-motion reveal and silence when muted.
- **4B · Pick by looking.** Compare Soft, Puffy and Blocky on the player's
  model. Offer Flat, Tube and Hollow when they produce distinct results.
  Return to the previous choice without losing work.

### Phase 5 · A better drawing studio

- **5A · Draw confidently with a finger.** Optional stabilisation, curves,
  taper, line joining and adjustable fill tolerance help a player close a
  shape. Keep the exact pencil, eraser, symmetry and undo within reach.
- **5B · Rearrange and preview.** Lasso, resize, rotate and duplicate a
  region. Try tracing guides and a movable live preview that gets out of
  the way of the current stroke. Compare finer source artwork with the
  current grid before increasing storage or conversion cost.

### Phase 6 · Sculpt like clay

- **6A · Pull out a snout.** Pull, Push, Puff and Smooth use a visible brush
  footprint, one size control and one undo per gesture. Mirror both ears.
- **6B · Change the silhouette.** Pinch, stretch, bend, cut, punch a hole
  and join shapes. Let a player make a mug handle or curl a dragon's tail
  while keeping fine block editing available.

### Phase 7 · Surfaces that keep my colours

- **7A · Smooth or blocky.** Compare surface nets and feature-preserving
  smoothing against the same editable blocks. Reject a result that erases
  stripes, seals holes, breaks thin parts or puts paint outside its target.
- **7B · Choose a finish.** Compare clay, carved wood, polished and plush
  looks on the same creature in daylight and at night. Preserve silhouette
  and colour on Low and offline with optional assets absent.

### Phase 8 · Parts that fit

- **8A · Find and correct a part.** Suggest matching wheels, ears or wings.
  Let the player split, join, reposition or reject any proposed grouping.
- **8B · Add something of my own.** Fit another drawing or an optional
  Blender-authored part. Check that eyes, joints and wheels stay attached
  while the creature moves, changes size and returns to the workshop.

### Phase 9 · Draw another view

- **9A · Give a car a front.** Rotate a side drawing and sketch the front
  against a faint guide. Preview the combined silhouettes and flag conflicts
  without erasing the first view.
- **9B · Refine from above or behind.** Compare a top or back sketch with
  a simple thickness stroke. Keep the single-view path sufficient for play.

### Phase 10 · Draw directly in 3D

- **10A · Paint around a form.** Carry a stripe over a curved fish without
  painting through it. Make the active surface evident before each stroke.
- **10B · Draw into space.** Explore pulling a horn, handle or wing from an
  anchor with a visible depth guide. Keep this optional until a child can
  predict where the stroke will land and recover from a mistake.

## How to judge each result

Keep a small shared set of original sketches. Capture front, side, top and
three-quarter views at matching scale and lighting. Use Blender sculptures
as visual references and Three.js for the interactive preview. Compare the
silhouette, local thickness, colour placement and openings separately.

| Drawing pair or family | What to look for |
| --- | --- |
| Empty and filled circles | Comparable rounded bodies, with a hoop still selectable |
| Outline fish and butterfly | Belly, thin fins or wings, legible markings |
| Doughnut, glasses and letter A | Intended openings survive turning and saving |
| Stick figure, single pixel, one-pixel line and scribble | Nothing disappears or forces an animal interpretation |
| Car, dragon and wonky pig | Recognisable proportions, distinct parts and editable details |
| Broken outline, nested rings and detached dots | No silent repair, lost islands or background fill |

For each implementation slice, capture the baseline first. Use separate
agents for implementation, behavioural testing, product fit and engineering
review. Reproduce defects with a failing test at the owning boundary before
a separate agent fixes them. Repeat both reviews until findings are clear.
Remove superseded paths and duplicate checks. Record comparisons, tradeoffs
and the next decision in the PR.

Measure time to first usable preview, slow frames during rotation and
sculpting, memory after repeated edits, saved size and compressed first
visit through offline installation. Compare identical devices and drawings.
Keep optional art off the critical path. There is no fixed 2 MB ceiling.
Test offline, keyboard, touch, high contrast and reduced motion. Verify that
accepted creations can still travel, become companions and power inventions.

Keep physical-phone measurements and unaided player observations separate
from browser evidence. When available, offer a child a blank canvas and ask
them to make a flying pig. Watch whether they turn it, change its snout,
correct a mistaken hole and find Life without coaching. Record where they
hesitate and whether they want to draw another creature. Keep observations
anonymous and leave their artwork private.

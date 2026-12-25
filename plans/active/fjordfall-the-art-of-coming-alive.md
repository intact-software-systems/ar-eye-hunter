# The Art of Coming Alive

Fjordfall product plan · [PR 1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) · [Design decision FJ157](../../docs/decisions/fjordfall/fj157.md#fj157)

**I can draw something simple, turn it in my hands and recognise it as mine from every angle.**

A child draws an orange fox with one bent ear. Make 3D reveals a rounded head. As
the child turns it, the nose comes forward and the back curves away. The ear
still bends. They pull the muzzle out a little, choose a plush finish and give
one eye a sleepy blink. They can stop at any point, play with the fox and come
back tomorrow to change it.

A robot deserves square corners. A mug needs space inside. A scribble can become
a flying friend without anyone deciding what it depicts. Success means the maker
recognises their decisions and wants to make another.

## Where the next improvement matters

The [drawing audit](../../apps/fjordfall/audit/creations.md) and the
[Polish 3D comparisons](../../apps/fjordfall/audit/navigation/sculpt.md) show
why the second angle matters. These are scripted browser observations. Player
preference and physical phone performance remain open questions.

| Current result                                                                                                                                                                        | What to preserve                            | What the next turn should reveal                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------- |
| [Fox in profile](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/navigation/polish/01-fox-after-side.jpg) | Crooked ears, cheek colours and eye spacing | A forehead, projecting muzzle and continuous back without a duplicate face |
| [Whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/navigation/polish/06-whale-after.jpg)             | Narrow tail, flipper and detached spray     | A full belly without concentric steps                                      |
| [Heart mug](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/navigation/polish/07-mug-after.jpg)           | Raised heart and clear handle               | A round wall and open rim when the maker chooses a vessel                  |
| [Robot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/navigation/polish/12-bot-after.jpg)               | Flat panels, bright visor and heart hands   | Depth at the joints and crisp edges under a highlight                      |

[Worth Showing](fjordfall-worth-showing.md) and the [workshop](../../apps/fjordfall/README.md)
already provide reversible shaping, regional thickness, paint, six views,
finishes, faces, joints, movement and postcards. Polish estimates local width
within 16 depth layers and raises enclosed paint on both sides. Smoother lighting
helps, but the silhouette still shows the steps. Build on those editable tools.

## Recommended path

- **Start with form.** Compare geometry under identical neutral light. Bring a simple clay finish into the first preview so the maker can read the shape. Expand materials after that preview works on a phone.
- **Keep the drawing editable.** Try a continuous surface derived locally from the existing volume. The source drawing, authored edits, face addresses and gameplay stay authoritative. A generated mesh is disposable. Preserve earlier saves and the current appearance of existing models by default. Require a separate compatibility decision before saving any new representation.
- **Use the player's artwork for every choice.** Make 3D opens on one useful result. Show up to three distinct previews of that drawing. Keep Place in world and Bring to life close. No mandatory style quiz, second sketch or tutorial.
- **Keep creation local.** Use deterministic geometry and optional suggestions based on the marks. Leave learned classification and cloud generation outside this plan. Use [Rallar Blender](../../scripts/prepare-game-assets/README.md) for reference sculpts, lighting, baked details and reusable parts. Three.js builds and displays the player's creation offline. No drawing leaves the device through a suggestion.
- **Start in solo play.** Protect locked layers, hand sculpting, face paint, parts, mounts, authored depth and room review. Offer an editable copy where conversion would lose work. A failed or unsupported preview leaves the existing model usable.

## Phase 0 · Beautiful from every angle

### 0A · Establish the comparison set

Draw twelve originals through the visible paper tools. Keep the stroke recipes,
including uneven lines, and give each drawing a feature that must survive.

| Drawing            | Check                              | Drawing    | Check                           |
| ------------------ | ---------------------------------- | ---------- | ------------------------------- |
| Five-stroke cat    | Whiskers stay separate             | Whale      | Belly rounds beneath thin spray |
| Butterfly          | Wings stay thin beside a full body | Dragon     | Bent tail keeps its tip         |
| Teddy bear         | Ears meet the head cleanly         | Sports car | Wheels stay clear of the body   |
| Robot              | Visor and corners stay sharp       | Mug        | Light passes through the handle |
| Castle             | Archway stays open                 | Flower     | Stem reaches every petal        |
| Imaginary creature | Unequal eyes stay unequal          | Scribble   | A gap survives beside a loop    |

Retain the audited fox as an additional front and back check. Capture paper,
first Make 3D and accepted Polish where available. Record an unavailable option
as such. For each model, capture front, back, left, right, top, underside and
two opposing three-quarter views at fixed scale, light and pose. Use 390 × 844
as the reference. Repeat the critical controls at 320 × 568 and 480 × 320.
Record browser, quality setting, reduced motion and the actions needed to reach
a result. Keep review images outside the app bundle.

**Done when** another reviewer can replay the whale and robot, identify the same
defects from matched angles and locate each drawing's protected feature. Publish
the comparisons and disagreements before choosing a preferred render.

### 0B · Prove the whale can turn

Use the same whale for three views of the problem. Compare today's Polish,
lighting changes alone and a continuous surface with the original lighting.
First record the failing side silhouette and add tests for the thin spray,
flipper colour, tail connection and intact source after Cancel. Use the mug
handle and square robot as counterexamples.

Prototype a signed distance field around the occupied cells. Extract a finer
mesh near curves, constrain smoothing at openings and project colours from
the source faces. Compare mesh size, generation time, frame times while turning
and peak memory against today's result on the same device. Test an interrupted
preview and an offline reload. Keep the experiment reversible.

**Decision to advance** — two independent reviewers compare unlabelled angles.
Both should see fewer belly ridges and the same drawing. Reject a candidate
that closes the handle, loses the spray, softens the protected robot corners
or changes the saved source. If geometry adds no visible benefit over lighting,
keep the simpler result and investigate the remaining silhouette defect before
extending it. Set device budgets from the measurements.

## Phase 1 · Sculpted forms

| Slice                   | Player outcome and acceptance                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1A · Curves and edges   | Turn a whale and a robot under the same light. Refine curved areas, preserve deliberate planes and keep thin disconnected marks visible.                                       |
| 1B · Front and back     | Choose the painted front, then pull the fox's nose forward. The skull rounds behind it. The eyes stay on the chosen side. A striped fish can still have two painted sides.     |
| 1C · Joins and openings | Blend an ear into a head while preserving the mug handle, castle arch and gaps around moving joints. A separate piece stays separate until joined.                             |
| 1D · Back into play     | Paint, pick, undo, place, reopen and export the same model. Hits follow the visible surface and map to the intended editable face. A rolling vehicle still fits the same gate. |

Advance when the new shape survives the full turn and the round trip through
play. If visible geometry and placement disagree, keep the existing body for
that case and resolve the mismatch before offering it by default.

## Phase 2 · Beautiful by default

| Slice                  | Player outcome and acceptance                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2A · The first turn    | Make 3D frames the whole drawing in neutral clay with its original colours. A gentle optional turn reveals depth. Reduced motion gets a still three-quarter view and manual orbit. Wake up agrees with the accepted shape. |
| 2B · Choose by looking | Offer Sculpt, Plush and Blocky as live pictures of this drawing when they differ. Start angular drawings on a crisp version. Compare from the same angle, keep openings editable and accept in one undoable action.        |
| 2C · Make it mine      | Reveal the existing Shape, Paint, Parts and Actions tools on demand. Keep the model large, the exit obvious and the two routes to placement and motion visible on short phones.                                            |

A player happy with the first shape can go straight to play. Compare taps, time
to the first usable model, visible canvas area and wrong turns with phase 0.
Do not add a second confirmation to the existing happy path.

## Phase 3 · The toy studio

| Slice                  | Player outcome and acceptance                                                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3A · A place to look   | A quiet background, soft contact shadow, gentle rim and local shading reveal depth. The grid remains available for precision. Dark paint and white markings stay legible.                                                                   |
| 3B · Touch and compare | Begin with Clay, Plush and Toy plastic. Reuse the finish picker. Switching a finish keeps paint, proportions and movement identical. Show the actual model in daylight before committing.                                                   |
| 3C · Special surfaces  | Extend the existing finishes toward Porcelain, Wood, Metal, Jelly, Crystal and Fantasy. Compare grain, reflections, translucency and glow on the mug and robot. Hide redundant choices and avoid flicker or unreadable eyes at low quality. |

Use Blender reference renders to judge highlights and contact. Require a matched
workshop, world and postcard comparison before calling a finish complete.

## Phase 4 · Magic fingers

| Slice                | Player outcome and acceptance                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4A · Shape by touch  | Puff a cheek, Push a dent and Pull a nose directly on the model. Show the affected patch clear of the finger. A drag on empty space still turns the model.                                                      |
| 4B · Refine a stroke | Smooth a seam or Pinch an ear tip. Adjustable brush size and visible limits protect thin parts and openings. One stroke takes one Undo.                                                                         |
| 4C · Pose a part     | Stretch a leg, Bend a tail or Mirror a selected wing. Show the symmetry plane first and leave the other side alone by default. Cancelling a gesture, rotating the phone or switching tools leaves no half edit. |

Keep tap and keyboard alternatives for precise edits. Verify that a maker can
change one eye without changing its neighbour or accidentally orbiting.

## Phase 5 · Intelligent shapes

| Slice                           | Player outcome and acceptance                                                                                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5A · Suggestions with an exit   | Use outline, thickness, symmetry, openings and colour regions to suggest one family. On uncertain marks start with Freeform. The player can always choose another family or keep the original. |
| 5B · Living bodies              | Soft toy, Creature, Bird and Fish vary torso depth, taper and the relationship between body and limbs. Let the maker point out a wing or tail when the guess is wrong.                         |
| 5C · Made things                | Vehicle, Robot and Building preserve flat panels and clearances. Vessel asks the maker to mark a rim before opening a cavity. Check the mug from above and through its handle.                 |
| 5D · Growing and strange things | Plant follows stems and branches. Freeform keeps unusual disconnected shapes. A fish can become a vehicle without losing its markings or acquiring movement without consent.                   |

Try the same drawing with two conflicting interpretations. Both must remain
editable. Choosing a family never replaces the drawing with stock artwork.

## Phase 6 · Living details

| Slice                      | Player outcome and acceptance                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6A · This is an eye        | Tap a dot or curve to preview a raised eye, highlight, blink or smile using existing face controls. Keep spacing, colour and asymmetry. Remove it to reveal the original ink.                   |
| 6B · This is a moving part | Turn a triangle into an ear or beak, a patch into a fin, a circle into a wheel or a line into a jointed tail. Preview pivot and range. Reject detached or conflicting attachments visibly.      |
| 6C · Take it along         | Try an expression or moving part in play. Keep companion personality, tricks, home, existing controls and invention connections through a return visit. Still creations remain still by choice. |

Use a walking teapot as the combined test. Its handle can wag, its eyes can
blink and its feet can move without changing its ability to stand on a shelf.

## Phase 7 · Drawing in dimensions

| Slice                    | Player outcome and acceptance                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7A · A second silhouette | Offer Draw the side beside the current six-view tools. Align front and side against shared guides, preview their common volume and let the maker resolve mismatches without erasing either sketch. |
| 7B · A view from above   | Add an optional top outline for a car or boat. Show which parts become narrower. Removing that view restores the two-view model.                                                                   |
| 7C · Spin a profile      | Turn half a vase around a visible axis. Choose wall thickness and an open rim. Inspect the base and interior before accepting.                                                                     |
| 7D · Follow a path       | Carry a cross-section along a drawn curve to form a dragon or curled tail. Preview taper and tight bends. A self-intersection offers a correction and leaves the original safe.                    |

A single view must still be enough to finish a creation. Preserve the maker's
guides for later editing only after a save and import design has been verified.

## Phase 8 · My masterpiece

| Slice              | Player outcome and acceptance                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8A · Turntable     | Frame the finished model with a chosen background, light and angle. Pause or scrub the turn. The camera never changes its travel direction or saved pose.                                             |
| 8B · My collection | Give a saved creation a local portrait. Reopen the editable version from My library, revise it and compare it with its earlier self.                                                                  |
| 8C · Show someone  | Save a still to Postcards or deliberately choose an editable gift. Preview exactly what leaves the device. Back and Cancel export nothing. Verify the recipient can reopen the selected copy offline. |

End with a maker showing a favourite detail, returning to the drawing and
changing it again. A public feed, ranking system and account are unnecessary.

## Evidence and release conditions

The [implementation evidence](../../apps/fjordfall/audit/art/README.md) maps all 29 slices to results, decisions and remaining field checks. Treat the rows as independently testable
outcomes. Revisit their order after each pair using the drawings that failed.

1. Reproduce the problem on the current build. Add a failing behavioural test before changing it. For visual judgements retain matched images and describe the defect in plain language.
2. Ask a sub-agent to review the result against the original drawing, including an awkward case. Fix regressions and repeat the affected comparison. Document the decision, limitations and results with each reviewed push.
3. Run the affected [shape](../../packages/tests/fjordfall/world/outline-preview.test.ts) and [surface](../../packages/tests/fjordfall/scene/smooth-surface.test.ts) tests, the app build and visible-control browser journeys in Chromium and WebKit. Extend the [offline Polish journey](../../tests/playwright/fjordfall/polish-3d.spec.ts) through undo, placement, export and reopening.
4. Keep the [complete cold installation](../../tests/playwright/fjordfall/first-visit.spec.ts) below 2,000,000 gzip response bytes without repeated asset bodies. Preserve offline drawing and play. Reduce optional rendering detail first on slower phones. Verify recovery after graphics loss and missing optional assets.
5. Check a real phone in both orientations before claiming physical comfort or sustained performance. Ask first-time makers to draw something, turn it, change one detail and take it into the world without naming controls. Compare the original and revised result in varied order. Record help, wrong turns, what they recognise and whether they choose to make another. Keep observations anonymous and collect no personal artwork.

**The three questions for makers** — Does it look like what you drew? Does it
look even better than you imagined? Do you want to make another one?

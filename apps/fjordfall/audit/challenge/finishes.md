# What hides the drawing?

[Overview](README.md) · [All 24 creations](creations.md)

## Six paper comparisons

Two reviewers flagged weak dark strokes on the original grid. I repeated six
recipes and changed **Options → Light paper → Done** without drawing again.
The [switch already exists](gallery/bicycle-options.jpg). It sits below the
brush options and live preview. A person trying to fix a wheel first has
to realise that changing the paper will help.

| Subject | Dark | Light | What changed |
| --- | --- | --- | --- |
| Bicycle | [![Frame seemingly without wheels](gallery/bicycle-paper.jpg)](gallery/bicycle-paper.jpg) | [![Both wheels and saddle visible](gallery/bicycle-light.jpg)](gallery/bicycle-light.jpg) | The two wheel outlines reappear. A child might redraw both on top of the originals. |
| Rocket | [![Cream outline in the neck of the rocket](gallery/rocket-paper.jpg)](gallery/rocket-paper.jpg) | [![Cream fuselage merges into the page](gallery/rocket-light.jpg)](gallery/rocket-light.jpg) | The pale fuselage disappears into the lighter paper. A global switch to light would move the problem. |
| Lantern | [Dark](gallery/lantern-paper.jpg) | [Light](gallery/lantern-light.jpg) | Both vertical rails and the crossbars become clear. |
| Car | [Dark](gallery/car-paper.jpg) | [Light](gallery/car-light.jpg) | The apparently cut-off semicircles are filled wheels. |
| Bat | [Dark](gallery/bat-paper.jpg) | [Light](gallery/bat-light.jpg) | The dark ears and head become a single readable silhouette. |
| Crab | [Dark](gallery/crab-paper.jpg) | [Light](gallery/crab-light.jpg) | Dark pupils stand out but the pale eye stalks blend into the page. Test mixed inks. |

Using the solid [ink values](../../src/drawing/palette.ts) and
[paper values](../../src/drawing/board/board-view.ts), the relative
luminance contrast of Navy is **1.07∶1** on dark and **13.11∶1** on light.
Cream gives **14.16∶1** and **1.01∶1** respectively. These are calculated
from linearised sRGB with 0.05 added to each luminance before division.
They exclude grid lines and screen lighting.

**Try next.** Put a reversible paper swatch beside the ink. Prototype
a subtle edge on the paper side of low-contrast strokes. Leave ink,
holes and exported pixels unchanged. Avoid switching papers mid-stroke.
Test the crab before settling on either design.

## Eight matched finish comparisons

I replayed the recipes, accepted Round and captured its built-in surface.
Then I applied the finish shown below, hid the Paint tray, reopened it
and applied Plain. The last three shots use the same rounded model in
one run. Default comes from the original run at the same viewport and
camera preset. The view fits the object, so compare marks and contours
rather than measuring physical size from these images.

| Drawing | Default | Round | Chosen finish | Plain |
| --- | --- | --- | --- | --- |
| flower · Magical | [![flower · default](gallery/flower-default.jpg)](gallery/flower-default.jpg) | [![flower · round](gallery/flower-round.jpg)](gallery/flower-round.jpg) | [![flower · closed](gallery/flower-closed.jpg)](gallery/flower-closed.jpg) | [![flower · plain](gallery/flower-plain.jpg)](gallery/flower-plain.jpg) |
| mushroom · Magical | [![mushroom · default](gallery/mushroom-default.jpg)](gallery/mushroom-default.jpg) | [![mushroom · round](gallery/mushroom-round.jpg)](gallery/mushroom-round.jpg) | [![mushroom · closed](gallery/mushroom-closed.jpg)](gallery/mushroom-closed.jpg) | [![mushroom · plain](gallery/mushroom-plain.jpg)](gallery/mushroom-plain.jpg) |
| imaginary · Magical | [![imaginary · default](gallery/imaginary-default.jpg)](gallery/imaginary-default.jpg) | [![imaginary · round](gallery/imaginary-round.jpg)](gallery/imaginary-round.jpg) | [![imaginary · closed](gallery/imaginary-closed.jpg)](gallery/imaginary-closed.jpg) | [![imaginary · plain](gallery/imaginary-plain.jpg)](gallery/imaginary-plain.jpg) |
| jellyfish · Magical | [![jellyfish · default](gallery/jellyfish-default.jpg)](gallery/jellyfish-default.jpg) | [![jellyfish · round](gallery/jellyfish-round.jpg)](gallery/jellyfish-round.jpg) | [![jellyfish · closed](gallery/jellyfish-closed.jpg)](gallery/jellyfish-closed.jpg) | [![jellyfish · plain](gallery/jellyfish-plain.jpg)](gallery/jellyfish-plain.jpg) |
| lantern · Magical | [![lantern · default](gallery/lantern-default.jpg)](gallery/lantern-default.jpg) | [![lantern · round](gallery/lantern-round.jpg)](gallery/lantern-round.jpg) | [![lantern · closed](gallery/lantern-closed.jpg)](gallery/lantern-closed.jpg) | [![lantern · plain](gallery/lantern-plain.jpg)](gallery/lantern-plain.jpg) |
| elephant · Fur | [![elephant · default](gallery/elephant-default.jpg)](gallery/elephant-default.jpg) | [![elephant · round](gallery/elephant-round.jpg)](gallery/elephant-round.jpg) | [![elephant · closed](gallery/elephant-closed.jpg)](gallery/elephant-closed.jpg) | [![elephant · plain](gallery/elephant-plain.jpg)](gallery/elephant-plain.jpg) |
| bicycle · Mechanical | [![bicycle · default](gallery/bicycle-default.jpg)](gallery/bicycle-default.jpg) | [![bicycle · round](gallery/bicycle-round.jpg)](gallery/bicycle-round.jpg) | [![bicycle · closed](gallery/bicycle-closed.jpg)](gallery/bicycle-closed.jpg) | [![bicycle · plain](gallery/bicycle-plain.jpg)](gallery/bicycle-plain.jpg) |
| chair · Wooden | [![chair · default](gallery/chair-default.jpg)](gallery/chair-default.jpg) | [![chair · round](gallery/chair-round.jpg)](gallery/chair-round.jpg) | [![chair · closed](gallery/chair-closed.jpg)](gallery/chair-closed.jpg) | [![chair · plain](gallery/chair-plain.jpg)](gallery/chair-plain.jpg) |

The flower centre, mushroom spots, moon pupil, jellyfish smile and
lantern flame are all easier to distinguish in Plain. The orange speck
above the moon survives. This is a readability problem. The pictures
do not establish lost paint data. Fur on the elephant still separates
the ear and trunk. Wooden makes the chair look tactile, but the seat
still needs depth. The bicycle keeps its open wheels through every pass.

**Try next.** Keep the sparkle option, offer a low-density version and
let the maker preview it on one colour before applying it everywhere.
Put a hold-to-compare action in the preview. Compare against the rounded
model with Plain, so a texture choice cannot be mistaken for a shape edit.

## Why a selected button can still feel broken

[Soft is selected while Keep finish is disabled](gallery/dragon-soft.jpg).
This happened on both dragon and chair in the pilot. The existing
[shape picker](../../src/controls/outline-tools.tsx) maps Round to Plush,
and [Soft](../../src/materials/finishes/finish-drawing.tsx) also uses Plush.
[Applying the current style](../../src/materials/finishes/finish-area.ts) leaves
it unchanged. Mark the current finish on entry, explain “Already soft”
and keep an obvious Done action. Preserve the ability to back out
without adding an undo step.

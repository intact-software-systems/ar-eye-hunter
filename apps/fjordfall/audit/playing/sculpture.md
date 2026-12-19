# The Sculpture Challenge

**Give the player room to see the toy first.** In all twelve default placements, entering Play put the camera so close that I could not see the whole drawing. Walking backwards restored context. From the side, even at a useful distance, parts stacked along one line. Changing the finish made marks easier to distinguish but did little for that silhouette.

## Reading the comparisons

Each sheet contains eighteen screenshots from the game. Open a sheet to enlarge it. Read left to right.

1. Paper, untouched Make 3D, one edit, placed, reopened after reload, Play after backing up for 1.9 seconds.
2. Front, Right, Back, Top, the end view in Play, Right with Plain. The four named presets and the Plain repeat use the same scale, about 3.5 pixels per occupied grid cell. Right looks along the length of a side-drawn car. Front mirrors the paper in this set. Back shows its original orientation.
3. Drag from Front through roughly 30°, 60° and 90°, finish preview, hold Space for Plain, first Play view at the default spawn. The drag changes the camera to perspective. Angles below give the first weak **sample**, not a measured threshold.

The first column names a mark chosen before making the toy. Costs give automated drawing seconds, then actions after the last stroke. **4 + 2** means Make 3D → Try shapes → choose a profile → Use shape, then Place in world → Place. Camera, inspection, export and undo actions are separate. The profile in each row is the single refinement tried. Keep the original wherever that attempt lost clarity.

| Mark to protect | Comparison | Profile · occupied depth · cost | First weak sample and verdict |
| --- | --- | --- | --- |
| Car stripe | [![Car](sculpture/sports.jpg)](sculpture/sports.jpg) | Round · 16 · 1.07 s, 4 + 2 | At 60° the stripe shortens and the cabin still reads. At 90° the tyres become one dark foot even with Plain. Keep the stripe, separate the wheel tracks. |
| Teapot handle opening | [![Teapot](sculpture/teapot.jpg)](sculpture/teapot.jpg) | Round · 16 · 1.13 s, 4 + 2 | The handle stays open broadside. At 60° the opening narrows to a sliver. The knob floats above the body as drawn. Keep the gap. |
| Elephant trunk | [![Elephant](sculpture/elephant.jpg)](sculpture/elephant.jpg) | Round · 16 · 0.80 s, 4 + 2 | The ear gains relief. The curl overlaps a leg near 60°, then legs stack. Try bending the trunk away from the chest. |
| Dragon wing tip | [![Dragon](sculpture/dragon.jpg)](sculpture/dragon.jpg) | Round · 16 · 0.60 s, 4 + 2 | At 60° the tip blends with the head. At 90° only a narrow green outline remains. Let wings spread independently. |
| Air under chair | [![Chair](sculpture/chair.jpg)](sculpture/chair.jpg) | Deep band · 16 · 0.42 s, 4 + 2 | Seat width improves from above. At 60° the gap shrinks and at 90° both supports read as one. Separate support pairs. |
| Octopus arm gaps | [![Octopus](sculpture/octopus.jpg)](sculpture/octopus.jpg) | Fan out · 16 · 0.82 s, 4 + 2 | At 60° arms overlap, yet three tips remain distinct at Right. Keep the spread option. |
| Bird beak | [![Bird](sculpture/bird.jpg)](sculpture/bird.jpg) | Round · 16 · 0.78 s, 4 + 2 | At 60° the beak hides behind the body on this turn. The wing loop survives broadside. Check both directions before thickening it. |
| Bicycle wheel holes | [![Bicycle](sculpture/bicycle.jpg)](sculpture/bicycle.jpg) | Round · 5 · 0.61 s, 4 + 2 | Rims lose contrast immediately. At 60° both holes still read. At 90° a narrow line is credible here. Prefer original or Plain. |
| Sailboat mast | [![Sailboat](sculpture/sailboat.jpg)](sculpture/sailboat.jpg) | Round · 13 · 1.27 s, 4 + 2 | At 60° the mast hides behind a sail. At 90° the hull is a small bun. Broaden only the hull. |
| Crab claw gaps | [![Crab](sculpture/crab.jpg)](sculpture/crab.jpg) | Round · 11 · 1.34 s, 4 + 2 | At 60° the nearer claw masks a tip. Thin inner gaps still read from Front. Keep narrow claws. |
| Jellyfish tentacles | [![Jellyfish](sculpture/jellyfish.jpg)](sculpture/jellyfish.jpg) | Round · 16 · 1.21 s, 4 + 2 | The dome rounds nicely. At 60° strands start merging and Right shows one stalk. Try Fan out before inflating strands. |
| Uneven imaginary horns | [![Imaginary](sculpture/imaginary.jpg)](sculpture/imaginary.jpg) | Round · 16 · 0.58 s, 4 + 2 | At 60° the nearer horn covers part of the eye. Top keeps the eccentric outline. Leave symmetry optional. |

## What to change

Two agents reviewed the images independently. Both saw the car wheels merge and chair supports overlap. My priority from the geometry was separating supports. The second review put the extreme Play close-up first and valued the thin bicycle, crab and sailboat details. I agree on framing as the most frequent problem. I still prefer the original bicycle rims for contrast. Avoid increasing every thickness to fix a car.

## Repeating the trial

Use the [first recipes](../wonder/sketches.ts), [second recipes](../challenge/subjects.ts) and [two new drawings](drawings.ts) with [the drawing helper](../draw-recipe.ts). Each run used a fresh project on the production build in Chromium, touch emulation, 390 × 844, reduced motion and unchanged daylight. Use Camera → Choose angle for the presets. The game fits each angle independently. For the contact sheets, uniform scaling reverses this automatic fit using the exported occupied dimensions, 390 × 632 workshop and 70% frame coverage. Other shots are crops for inspection. Play uses the actual perspective camera.

After holding for Plain, keep Plain, compare Right, undo the finish, undo the shape and redo the shape. All twelve exports had a Smooth surface. Reload returned to the selected creation. For the separate end-on Play repeat, rotate once during placement. The first attempt overlapped the spawn pad. Set Z to 1 to leave it clear, then enter Play. This changes distance, so compare silhouette rather than apparent size.

[Small portrait and keyboard landscape](sculpture/phones.jpg) repeat car, teapot and chair from left to right. Each group shows untouched, edited and Right. At 320 × 568 these run across and at 844 × 390 they run down. Landscape used Enter for actions after drawing. All six exported sketches matched their larger portrait counterparts exactly. Drawing time measures automation only. No physical phone or unaided player was observed.

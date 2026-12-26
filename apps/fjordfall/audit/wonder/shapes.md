# One drawing, many possibilities

From **Make 3D** choose **Try shapes**. If the workshop offers to
fill openings, decide what to leave open first. Turn the model, then
compare **Tapered**, **Round** and **My original** from that angle.
Choose **Use shape** for one edit. Cancel returns to the prior state.
Use Polish 3D when you want raised paint. Both paths respect its existing
protections on hand edits.

## Twelve phone comparisons

Each row is one [drawing recipe](../../../../tests/playwright/fjordfall/drawings/sketches.ts), replayed with the normal
pencil, brush, shapes and fill at 390 × 844 in WebKit. Each group shows
front, angled and side views with reduced motion. The original, default
Polish and a manually selected Plush treatment give three baselines.
The last is one reproducible manual choice. Only makers can judge which
result they prefer. The second sheet shows Tapered and Round.

[Three baselines](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/raw.jpg) · [Two new interpretations](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/taper.jpg)

| Drawing            | Drawing actions | Look for                                                 |
| ------------------ | --------------: | -------------------------------------------------------- |
| Dragon             |              10 | A high crooked wing narrows above the body               |
| Elephant           |              27 | The trunk and two legs stay separate                     |
| Octopus            |              17 | Thin tips below a soft head                              |
| Bird               |              22 | The slender diagonal feather and beak retain their marks |
| Fish               |              12 | A tapered tail and flat eye paint                        |
| Flower             |              29 | A stem thinner than the flower head                      |
| Submarine          |              14 | A detached bubble and a narrow periscope                 |
| Car                |              18 | The wheel paint stays part of the body                   |
| Castle             |               8 | Original keeps the straight masonry                      |
| Chair              |              13 | Original keeps square corners and an open leg gap        |
| Mushroom           |              14 | Spots stay on the surface                                |
| Imaginary creature |              14 | One asymmetric eye and an isolated mark                  |

Actions count tool and ink changes, strokes and fills. The 12 baseline
runs took 1.3 minutes, the 12 comparison runs 1.2 minutes including
camera changes and capture. These are automation times.

A new selection test first found no alternative body. It now compares
wing thickness, equal depth at the painted spot and cancellation.
All 21 outline tests passed. The phone journey first lacked Try shapes,
then compared the same trout offline and undid the edit. Review led to
checking the entire restored drawing and omitting duplicate profiles
before selection. The volume uses local cross sections, so a side view
can still hide one leg behind another. No anatomy is inferred.

## Beautiful shapes by touch · 1B

In **Shape → Shape by touch**, drag a cheek up to pull it out, down
to press it in. Adjust with Pull and Push, then Keep edit. Drag empty
space sideways to turn. With keyboard focus on the model, left and
right turn, up and down edit the centre or a tapped spot. The square
exercise previously needed Shape, Edit six views, Expand Right, Pull,
a tap and Done. A front patch now needs Shape, Shape by touch, a drag
and Keep edit. A side patch still needs a turn.

The first browser run lacked the button. The next exported the changed
volume but compared the paper after placement had cleared it. Check the
paper before placement and the block count afterwards. Keyboard input
initially did nothing. Both paths passed on WebKit and touch Chromium
using mouse and keyboard. Review led to a full-size live preview as well
as the small profile. Pull inherits the surface colour. Preview uses the
workshop's layer locks and mount checks. Each new patch starts from the
original model until the player keeps the edit.

## Shape the parts · 1C–D

Choose Inflate, Pinch or Smooth in the touch editor. Pull adds a bump
or tip, Push cuts in and Smooth works in either direction. Mirror pair
repeats the stroke across the current width. Keep hard edges leaves the
outline and colour boundaries alone. Turn both off for a crooked wing.
For Stretch, Bend and Join choose a tip and move vertically in the plane
of the paper. Use Reshape for a longer freehand path. Existing locks and
part checks still apply.

Both new journeys first lacked a gesture selector. Bending the middle
of a flat square had no visible effect. Touching the upper edge instead
moved its exported bound. The other journey checks both cheeks on the
outermost layer. All four journeys passed on WebKit and Chromium after
rerunning the cheek check alone when concurrent runners removed a trace.
Review found that cancelling an orbit could leave a stale marker. Cancel
now restores the angle as well as the earlier patch.

## 1E–F · Finish and dress

Open Paint → Try finishes. Turn the preview and compare Soft, Wild,
Wooden, Magical and Mechanical. Fur and scales are extra surface options.
Keep applies the treatment to eligible colours. Cancel leaves the model
untouched. These use the existing material effects and painted detail.

In Shape by touch, choose Scarf, pick a colour and touch a row. The band
follows connected blocks around the body. A row crossing a locked layer
or part boundary refuses the edit. Existing face paint wins. For eyes
and mouths, use the existing Bring to life controls and pick a spot.
A chair can wear a scarf without acquiring a face.

WebKit first failed to find both new controls. Three journeys then
passed including the existing manual face placement check. This checks
interaction and saved output. Visual preference still needs players.

Review caught a stripe stopping at a narrowing neck. A regression test
first found a bare second row. Following the nearest connected block
below each ring now colours the neck and preserves a painted mouth and
detached ear. A fully protected model explains how to unlock a colour.

The first 320 px check showed only 66–74% of Keep edit. The grid
inherited the minimum width of its controls. A flexible column and
stacked checkbox labels now keep the button visible. Both browsers
passed a cancelled drag before and after rotating the viewport.
[Portrait](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/320.png) · [Landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/568.png)

On review the ring could hide beneath the finger. A second indicator
now sits 54 px to one side. Tests check its position and cancel via
a second pointer as well as a system interruption. A failing keyboard
check showed −1 on a scarf that was still one row wide. The indicator
now gives its actual requested width, with a minimum of one. Both phone
engines passed the interrupted gesture, minimum scarf and finish checks.

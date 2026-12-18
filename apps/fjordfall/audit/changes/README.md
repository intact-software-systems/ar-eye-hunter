# Testing the audit recommendations

The [original report](../README.md) preserves the starting point. These examples explain the design decisions and how to try the changed interactions.

## Keep the drawing visible while steering

| Original steering view | Same drawing with the new camera |
| --- | --- |
| ![Blueberry almost edge-on](../creations/06-whale-play.jpg) | ![Eye, flipper and spout visible while Dive and Rise remain available](06-whale-play.jpg) |

Repeat the 24 drawing actions for Blueberry, choose **Make 3D → Bring to life → Swim now**, swim forward, then [turn the phone sideways](06-whale-wide.jpg). Check for the eye and lighter belly while Dive and Rise are still available.

The old chase camera looked straight down the swimmer’s length. We reused the library trial’s three-quarter angle for free steering. The camera keeps over half the horizontal profile visible and still points mostly forward. The heading test exercises all four placement rotations. Guided landmark routes keep their own framing. This changes presentation only.

## Recovery, sharing and stories

- In the [storage failure exercise](../arrival.md#9-recover-a-world-when-saving-fails), open Local worlds at 568 × 320. Export and Retry now precede the list. The browser check downloads the unsaved changes and restores them after reload.
- Host a room. The selected preset now says that a spectator can keep a copy. The role menu describes driving and carrying before a change. The two-browser test exercises the transition from spectator to builder. Guest permissions and stored preset values stay the same.
- Add a postcard to a story. The caption uses the available width. Starting a deletion clears the previous saved message and asks a direct question.

## Can I move my own ink?

These are fresh runs of the [original recipes](../creations.md) on a 390 × 844 Chromium viewport. Each started on blank paper. The scripts drew through the editor and tapped the joints in the picture. They used Grasslands, then held forward briefly. These stills record the workshop and camera experiments as they happened. Later changes to the direction arrow and camera aim are covered by the checks below.

| Mark two hinges | Fly the Orchard moth | Preview Cherry’s wheels |
| --- | --- | --- |
| ![Two gold points on either side of the body](03-moth-mark.jpg) | ![Original wings visible in flight](03-moth-ride.jpg) | ![Car and painted tyres during the workshop loop](09-racer-preview.jpg) |
| **Walk Mossback** | **Crawl with Clawdia** | **Drive Cherry** |
| ![Green dinosaur showing its markings](04-saur-ride.jpg) | ![Crab in motion without another row of shoes](05-crab-ride.jpg) | ![Red racer viewed from behind and to one side](09-racer-ride.jpg) |

Choose **Make 3D → Bring to life** and open Drive, Fly, Walk or Crawl. Choose the painted parts, mark two joints, set the nose and preview. Move joints lets you retry with the previous marks. Use kit instead keeps the flying sailboat possible. The quick launch buttons still use the quick setup.

| Trial | What changed after playing it |
| --- | --- |
| Orchard moth, 16 actions | Front facing. Hinge the wings just outside the spine. A wing takes connected paint outward from its hinge. |
| Mossback, 16 | Nose right. Mark the legs just below the belly. A straight chase view reduced the dinosaur to a stripe. The new camera swings toward the painted side. |
| Clawdia, 31 | Front facing. The first selection ran through the belly to the opposite leg. Crawl now takes paint below and outward from each joint. A side-facing nose also lets a crab travel sideways. |
| Cherry racer, 34 | Nose right. The hub spun alone in the first experiment. Marking a hub now includes a continuous surrounding tyre of one colour. |

The parts become editable Spin, Flap or Swing loops. They can move at rest. The wheels simulate motion visually and do not determine traction. A joint selects connected paint, so joined legs, multicolour rims and overlapping parts can still require adjustment. The preview is the place to check that boundary. The [browser trial](../../../../tests/playwright/fjordfall/painted-travel.spec.ts) checks the exported pivots, gait, absence of duplicate wheels and return to editing.

## From paper to a volume

| Compare angles | Inspect one opening | Check the eye |
| --- | --- | --- |
| ![Front and side together at 320 pixels](round-comparison.png) | ![Selecting a hole on the drawing](ring-opening.png) | ![Single eye following the painted pupil](painted-eye.png) |

- Solo paper now takes keyboard focus. Use arrows to move, Space or Enter to paint and Ctrl or Cmd with Z to undo. Change colour while zoomed and check that the next mark stays in view. Light paper keeps dark edges readable without changing the saved colours.
- Try the wand on the trout. Drag a gold joint or use the arrow keys. A gap in a hollow shape exposed a keyboard trap. The next step now seeks painted ink. The original layer remains available.
- Compare Blocky with Round depth. Tap the ring centre in Openings, undo that change, then cancel the preview. The browser trial checks the original grid and depth. Painted side and the front control in Record give a route out of an edge-on view.
- A single highlighted pupil can supply the suggested eye position. The original trout suggestion landed at pixel 1950 on its flank. The regression checks pixel 2126. Pick spot remains available for drawings without a clear pupil.
- On a short screen, try Motor, Hinge and Advanced rules. The opened controls scroll into view. Try rule and Save rule have their own row. The regression checks the underlying tabs with pointer hit tests.

## Finding my way back

Home gives Continue a place and a portrait. The world entry mentions adventures. Explorer colours have swatches, settings have section links, the tour lets the player try a gesture, and an empty library offers Draw. Version cards carry a landscape and version information. Show groups equivalent drawings across sources. Choose Show separate copies to select both. Both selections survive the return from the duet preview.

| Introduce two friends | Arrive at a portal | Keep the repaired crossing |
| --- | --- | --- |
| ![Two friends with space between them](first-meeting.png) | ![Route around the linked drawing](portal-travel.png) | ![Gold arch across the repaired bridge](village.png) |

Name the drawing when making friends at the shore, or leave the field blank. Teach a sequence and change the furniture by choosing a spot on the house. Forget is under Manage. An outdoor meeting places the friends apart. Removing a home during a greeting originally moved the released guest by 1.928 metres. The seated visit now retains its original context until release.

## Build and play

- Open [working parts](working-parts.png) in the delivery example. Parcel and Conveyor are visible before scrolling. The belt describes what happens on arrival. Open its rule and go back to Rules. In the factory the arrows follow the belt direction. The pulley line has a contrasting edge.
- Check Drive before hovering, in both action layouts. The earlier dark background came from a rule for resting HUD buttons reaching into the dialog. The scoped rule restores the primary colour. Sandbox brings the selected activity into view, and the race display takes less space in landscape.
- While following a fish, open Photo mode. The Play menu uses the same name and groups camera choices. Available shots come before locked ones.
- In Rescue, compare the rider with the next target. A small shoulder offset separates them. For a side-facing vehicle the 390 × 844 projection test checks a point eight metres ahead as well as checking the painted profile. The first version shifted the map arrow and turned an Ahead clue into Right. Map, rider and guide now use the steering heading independently of the lens.
- Drive close to the Sleeping Giant and tap Sing or press H. Tests try the button at a distance, approach, wake the giant and replay offline. On The Broken Bridge, follow Grip → Fly → Deliver. Keep crossing retains a non-solid gold arch in the new village. The adventure can still be replayed.

The gallery belongs to the report and stays outside the installed game. Browser checks and geometric projections establish the tested outcomes. The [unaided phone exercise](../README.md#scope-and-limits) remains open.

## From the first mark to a moving friend

| A sketch with Pip | Magnified pattern on paper | Precise ground controls |
| --- | --- | --- |
| ![Draw something new with Pip and try the eyes](pip-sketch.png) | ![Two marks with the entire status line visible](magnified-pattern.png) | ![The coordinates disclosure opens below the ground brush](ground-precision.png) |

- Start a drawing without choosing a template. The first mark clears the invitation. Starters show their silhouettes and the side diagram shows the active layer. On a short landscape screen, hide the tool strip, draw in the corner and reopen it. The same brush stays selected.
- Make two small marks. Pixel patterns fits the painted area. On a 320 × 568 screen the first version let the cursor travel five cells past the leftmost mark. The keyboard now uses the same bounds as the preview. The selection footer explains why Apply is unavailable.
- Compare Draw in space with Draw another view on that same screen. Both reserve more room for the drawing. In six views, point at a face to preview Texture or Finish and move away to cancel. On a touchscreen check the stroke while pressing. After using Focus, try Painted side to recover the picture.
- Try Shape a region on an adjustable drawing. Spray and Light rays use thin water and light surfaces. They do not emit particles or project light. Paper only removes selected volume while keeping the source drawing available to Reset. The editor guards against removing the entire shape.
- Wake up the drawing and try changing how it moves. Fly a copy leaves the original intact. A starter trout suggests Swim and Archipelago without choosing for the player. Place two homes with the same name and compare their emblems and locations.
- With no saved drawings, Combine offers eight illustrated kits before attaching the first piece. If the pair finder finds nothing, try Brush and inspect the highlighted column. Compare Firm springs with the tint controls and look for Test cart next to Keep Drive.

## Build, move and share

1. Preview the weather and landscape before choosing a seed. In Draw map, compare the brush outline with the painted cells. Both use the same stroke calculation. Choose Preview in 3D. In Build, open Coordinates for numerical placement before Apply brush.
2. Repeat a group and check the camera framing. Select a visible copy to adjust it. When sculpting, the amber plane marks the mirror. In the delivery example, follow the short steps to make the belt trigger itself.
3. Edit a swim loop. Enlarge the overhead route and compare the numbered selection with the point underwater. Change speed and reopen the fish. Compare launching a copy with meeting a companion that follows in that world.
4. Take a Square postcard and repeat with Wider view at the same zoom. The framing changes and the exported PNG dimensions stay the same. Try returning to a selected duet after showing individual copies.

## Integration checks

The camera and multiplayer suites exposed two different effects of the new viewing angles. A full wave could leave the frame on a narrow screen. Local heading could also leak into guest messages. Projection checks now exercise the gesture and the route ahead. Direct and snapshot tests check that local steering stays local. The shared browser bundle measured 360.4 KiB Brotli against a 361 KiB limit after integrating main. That measurement covers one bundle only. The whole first visit includes the assets needed for offline play.

The desktop and phone browser projects both measured **2,230,546 gzip response bytes** for a cold visit with offline installation. This exceeds the earlier 2 MB goal by 230,546 bytes. The offline replay and worker fallback checks passed. The screenshots in this report stay outside the installed app.

When two swim points shared a location at different depths, the second intercepted taps on the selected first point. The selected marker now renders last. The route keeps its original order. Try selecting the shallower point, moving it, turning the fish and undoing the move.

The [PR discussion](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) records individual failures, fixes and checks. Try the original twelve drawings again on a physical phone with a new player before drawing conclusions about discovery, comfort or performance.

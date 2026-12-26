# Building in the world

## Placement baseline · 7ed1f40e75

Isolated production bundle. WebKit touch profiles at 320 × 568 and
390 × 844 and desktop Chromium at 1366 × 768. Scripted runs with reduced
motion, fresh profiles and visible controls. These first probes use the
same trout for different roles, a filled rectangle for the chest and a
boot with attached parts. That keeps geometry fixed while changing
intent. The machine ran at 390 and desktop. Input counts start in Draw
and exclude page setup. Times include screenshots and script waits.

| Intent               | What happened                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 04 Bird above a tree | Try the trout → Make 3D → Place in world → Air gave 4 m above the bridge. No chosen tree or flight demonstrated.                                                                                |
| 06 Car along a road  | From Air, Road lowered the body. Rotate left the long axis across the spawn pad and disabled Place. Land recovered, changing the destination.                                                   |
| 07 Sunken treasure   | In Archipelago, draw a square, Make 3D → Place in world → Water. The reported good spot was at the surface (0, 18.5). Height had a minimum of zero. No way to lower this object into the water. |
| 08 Tight site        | After Land → Place, Duplicate was hidden on all three layouts. Shape → Duplicate produced a second preview 2 m away. This proved recovery only, without a third house.                          |
| 15 Invention         | Combined a trout and boot, tried a hinge, placed on Road, selected the attached part and chose Spin. Parts remained editable. Dynamic clearance still needs testing.                            |

The combined bird, car and copy recovery took 3.2 / 2.8 / 21.0 s at
320 / 390 / desktop. The machine took 4.9 / 46.1 s at 390 / desktop.
The phone canvas measured just 320 × 196 or 390 × 334 before subtracting
the View and Focus controls. At 320 the water command says it worked,
yet the whole chest is above the surface.

[Air over the bridge](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before390bird.jpg)
[Road after turning](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before320car.jpg)
[Water finding the surface](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before320water.jpg)
[Second item preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before390house.jpg)
[Positioning an invention](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/before390machine.jpg)

## Placement replay · using the intended sites

The second run uses the same browser profiles and reduced motion.
I imported a small shore with six original voxel drawings through Worlds.
Three were landmarks. The other three could be picked up and moved with
Reposition. Counts include camera checks and confirmation, exclude import,
and count each coordinate as one field edit. These are scripted checks of
what is possible. They do not measure how long a first-time player needs
to discover the actions.

| Intent       | Observation                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 04 Bird      | Finch → Reposition → Air → X −5, Z 1 → Focus → zoom out three times → Hide tools → Place. Nine taps and two fields. A separate phone check switched to Right, zoomed out three times and returned to 3D. Export recorded height 4 m over Spruce. No sustained flight tested.                       |
| 06 Car       | Buggy → Reposition → Road → X 0, Z 8 → Place. Four taps and two fields. After Enter world → Drive Buggy, forward faced the bridge. The 320 screenshot shows 29 km/h. Separately, Try nearby road recovered a blocked turn and Next road spot offered a different valid position without saving it. |
| 07 Treasure  | Lower to bottom reached only 1 m in the shallows. The 2 m drawing still showed above the water. Added Hide underwater, which moved the base to −2.1 m at (0, 26.5). After placing, raising and cancelling, the exported object still had its original depth after reload, with no swim setting.    |
| 08 House     | Cottage → Reposition → X 5.5, Z 1 → Focus → zoom out twice → Hide tools → Place. Seven taps and two fields. Export confirmed both neighbours and the tree were unchanged. The front faces open ground. No walk-through of the door tested.                                                         |
| 15 Invention | At 390 and desktop, tested pivot rehearsal, attachment, placement on Road, then reopening the attached part and choosing Spin. That verifies access after placement. A complete sweep past a neighbouring obstacle still needs a separate check.                                                   |

[Finch above Spruce](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320bird.jpg)
[Side view of clearance](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320side.jpg)
[Returning to the same creation after placement](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320arrival.jpg)
[The gap between neighbours](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320house.jpg)
[First drive towards the bridge](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320drive.jpg)
[Water controls in the shallow channel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/after320water.jpg)
[A deeper spot for the whole drawing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/after320hidden.jpg)

### Decisions from the replays

- Dragging empty space pans. Dragging the preview near an edge moves the
  view with it. A tap still aims at a point. The Angle control provides
  side, overhead and 3D inspection. These are camera presets.
- Hide tools keeps Place and Cancel on screen. The canvas expands to
  320 × 472, 390 × 748 or 1254 × 699. Subtracting the 290 × 56 camera
  strip leaves roughly 74% of the smallest portrait screen and 84% at
  390. With tools open the canvas remains much smaller. A regression
  test caught a partially clipped depth button at 320. Compact padding
  now keeps the full target visible. Recovery actions stay inside the
  open tools to prevent a tap on the map firing a newly appeared button.
- The short arrival message offers Move again and Undo placement for
  seven seconds, retiring on world or selection changes. Reposition
  remains available afterwards. This confirms placement. It does not provide
  evidence of a successful save or a simulated first flight.
- Negative height now stores the base below a level water surface for
  single stationary scenery. Every occupied column must have enough
  water. Collision checks still apply. Existing nonnegative heights keep
  their meaning. Older builds may reject worlds with underwater objects.
  Raise the object before adding movement or grouping it.

The phone checks exercise WebKit emulation and keyboard-assisted driving.
Physical touch, unaided discovery, and sustained frame rate are unmeasured.

### Returning to 3D and checking moving parts

The first side-view check reset the player's angle when switching back to
3D. The placement camera now remembers perspective, pan and zoom for that
creation in this tab. The test changes the drawing's position during a
workshop detour, reopens the saved side view and returns to the earlier
perspective relative to the drawing. At 320 and 390, the path above
Spruce returned to the original framing after a side inspection.

[Back in the original perspective](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/site320restore.jpg)

For the invention, the extended run reopened the boot after adding Spin.
The outline now includes the space needed for both Spin and the
switch-operated hinge. A warning named Creation 1. Rotate → Land cleared
the warning. Place and reload preserved both parts, including the hinge
pivot and Spin clip, in the exported world. The browser check passed on
WebKit and desktop Chromium.

[A warning before the spinning part crosses another drawing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/sweep390.jpg)

This is an advisory check. The envelope includes rotation between
keyframes, even for a 360° turn, and compares moving neighbours too.
A wide box can include empty corners and both machines need not run
simultaneously. The check excludes terrain interference, transported
cargo, and movement of the whole vehicle around the world. It neither
blocks deliberate contacts nor certifies a collision-free simulation.

# The Art of Coming Alive

Start with **Draw mine → Make 3D**. Try **Polish 3D** on a fox with an
off-centre eye. Turn it around, toggle **Front only** and look behind that
eye. On a second drawing, choose **Shape → Shape family → Vessel** and tap
the top of a mug. The maker chooses where the opening goes.

| Plan slices    | What to look for                                                             | Evidence                                                 |
| -------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------- |
| 0A             | Thirteen originals, including a scribble, steam and disconnected spray       | [234 baseline captures and replay](angles.md)            |
| 0B, 1A, 1C, 1D | The smoother belly, thin tip, open handle, crisp panels and editable surface | [Blind comparison, costs and limits](geometry.md)        |
| 1B, 2B         | Keep eyes on one side or stripes on both. Compare Sculpt, Plush and Blocky   | [Front, back and original](toys.md)                      |
| 2A, 3A–C       | Framing, lighting, grid, paint and comparison through placement              | [Toy studio and finish sheets](studio.md)                |
| 2C             | Reach the four categories, motion and placement on short phones              | [Before and after, both orientations](short-workshop.md) |
| 4A–C           | Aim above a finger, Pinch, Smooth and pose a part                            | [Sculpting and cancellation](clay.md)                    |
| 5A–D, 7C       | Try ten bodies, mark a patch, open a rim or spin a profile                   | [Families and the heart mug](families.md)                |
| 6A–C           | Raise a painted eye, wag a handle and walk home offline                      | [Living details and return visits](living.md)            |
| 7A, 7B, 7D     | Combine two silhouettes with a third guide or taper a bent stroke            | [Boat and path](dimensions.md)                           |
| 8A–C           | Scrub a turn, keep a portrait, save a still or preview an editable gift      | [Turntable and library](display.md)                      |

## Decisions and checks

The [plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-art-of-coming-alive.md)
proposed a finer mesh. The [comparison](geometry.md) supported a smaller
change that retained the existing editable faces. [FJ158](../../../../docs/decisions/fjordfall/fj158.md#fj158)
records the choice. Fine curves stays off by default. The first turn keeps
the original pigments. Clay is an explicit choice. Profiles, suggestions
and path guides last for the preview. Accepted shapes use existing blocks.
A portrait lives on the device alongside a library version.

The full Fjordfall suite passed 2,321 tests in 291 files. The final mug
change also passed all seven family and spin tests. The production build
and maintained test typecheck passed. Vite still reports a large chunk.
The [cold installation check](../../../../tests/playwright/fjordfall/first-visit.spec.ts)
measured **1,983,415 gzip response bytes** on both touch Chromium and
WebKit, including the offline installation, with no repeated asset bodies.
That leaves 16,585 bytes below the target. The evidence images are outside
the game bundle.

The browser checks used scripted controls. A Chromium launch timed out while
the machine was busy. A serial run passed installation, a stalled worker,
offline Wake, walking, Home and Continue in both browsers. The desktop
sailboat also needed a longer serial run. These checks establish behaviour
on those runs. They cannot establish sustained frame rate or player preference.

## Remaining evidence

- Compare on physical phones in both orientations, including heat, reach,
  graphics recovery and sustained turning with Fine curves.
- Observe unaided first-time makers with the [three questions](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-art-of-coming-alive.md#evidence-and-release-conditions).
  Keep only anonymous observations. No personal artwork is needed.
- Supply a camera-equipped Blender reference for contact and highlights.
  The existing Pip scene could not render from the command line. Use the
  matched workshop, world and portrait comparisons in the meantime.

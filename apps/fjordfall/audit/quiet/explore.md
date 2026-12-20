# 6B and 6C · Make room to play

## Exploring

The original [Play view](before/390-10-play.jpg) showed Draw, Edit, Build,
Map and movement help alongside the creation. The first
[Quiet view journey](../../../../tests/playwright/fjordfall/quiet-explore.spec.ts)
could not find a way to put these tools away.

Choose **Play menu → Quiet view** during solo free play. **Show tools**
restores the controls immediately. Keyboard focus follows the change.
Movement, camera, interaction, vehicle exits, Home, companions and
world feedback remain available. The switch is local to the play session.
It keeps the current simulation running and leaves shared rooms, tests
and adventures with their own controls.

| [Play menu](explore/play-menu.png) | [Quiet view](explore/quiet.png) | [Drive and rotate](explore/drive.png) |
| --- | --- | --- |
| The drawer opens along the bottom or side. | Drive is still available one tap away. | Restore tools while still riding. |

On the original short landscape layout, Follow fish intercepted Edit world
because the strip reserved space for three controls after Draw made four.
The [shore controls](explore/shore-landscape.png) now allow for the whole
row. A compact menu test also caught the bottom of Wave and Reset missing.
The drawer now uses 44 px controls with tighter spacing at short heights.

## Adventures

Quest instructions already folded away, but the summary offered no words
explaining how to retrieve them. **Show hint** and **Hide hint** are now part
of the same control as the current objective. The current progress and
companion guide stay visible. The hint uses extra width along the upper
edge in short landscape so the road remains clear.

[Rescue at 320 × 568](explore/rescue-320.png) · [Rescue at 568 × 320](explore/rescue-568.png)

## Evidence

The production build passed. Twelve touch Chromium and WebKit checks
covered quiet exploration, gestures, rotation, hints, camera and flight help,
speed, freezing and the shore. Four more touch Chromium checks covered
pickup recovery via Home and companion-guided victories and replay in
Rescue and The Lost Lighthouse. A two-browser room check passed with a
guest leaving during graphics loss while the host continued. These are
scripted results. No unaided player or physical phone trial was run.

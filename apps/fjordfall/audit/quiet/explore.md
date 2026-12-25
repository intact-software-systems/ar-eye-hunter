# 6B and 6C · Make room to play

## Exploring

The original [Play view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/before/390-10-play.jpg) showed Draw, Edit, Build,
Map and movement help alongside the creation. The first
[Quiet view journey](../../../../tests/playwright/fjordfall/quiet-explore.spec.ts)
could not find a way to put these tools away.

Choose **Play menu → Quiet view** during solo free play. **Show tools**
restores the controls immediately. Keyboard focus follows the change.
Movement, camera, interaction, vehicle exits, Home, companions and
world feedback remain available. The switch is local to the play session.
It keeps the current simulation running and leaves shared rooms, tests
and adventures with their own controls.

| [Play menu](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/play-menu.png) | [Quiet view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/quiet.png) | [Drive and rotate](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/drive.png) |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The drawer opens along the bottom or side.                                                                                                                           | Drive is still available one tap away.                                                                                                                            | Restore tools while still riding.                                                                                                                                       |

On the original short landscape layout, Follow fish intercepted Edit world
because the strip reserved space for three controls after Draw made four.
The [shore controls](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/shore-landscape.png) now allow for the whole
row. A compact menu test also caught the bottom of Wave and Reset missing.
The drawer now uses 44 px controls with tighter spacing at short heights.

## Adventures

Quest instructions already folded away, but the summary offered no words
explaining how to retrieve them. **Show hint** and **Hide hint** are now part
of the same control as the current objective. The current progress and
companion guide stay visible. The hint uses extra width along the upper
edge in short landscape so the road remains clear.

[Rescue at 320 × 568](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/rescue-320.png) · [Rescue at 568 × 320](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/explore/rescue-568.png)

## Evidence

The production build passed. Twelve touch Chromium and WebKit checks
covered quiet exploration, gestures, rotation, hints, camera and flight help,
speed, freezing and the shore. Four more touch Chromium checks covered
pickup recovery via Home and companion-guided victories and replay in
Rescue and The Lost Lighthouse. A two-browser room check passed with a
guest leaving during graphics loss while the host continued. These are
scripted results. No unaided player or physical phone trial was run.

## After launching a creation

The [twelve-step replay](journey.md) showed a second Keep here on entering
Play, even though nothing had moved. A small **Lives here** message now
confirms the home. Steering away reveals Keep here and Return home.
Keeping the new position offers Keep playing, Draw another and Undo.
The choices sit just below navigation in portrait and between the two
thumb areas in short landscape.

A quick check missed a false Away from home message. Without steering,
the current carried the idle fish 0.37 m in 2.45 seconds. The interface
now checks whether the player has steered since launch or return. It
still offers a way home when taking control of a roaming fish. The
current and swimming physics are unchanged. Four browser probes checked
the initial pause and another pause after Return home.

| State         | Before                                                                                                                                                                                       | After                                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At home       | [Full prompt](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/before-Flight480.png)                   | [Flight status](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/after-Flight480.png)                       |
| Swimming away | [Prompt over the water](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/before-fish-away-390-780.png) | [Choices under navigation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/after-fish-away-390-780.png)    |
| Kept          | [Saved confirmation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/before-flight-saved-480-320.png) | [Choices between controls](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/play/after-flight-saved-480-320.png) |

On 320 × 480 and 480 × 320, the opening flight controls covered 53,086
square CSS pixels before and 38,001 after (34.56% to 24.74%). This counts
the union of control rectangles in the [visibility test](../../../../tests/playwright/fjordfall/scene-visibility.spec.ts).
The initial message shrank from 196 × 73 to 126 × 18. The standard stick
scales down on tiny screens. Explicit Small and Large settings stay fixed.
The longer confirmation can still cover part of a tail at close range.
Twenty-four browser checks passed across touch Chromium and phone WebKit,
including large left-handed controls, steering, saving and offline return.

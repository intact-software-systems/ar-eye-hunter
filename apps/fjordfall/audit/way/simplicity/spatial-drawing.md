# Drawing in 3D

[Shape choices](../../../../../docs/decisions/fjordfall/fj199.md) · [3D strokes](../../../../../docs/decisions/fjordfall/fj200.md) · [PR #1542](https://github.com/intact-software-systems/ar-eye-hunter/pull/1542)

In a solo draft, choose **Draw in 3D** or open **Shape → Draw in 3D** if another tool is active. Drag from the model with Pencil for a thin line or Brush for volume. Turn changes the view for the next stroke. Apply keeps the session as a single edit. **Shape → Edit details → Draw on a grid** keeps the measured depth guide for precise bends.

## What changed after testing

- A small landscape screen clipped the profile gallery. More shapes keeps the gallery out of the initial decision. Openings remains next to the auto-fill message.
- Drawing across a tilted surface lost most of a line inside the model. Dragging now stays outside the starting face when the view would push the stroke into it.
- The first phone attempt at task 5 hit an edge three times while drawing on the back. The revised editor spends spare depth on the visible side. A browser check reads two differently coloured marks at opposite depths after undoing and redoing the rear stroke.
- A held pointer in Across lost capture when the preview changed. Stable grid coordinates let the preview grow during the same drag. The browser check verifies the exact five saved blocks.
- Rechecking the original layers against a larger model blocked a second edit on an unlocked layer. The editor now retains the opening ownership for the duration of its add-only session. Starting a new session with ambiguous ownership still protects the drawing.

- Two testers used Paint for a gold 3D line and kept a flat stripe. Three tried dragging before activating a tool. The folded solo workshop now shows Draw in 3D directly. Opening Shape moves it into the panel. Paint explains that it colours the surface.
- An attempted tap on a native menu added an unwanted block in a simulated desktop trial. Native menus can be absent from screenshots. Colour now opens an in-app palette and blocks drawing until it closes.

- The starter fish filled about 140 pixels across a landscape phone. Fit now uses the canvas width available to the projected model.
- Three players used the dotted canvas for a precise bend. The initial drawing hint now names the path to the measured grid.

- Hover darkened the selected drawing tool and reduced text contrast to 1.32 to 1. The active colour now takes precedence over the general hover style.

## Method

Each attempt used a fresh agent with a goal and screenshots from a disposable Chromium profile. Each started with an existing solo workshop draft or the auto-filled preview. The driver provided taps, drags, scrolling, keys, rotation and offline reopen. Phone and tablet taps used touch emulation. Drags used a mouse in all layouts. Touch cancellation and two-finger gestures have separate browser coverage.

The draft comparison used the original, saved and offline-reopened records. These are simulated observations. They do not establish first-time human understanding or performance on physical phones and iPads. Those trials remain pending under the feature freeze.

## Tasks

1. Give this fish a rounder body. Keep the change.
2. Make this circle a hoop with the middle open. Keep the change.
3. Draw a thin raised line sticking up like a fin on top of this fish. Keep it.
4. Draw a thick raised stripe across part of this purple object. Keep it.
5. Draw a raised mark on one side of this fish and another on the opposite side. Keep both.
6. Draw two separate lines sticking up from this purple object. Remove just the last one. Keep the first.
7. Try drawing a thick 3D fin on this fish, then abandon that change and return to your original fish.
8. Add a gold 3D line to this purple object. Keep it.
9. Use a precise grid to draw a line that sticks out of this purple object and bends sideways. Keep it.
10. Draw a 3D line sticking out of this fish. Keep it, then use the driver offline command and find your edited fish again.

Each layout had one first attempt at each task. Pass requires the requested 3D result and the specified route when the task names one. Partial means the tester made a related edit but missed a requirement. For task 8, a flat painted line earns partial credit. For task 9, two freehand strokes that look like a bend earn partial credit when the tester never used the measured grid. A miss means the requested edit was absent. Cancel succeeds when the draft stays intact. The open hoop trials used the auto-filled outline preview. No project credentials, player data or media are included.

The trials spanned successive builds. Tasks 1p, 2w, 3t, 4d, 5p, 6w, 7t, 8d and 10w ran before back growth. The first 20 attempts also included 5d, 6t, 9p, 1w, 3p, 8p, 2d, 4t, 7p, 8t and 9w. The remaining attempts started with the direct action on the folded workshop. Scores preserve the first attempt even where a later check succeeded. They describe the development process and cannot predict a population success rate.

The four starting layouts stayed consistent. Tasks 4w, 7w and 9d used the revised landscape framing and grid hint. All rechecks used the revised framing and grid hint. The original results below include earlier builds so that changes in the experience remain visible.

## First attempts

| Layout                      | Completed | Partial | Missed |
| --------------------------- | --------: | ------- | ------ |
| Desktop (1366 × 768)        |     10/10 | —       | —      |
| Phone (390 × 844)           |      7/10 | 8, 9    | 5      |
| Landscape phone (844 × 390) |      8/10 | 9       | 6      |
| Tablet (820 × 1180)         |      8/10 | 8, 9    | —      |

The 40 first attempts produced 33 completions. The two misses and five partial outcomes had separate retries by fresh agents. All seven retries met their goals. That shows a working path on the revised build. It does not establish a first-attempt score of 10/10 on every layout. The grid still takes a detour when someone starts in Draw in 3D.

The retries used the same prompts and initial models. For task 5 the reopened draft held added blocks on opposite sides. For task 6 one line remained. Both task 8 drafts gained raised gold blocks. The three measured bends in task 9 added eight, twelve and thirteen blocks.

## Reading the log

The first choice and save expectation are the tester’s predictions. Confirmations count explicit acceptance steps. Corrections count extra attempts and navigation detours, excluding the requested Undo in task 6. Creative actions include strokes and selected shape changes. Input counts use t for tap, d for drag, h for hold, k for key, s for scroll, w for wait, o for offline and r for rotate. First and total seconds include model response time and rendering on a shared machine. They are unsuitable for measuring human speed.

Every completed run includes a second check of stored draft data after closing and opening offline. Storage matching alone cannot verify whether the tester achieved the goal. For example, a flat line and a raised line can both save correctly. The four task 10 testers also returned to the draft through the visible interface.

## Simulated walkthroughs

| Task | Layout    | Result  | First choice | Save            | Inputs   | First / total seconds | Confirm / correct / create | Observation                                                                                                  |
| ---- | --------- | ------- | ------------ | --------------- | -------- | --------------------: | -------------------------: | ------------------------------------------------------------------------------------------------------------ |
| 1    | Desktop   | Pass    | Shape        | Draft saved     | 4t       |            4.2 / 36.1 |                      1/0/1 | Round also selected Smooth and hid Change shape.                                                             |
| 1    | Phone     | Pass    | Shape        | Draft saved     | 4t       |            4.2 / 24.0 |                      1/0/1 | Kept Round in four taps. Smooth and loss of Change shape surprised the tester.                               |
| 1    | Landscape | Pass    | Shape        | Draft saved     | 4t       |            5.6 / 31.9 |                      1/0/1 | Round also increased thickness and selected Smooth.                                                          |
| 1    | Tablet    | Pass    | Shape        | Draft saved     | 4t       |            4.1 / 27.5 |                      1/0/1 | Saw Tapered in preview. Kept Round and noticed Change shape disappear.                                       |
| 2    | Desktop   | Pass    | Keep open    | Draft saved     | 2t       |            5.2 / 14.9 |                      1/0/1 | The two visible actions worked without corrections.                                                          |
| 2    | Phone     | Pass    | Keep open    | Draft saved     | 2t       |            7.5 / 19.2 |                      1/0/1 | Kept the hole with two taps.                                                                                 |
| 2    | Landscape | Pass    | Openings     | Draft saved     | 3t       |            4.7 / 19.4 |                      1/0/1 | Keep open preserved the hole. The region was already selected.                                               |
| 2    | Tablet    | Pass    | Keep open    | Draft saved     | 2t       |            6.1 / 18.3 |                      1/0/1 | The centre opened and Use shape committed the hoop.                                                          |
| 3    | Desktop   | Pass    | Draw in 3D   | Draft saved     | 2t 1d    |            3.8 / 29.9 |                      1/0/1 | One raised stroke. Orange appeared pink on the raised line.                                                  |
| 3    | Phone     | Pass    | Shape        | Draft saved     | 3t 1d    |            3.3 / 21.8 |                      1/0/1 | One drag made a fin. Opening the editor changed the camera angle.                                            |
| 3    | Landscape | Pass    | Draw in 3D   | Draft saved     | 2t 1d    |            5.1 / 21.0 |                      1/0/1 | One drag added the line. Model looked small in the landscape canvas.                                         |
| 3    | Tablet    | Pass    | Shape        | Draft saved     | 3t 1d    |            3.6 / 25.8 |                      1/0/1 | A single drag raised a fin. Orange looked pink under the preview light.                                      |
| 4    | Desktop   | Pass    | Shape        | Apply to draft  | 6t 1d    |            4.0 / 48.3 |                      1/1/1 | Tried Thickness, undid it, then drew a diagonal stripe with Brush.                                           |
| 4    | Phone     | Pass    | Draw in 3D   | Apply to draft  | 3t 1d    |            5.7 / 25.6 |                      1/0/1 | One Brush drag made a raised stripe near the left edge.                                                      |
| 4    | Landscape | Pass    | Draw in 3D   | Apply to draft  | 3t 1d    |            5.2 / 25.1 |                      1/0/1 | Kept one raised Brush stripe. Noticed the view angle change.                                                 |
| 4    | Tablet    | Pass    | Drag model   | Apply to draft  | 4t 2d    |            3.2 / 41.2 |                      1/1/1 | First drag turned the view. Brush produced a raised stripe.                                                  |
| 5    | Desktop   | Pass    | Drag fish    | Auto-save       | 5t 5d    |            4.9 / 73.2 |                      1/1/2 | Outside the tool, the first drag rotated the view. Both sides accepted strokes after the fix.                |
| 5    | Phone     | Miss    | Shape        | Unapplied draft | 4t 5d    |            4.3 / 57.5 |                      0/2/1 | Three attempts to draw on the back hit the depth edge. Closing without Apply left the model unchanged.       |
| 5    | Landscape | Pass    | Draw in 3D   | Apply to draft  | 4t 4d    |            4.2 / 59.0 |                      1/0/2 | Used Turn twice. The small model and similar colours made relief hard to see.                                |
| 5    | Tablet    | Pass    | Draw in 3D   | Apply to draft  | 6t 4d    |            4.5 / 66.8 |                      1/0/2 | Expected dragging outside the fish to turn it. Used Turn to add a second cyan mark.                          |
| 6    | Desktop   | Pass    | Draw in 3D   | Apply to draft  | 3t 2d    |            4.9 / 37.8 |                      1/0/2 | Undo kept only the first line. Straight drags produced steps.                                                |
| 6    | Phone     | Pass    | Draw in 3D   | Draft saved     | 3t 2d    |            4.7 / 33.7 |                      1/0/2 | Undo removed just the second stroke. Noticed stepped edges.                                                  |
| 6    | Landscape | Miss    | Draw         | Saved           | 3t 2d    |            4.5 / 31.4 |                      0/1/2 | Removed the right line but edited the flat drawing. The 3D draft was unchanged.                              |
| 6    | Tablet    | Pass    | Drag model   | Draft saved     | 4t 3d    |            5.0 / 45.6 |                      1/1/2 | First drag rotated the model. After Undo the surviving line was partly obscured.                             |
| 7    | Desktop   | Pass    | Draw in 3D   | Original only   | 3t 2d    |            4.0 / 39.8 |                      0/0/2 | Cancel discarded both strokes and restored the original fish.                                                |
| 7    | Phone     | Pass    | Draw         | Original only   | 7t 2d    |            3.5 / 59.4 |                      0/1/2 | Draw opened the flat drawing. After returning, Cancel discarded two Brush strokes.                           |
| 7    | Landscape | Pass    | Draw in 3D   | Original only   | 3t 2d    |            4.8 / 35.2 |                      0/0/2 | Cancel discarded both strokes. Tester found the selected Brush label hard to read.                           |
| 7    | Tablet    | Pass    | More tools   | Original only   | 4t 3d    |            4.3 / 46.1 |                      0/0/3 | Cancel discarded the entire three-stroke fin as intended.                                                    |
| 8    | Desktop   | Pass    | Shape        | Draft saved     | 7t 1d 2k |            6.4 / 81.8 |                      1/1/1 | A tap missed the browser menu and added a dot. Undo and keyboard selection recovered gold.                   |
| 8    | Phone     | Partial | Paint        | Draft saved     | 4t 1d    |            4.9 / 30.0 |                      0/0/1 | Gold survived as surface paint. The line added no volume.                                                    |
| 8    | Landscape | Pass    | Draw in 3D   | Draft saved     | 4t 1d    |            5.4 / 33.6 |                      1/0/1 | Selected gold and drew the raised diagonal. Block steps were noticeable.                                     |
| 8    | Tablet    | Partial | Paint        | Draft saved     | 3t 1d    |            4.0 / 27.2 |                      0/0/1 | Used Line and the gold swatch on a face. The line was flat.                                                  |
| 9    | Desktop   | Pass    | Draw in 3D   | Apply to draft  | 8t 1d 9k |           5.2 / 115.6 |                      2/2/2 | Followed the new grid hint, replaced a straight drag with four blocks out and three left using the keyboard. |
| 9    | Phone     | Partial | More tools   | Apply to draft  | 3t 2d    |            7.5 / 45.3 |                      1/0/2 | Built a bend with two strokes on the dotted canvas. Did not discover the precision grid.                     |
| 9    | Landscape | Partial | Build        | Apply to draft  | 5t 2d    |            4.3 / 42.0 |                      1/1/2 | Returned from Build and drew the bend on the dotted canvas. No measured grid.                                |
| 9    | Tablet    | Partial | Draw in 3D   | Apply to draft  | 2t 2d    |            5.2 / 30.4 |                      1/0/2 | Used two freehand drags on the dotted grid. Missed the measured guide.                                       |
| 10   | Desktop   | Pass    | Draw in 3D   | Offline draft   | 3t 1d 1o |            5.4 / 52.0 |                      1/0/1 | Reached the boundary, kept the valid portion and verified it through Continue offline.                       |
| 10   | Phone     | Pass    | Draw in 3D   | Offline draft   | 3t 1d 1o |            3.2 / 46.7 |                      1/0/1 | Reached the edge. Continue showed and reopened the edited fish offline.                                      |
| 10   | Landscape | Pass    | Shape        | Draft saved     | 4t 1d 1o |            4.8 / 62.0 |                      1/0/1 | Home appeared offline. Continue restored the edited fish.                                                    |
| 10   | Tablet    | Pass    | Draw in 3D   | Offline draft   | 3t 1d 1o |            3.6 / 56.7 |                      1/0/1 | The offline Continue thumbnail and the reopened fish both showed the mark.                                   |

## Fresh attempts after changes

| Task | Layout    | Result | First choice | Save           | Inputs       | First / total seconds | Confirm / correct / create | Observation                                                                                         |
| ---- | --------- | ------ | ------------ | -------------- | ------------ | --------------------: | -------------------------: | --------------------------------------------------------------------------------------------------- |
| 5    | Phone     | Pass   | Draw in 3D   | Apply to draft | 4t 3d        |            4.1 / 42.0 |                      1/0/2 | Both sides accepted orange lines. Matching colour made the relief hard to read.                     |
| 6    | Landscape | Pass   | Draw in 3D   | Apply to draft | 3t 2d        |            5.1 / 31.8 |                      1/0/2 | Undo removed the second line. The first looked stepped.                                             |
| 8    | Phone     | Pass   | Draw in 3D   | Draft saved    | 4t 1d        |            4.2 / 30.6 |                      1/0/1 | Kept a raised gold Pencil diagonal with no corrections.                                             |
| 8    | Tablet    | Pass   | Draw in 3D   | Draft saved    | 4t 1d        |            4.0 / 33.0 |                      1/0/1 | Selected gold and drew a raised diagonal. Steps in the line stood out.                              |
| 9    | Phone     | Pass   | Draw in 3D   | Apply to draft | 8t 1d 10k 1s |           3.7 / 108.9 |                      2/2/2 | The hint led to Across. Replaced a straight drag with four steps out and four right.                |
| 9    | Landscape | Pass   | Draw in 3D   | Draft saved    | 8t 2d 1s     |            4.3 / 64.6 |                      1/1/1 | Followed the hint to Across. A drag added six blocks out and six right.                             |
| 9    | Tablet    | Pass   | Draw in 3D   | Apply to draft | 8t 2d        |            3.6 / 63.4 |                      1/1/2 | Found Across via the hint. The replacement path looked like an extension and saved a 13-block bend. |

## Software checks

- The focused drawing and related suite passed 411 tests. A subsequent targeted check passed all ten spatial stroke cases, including back growth with an attached pivot and face paint.
- Chromium checked the folded button, opening and closing the editor, active controls, Undo, Redo, Cancel, changing colour, keyboard drawing, multi-touch interruption, and disconnected reopening. The layout checks included 320 × 568, 480 × 320 and 568 × 320 as well as the four starting sizes. Large text was checked on five layouts.
- The final offline installation used 1,970,053 bytes with gzip against the 2,000,000-byte limit. No new media or file format was needed.
- Remaining limitations include visible steps in diagonals, strokes that blend into a similarly coloured model, and a 16-block depth limit. A different angle or colour can help with contrast. The feature freeze continues pending real phone and iPad observations and unaided first-time players.

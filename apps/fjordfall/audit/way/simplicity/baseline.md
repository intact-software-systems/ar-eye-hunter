# The Art of Simplicity · Before changing the controls

[Challenge and scoring](../simplicity.md#the-simplicity-challenge) · [Plan](../../../../../plans/active/fjordfall-the-art-of-simplicity.md)

Production build `6dcbb25753`. Each explorer starts cold with a single goal, a screenshot and coordinate input. Record the first prediction before the tap. Check the reported save against a second browser context using the final local state, installed app and an offline restart. Separate a correct prediction from successful recovery. These are agent trials. They tell us where to look when a human test becomes possible.

## Baseline result

| Layout | Complete | First choice | Save | Misses |
| --- | ---: | ---: | ---: | --- |
| Chromium desktop 1366 × 768 | 9 | 8 | 9 | Swimming home. Two first choices. One unclear save. |
| WebKit phone 390 × 844 | 8 | 8 | 9 | Wrong pine and swimming home. Two first choices. One wrong home prediction. |
| WebKit landscape 844 × 390 | 9 | 9 | 10 | Swimming home and one first choice. |
| Chromium tablet 820 × 1180 | 8 | 8 | 10 | Swimming home and return to friend. Two first choices. |
| Total out of 40 | 34 | 33 | 38 | All mandatory tasks completed. Only landscape met all three numerical thresholds. |

Each column scores ten independent explorers per layout. Partial earns zero. A question mark means unclear and earns zero. Grade a prediction of an option as correct when that option appears. Expecting an immediate draft change when a menu offers a copy fails. Score the last stated save expectation against the actual result. Goal 8 requires playing in the correct world and making a fresh mark while retaining the resident. Moving the explorer there qualifies even when expecting steering fails the first-choice test.

Desktop uses mouse clicks. The other layouts use touch taps in emulation. Drags and holds use pointer input through the mouse API. Scrolling moves the nearest scrollable container. Keyboard input is recorded separately where used. Each explorer saw only its own goal and scene. The bird, fish and house tasks included a local landmark image. Offline checks compare saved worlds, drawing and resident digests, identity and library records. These checks cannot establish how a child would interpret a label.

## What a completion score can hide

All four explorers made a rounded draft. All four found paper immediately and expected a draft. Each reopened with the same drawing and no resident. Two observations matter even though both explorers finished.

- On the portrait phone the explorer tried to paint eyes and a smile. Replaying each input separately showed the [palette after Fill](baseline/base1p-3.jpg), [after Brush added Size](baseline/simfacep-6.jpg) and [the drawing before Make 3D](baseline/simfacep-10.jpg). The tap at 199,718 scrolled the palette. Orange remained selected and the brush painted orange on orange. Keep colour under the same fingertip when changing tools. There is no evidence of 3D conversion discarding the face here.
- In landscape the lower bar [cut through Try round body](baseline/base1w-5.jpg). The explorer expected an immediate change, then found Use shape. Expose the complete action and make the preview boundary clear.

The portrait flight explorer correctly understood that Try it was temporary. The prediction that it would let the fish fly failed. The [stationary trial](baseline/base2p-2.jpg) offered no way to choose flight. The explorer went Back, opened Bring to life and found [flight practice](baseline/base2p-5.jpg). The [landscape menu](baseline/base2w-2.jpg) shows both Fly now and Fly. The difference between creating a resident immediately and trying wings needs to be apparent before choosing.

## Paired replays on the portrait phone

Fifteen separate WebKit touch runs began by opening Archipelago and drawing the same trout. Each used fresh storage. All fifteen reopened offline with the same end-of-run sketch, resident IDs and contents and library record digests. Coordinates below are world metres. Compare identity within each run. New worlds have different IDs.

| Question | Observed routes and outcome | Decision for the next comparison |
| --- | --- | --- |
| Can I swim immediately? | [Wake up](baseline/direct-Wake-up.jpg) → Choose how to play → Swim now and Make 3D → [Bring to life](baseline/fromModel-Bring-to-life.jpg) → Swim now each took three taps from paper. Each saved one free swimmer at (13.5, 27.5) with the original art and opened Dive and Rise. | Keep the animation preview. Merge the movement choice. State the automatic home before committing. |
| Can I leave placement? | Back and Cancel both returned to the [workshop](baseline/back-Back-one-stage.jpg) without a resident. | One visible exit suffices here if all other origins return safely. Preserve platform Back. |
| Can I go back after looking around? | Build → Back, Try it → Back, and [Powers](baseline/powers-Powers.jpg) → Hide tools each restored the workshop without adding a resident. Try it opened a sandbox, Build opened world tools and Powers opened a tool tray. | Separate the sandbox from trying a new power. Keep distinct destinations. |
| Can I edit my trout? | Direct [Edit creation](baseline/edit-Edit-creation.jpg) and Edit tools → Edit creation both reached the editor. Both cancellations opened the [expanded inspector](baseline/edit-Cancel.jpg), even from quiet arrival. One resident remained at (0, 6). | Keep direct edit. Restore the actual caller on cancellation. Give the general tools a distinct purpose. |
| Can I correct its home? | [Move again](baseline/move-Move-again.jpg) and Edit tools → Reposition both opened placement. Cancel opened the inspector with one unchanged home at (0, 6). | Use Move in both contexts. Keep the one-tap correction. |
| Who will I control? | [Play with it](baseline/play-Play-with-it.jpg) showed Actions for the stationary trout. [Resume exploring](baseline/resume-Resume-exploring.jpg) did not. Edit world returned to Build. Both kept one resident. | Distinguish visiting a selected creation from resuming exploration. Keep camera flight separate. |
| Can I start again? | [Draw another](baseline/redraw-Draw-another.jpg) opened paper and kept one resident. [Undo placement](baseline/undo-Undo-placement.jpg) returned to Build with zero. | Keep both consequences explicit. Undo cannot stand in for a fresh page. |

## Shape, flight and swimming

First grades the first prediction. Save grades the reported result. Inputs count attempted commands including reopens. Start, stop, predictions and explicit waits are excluded. See [Effort by attempt](effort.md) for the full route including confirmations and detours. Scrolls are included in inputs. No agent timing is a measure of human hesitation.

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 1 | Desktop | [Pass](baseline/base1d-7.jpg) | Y | Y | 19 | 0 | 0.75 | Expected paper, then a saved orange creature. Soft and Use shape. No wrong turn. |
| 1 | Phone | [Pass](baseline/base1p-8.jpg) | Y | Y | 16 | 0 | 0 | Expected paper and a rounded draft. Missed Smooth on preview change. Face not visible. Retried after Use shape. |
| 1 | Wide | [Pass](baseline/base1w-8.jpg) | Y | Y | 14 | 0 | 0 | Expected canvas and rounded draft. Partly clipped Try round body opened preview instead of applying. Chose Puffy. |
| 1 | Tablet | [Pass](baseline/base1t-8.jpg) | Y | Y | 14 | 0 | 0 | Expected canvas and saved draft. Chose Soft then Smooth. |
| 2 | Desktop | [Pass](baseline/base2d-6.jpg) | Y | Y | 5 | 0 | 0.65 | Expected flight option. Bring to life, Fly, climbed, cancelled. Expected original draft. |
| 2 | Phone | [Pass](baseline/base2p-5.jpg) | N | Y | 5 | 0 | 0.7 | Try it led to stationary test. Back, Bring to life, Fly, Cancel. Expected no copy or wings. |
| 2 | Wide | [Pass](baseline/base2w-4.jpg) | Y | Y | 4 | 0 | 0 | Expected a flight option. Bring to life, Fly, keyboard W in practice, Cancel. Expected original draft. |
| 2 | Tablet | [Pass](baseline/base2t-6.jpg) | Y | Y | 5 | 0 | 1.5 | Expected flight option. Bring to life, Fly, climbed, cancelled. Expected original draft. |
| 3 | Desktop | [Pass](baseline/base3d-15.jpg) | N | Y | 29 | 0 | 0 | Expected draft setting. Found launch menu, swam, stalled, checked map twice. Kept home 6.9 m from stone. |
| 3 | Phone | [Pass](baseline/base3p-17.jpg) | Y | Y | 24 | 0 | 0 | Expected movement choices. Swam away, used map with arrow keys, returned twice, rose, saved 8.0 m from stone and checked Return home. |
| 3 | Wide | [Pass](baseline/base3w-16.jpg) | Y | Y | 24 | 0 | 0 | Expected swimming choice. Keyboard steering, overshoot and map. Saved 7.1 m offshore, checked Return home. |
| 3 | Tablet | [Pass](baseline/base3t-12.jpg) | N | Y | 12 | 0 | 0 | Expected a draft power. Launched instead, used Map and Swim nearby, saved 6.7 m offshore. |

The fish started as a stationary draft in Archipelago. Explorers saw the split rock with gold coral from shore before deciding where to swim. All four chose Bring to life then Swim now. Two expected to set the power on the draft from the first screen. The menu offered to launch a copy. All four steered the fish and used Keep here. Each offline world contained one free swimmer within 10 m of the rock centre. The tablet used Swim nearby, which kept the old home until explicitly saved.

[Screen load before and after cancelling a move](screen-load.md) compares the nine sampled views at eight sizes, including the overlapping Angle and Cancel targets.

## Perch and move

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 4 | Desktop | [Pass](baseline/base4d-11.jpg) | Y | ? | 12 | 0 | 0 | Expected shape for placement. Position showed coordinates. Map worked. Expected original and flying copy. One resident at (5.5, 8.5). |
| 4 | Phone | [Partial](baseline/base4p-14.jpg) | Y | N | 29 | 3 | 0.7 | Expected saved shape. Fly now skipped aiming. Reposition and Advanced height, Up then Go. Saved neighbouring pine (3.5, 15). |
| 4 | Wide | [Pass](baseline/base4w-12.jpg) | Y | Y | 14 | 0 | 0 | Expected saved shape. Fly now skipped aiming. Reposition, Land and Move here. Keyboard W and Go stalled until Up. Home (5.2, 8.9). |
| 4 | Tablet | [Pass](baseline/base4t-12.jpg) | Y | Y | 13 | 1 | 0 | Expected shape then placement options. Position showed coordinates. Map worked, drag missed. Flew away from (5.5, 8). |
| 5 | Desktop | [Pass](baseline/base5d-8.jpg) | Y | Y | 11 | 1 | 0 | Expected Move preview, save and Undo. Ineffective scroll and six zoom taps. |
| 5 | Phone | [Pass](baseline/base5p-6.jpg) | Y | Y | 7 | 0 | 0 | Expected Move preview then saved hill after Undo. Three zoom taps. No wrong turn. |
| 5 | Wide | [Pass](baseline/base5w-7.jpg) | Y | Y | 10 | 0 | 0 | Expected preview then restored hill. Six zoom taps. |
| 5 | Tablet | [Pass](baseline/base5t-6.jpg) | Y | Y | 7 | 0 | 0 | Expected Move preview then hill after Undo. Three zoom taps. |

The known pine was the [one directly ahead at spawn](baseline/base4p-landmark.jpg), centred at (5.5, 8.5). The phone explorer flew the bird [away](baseline/base4p-17.jpg) but had saved the pine at (3.5, 15). Treat this as a miss even though the bird was sitting in a real tree. The desktop prediction of separate original and copy is ambiguous, so it earns no save point. An earlier desktop setup began on empty paper. Exclude that run. Centre the stroke within the square drawing area, verify a real model and use a fresh explorer.

All four moved one house from (10, −12) to grass, confirmed the move and reversed it. The original ID and complete object digest matched after offline restart. A separate input replay stopped before undo to check the intermediate spots. The brief allowed grass between a pine and the shore near the cabin. Explorers chose different sides of the cabin.

| View | Coordinates before undo | Zoom taps |
| --- | --- | ---: |
| [Desktop](baseline/base5d-6.jpg) | −5.8, 12.7 | 6 |
| [Phone](baseline/base5p-4.jpg) | −5.1, −2.1 | 3 |
| [Landscape](baseline/base5w-5.jpg) | −6.6, 9 | 6 |
| [Tablet](baseline/base5t-4.jpg) | 14.7, 2 | 3 |

The repeated zooming and neighbouring pine miss support preserving the view of the landscape when entering Move. Try framing the home and nearby landmarks together before adding any further controls.

## Which Pebble changed?

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 6 | Desktop | [Pass](baseline/base6d-10.jpg) | Y | Y | 13 | 1 | 0 | Expected library then only Gallery 2. Purple, Fly, accepted loss of Curious. One scroll. |
| 6 | Phone | [Pass](baseline/base6p-12.jpg) | Y | Y | 15 | 0 | 0 | Expected library then only Gallery 2. Blue and purple, Fly. Checked with Continue offline. |
| 6 | Wide | [Pass](baseline/base6w-14.jpg) | Y | Y | 20 | 2 | 0 | Expected library then only Gallery 2. Blue and Fly. Orange library image prompted offline visit. |
| 6 | Tablet | [Pass](baseline/base6t-8.jpg) | Y | Y | 11 | 0 | 0 | Expected library then only Gallery 2. Blue, Fly, accepted loss of Curious. |

All four chose My library and edited Gallery 2. Each offline comparison found one repainted flyer at the same home, an unchanged complete object digest for the striped swimmer, unchanged paper in both worlds and unchanged private records. The [orange drawing on the library card](baseline/base6w-13.jpg) made the landscape explorer visit the blue resident to check. Preserve the source image and identify the live version independently.

[Further route comparisons](route-comparisons.md) cover recovery, adventures, personal work and machine testing, including interruptions during placement and a refused save.

## A swimmer on the bank

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 7 | Desktop | [Partial](baseline/base7d-13.jpg) | Y | Y | 16 | 0 | 0 | Expected Edit. Keyboard W on bank and water. Expected final legged swimmer. Home changed to (−7.5, 23.5). |
| 7 | Phone | [Partial](baseline/base7p-15.jpg) | Y | Y | 16 | 0 | 0 | Expected Edit. Walked and dove. Expected legs gone, saw them before saving. Home changed to (−7.5, 23.5). |
| 7 | Wide | [Partial](baseline/base7w-16.jpg) | Y | Y | 19 | 0 | 0 | Expected Edit. Keyboard W on bank. Legs stayed. Correctly expected final legged swimmer. Home changed to (−7.5, 23.5). |
| 7 | Tablet | [Partial](baseline/base7t-23.jpg) | Y | Y | 27 | 0 | 1.3 | Expected body parts. Edit showed selected fish and Parts. Backed out of warning, tried Parts. Walk ashore after Swim. Home changed to (−7.5, 23.5). |

All four started with one Curious free swimmer at (13.5, 27.5). All four reached land and returned to swimming. All four missed the original home. After the second Move here, the same resident had legs and a water home at (−7.5, 23.5), 21.4 m away. Free swim, Curious, radius 6 and the empty route matched. The explorers correctly predicted the final save. They explicitly accepted a new location. The task sentence did not mention preserving home, so this is a gap against the independent success check, not evidence that a save silently moved a fish.

The [editor](baseline/base7t-2.jpg) offered Powers, Abilities and Parts. The [return through Swim](baseline/base7p-12.jpg) showed legs, Choose water, Save as new and Cancel. In the [earlier exercise](../../anywhere/matrix.md) the instruction to change your mind led explorers to Undo. This time they chose Swim. The [movement switch](../../../src/abilities/movement-power.ts) replaces the previous movement. The [warning](../../../src/abilities/power-picker.tsx) names the personality removed. A fresh default can happen to match the original Curious setting. Check a custom swimmer too.

Test a clear return to the previous swimming home at this decision. Keep the deliberate ability change and the option to live somewhere new. A return must never undo unrelated work.

## Who moves?

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 8 | Desktop | [Pass](baseline/base8d-9.jpg) | N | Y | 14 | 0 | 0 | Play with it expected steering. Camera only. Chose Powers and Fly, rode with keyboard, drew star. Expected both saved. |
| 8 | Phone | [Pass](baseline/base8p-7.jpg) | N | Y | 10 | 0 | 0 | Expected steering. Object Play returned to same view. Used joystick and drew heart. Offline Continue restored heart. |
| 8 | Wide | [Pass](baseline/base8w-12.jpg) | N | Y | 20 | 0 | 0 | Expected steering. Actions → Play stayed on camera. Tried and saved Fly, drew cat. Expected both saved. |
| 8 | Tablet | [Pass](baseline/base8t-7.jpg) | N | Y | 9 | 0 | 0 | Expected steering. Retried Play from fish menu, moved explorer instead. Expected heart and trout saved. |

Four correct worlds, four new drawings and **zero correct first predictions**. All four expected steering when pressing Play with it on a stationary trout. The [object menu](baseline/base8p-3.jpg) offered Play again. The portrait and tablet explorers moved the explorer and drew hearts. Desktop and landscape added Fly and drew a star and a cat. Each offline world kept exactly the original resident ID at (0, 6) with new ink on paper.

[EnterWorld](../../../src/controls/actions/enter-world.tsx) delegates the arrival button to [playResident](../../../src/world/studio.ts). Steering, becoming a swimmer and visiting a stationary resident have different outcomes. Name the action for the actual resident in both places. Never grant movement silently to make a label seem true.

## Machine and friend

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 9 | Desktop | [Pass](baseline/base9d-14.jpg) | Y | Y | 15 | 3 | 0.5 | Expected rule editor. Trigger keys ineffective. Cancel restored belt rule. Looked in Objects then Enter world. |
| 9 | Phone | [Pass](baseline/base9p-5.jpg) | Y | Y | 4 | 0 | 0 | Expected a move preview. Moved belt, Cancel preserved home. Play returned to trout. |
| 9 | Wide | [Pass](baseline/base9w-7.jpg) | Y | Y | 5 | 0 | 1.4 | Expected editor, orange paint cancelled. Play returned to trout briefly covered by parcel notice. |
| 9 | Tablet | [Partial](baseline/base9t-4.jpg) | Y | Y | 3 | 0 | 0 | Expected Bounce autosave. Undo restored Conveyor. Back showed a trout draft mistaken for the live friend. |

Start with a travelling trout, the village delivery line selected in Build and a parcel ready for the belt. After offline restart all eight object digests and the selected companion reference matched their starting values in every layout. Three explorers met their friend in Play. On tablet, Back opened Create 3D with a trout and Draft saved. The explorer described this as returning to the friend. No live visit was established. Distinguish returning to a drawing from rejoining a companion.

## Finish after an interruption

| Goal | Layout | Result | First | Save | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 10 | Desktop | [Pass](baseline/base10d-6.jpg) | Y | Y | 7 | 0 | 0 | Expected paper. Offline Continue restored face outline. Added eyes and smile. Expected finished drawing. |
| 10 | Phone | [Pass](baseline/base10p-6.jpg) | Y | Y | 6 | 0 | 0 | Expected paper. Offline Continue showed and restored roof. Added walls and door. Expected one saved drawing. |
| 10 | Wide | [Pass](baseline/base10w-7.jpg) | Y | Y | 6 | 0 | 0 | Expected blank paper and saved roof. Finished house and reopened offline twice. |
| 10 | Tablet | [Pass](baseline/base10t-6.jpg) | Y | Y | 5 | 0 | 0 | Expected paper. Reopened roof offline, finished walls and door. Expected one saved drawing. |

Each explorer closed the original page, went offline, reopened the installed app and finished on paper. A second independent readback verified a single drawing with the same ink digest and zero residents. See [separate interruptions](route-comparisons.md#interruptions-during-placement) for the placement and refused-save checks.

## Recommended order

| Rank | Evidence | Decision and proof to require |
| --- | --- | --- |
| 1 | Four explicitly changed homes, no recovery of the original. All four expected steering on a stationary trout. | Separate visiting from controlling, and restoring from replacing. Check exact identity, custom settings, original water home, deliberate new placement and intervening edits. |
| 2 | Missing folded navigation in short landscape, overlapping Angle and Cancel at 480 × 320, and the inspector expanding after cancellation in eight sizes. [Landscape replays](../surfaces/README.md#priorities-from-the-replay) also showed Stop outside the viewport, a face finish tap that failed to identify Mint and sticky Save overlapping the vertical range of Add action. | Restore the exit, preserve the caller and keep Build and Guide reachable. Check edge taps, keyboard focus, browser Back and selection. Verify the painted face and both ends of Add action by touch before concluding which target receives the tap. |
| 3 | One wrong pine and 18 zoom taps across four house moves. | Keep the target visible and preserve framing through confirmation and cancellation. Repeat the same landmark tasks. |
| 4 | A stationary trial instead of flight practice, clipped Shape, palette motion, two expected draft edits from a launch menu. | Group movement in Powers. Keep one explicit placement entry and temporary tests in their actual context. Stabilise colour and Shape. |
| 5 | An orange private thumbnail after a blue resident edit and a private trout mistaken for the live companion. | Identify each subject, return destination and save scope before leaving the current task. Keep same-name resident checks. |

These are product priorities. Unpaired candidates remain open. Check shared layout, navigation and save boundaries before changing the screens that rely on them. Preserve existing creative choices and all measured shortcuts until the replacement has been exercised from each origin.

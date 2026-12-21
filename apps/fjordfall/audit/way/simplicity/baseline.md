# The Art of Simplicity · Before changing the controls

[Challenge and scoring](../simplicity.md#the-simplicity-challenge) · [Plan](../../../../../plans/active/fjordfall-the-art-of-simplicity.md)

Production build `6dcbb25753`. Each explorer starts cold with a single goal, a screenshot and coordinate input. Record the first prediction before the tap. Check the reported save against a second browser context using the final local state, installed app and an offline restart. Separate a correct prediction from successful recovery. These are agent trials. They tell us where to look when a human test becomes possible.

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

## Unaided attempts so far

First grades the first prediction. Save grades the reported result. Navigation counts the route through screens and trays including entry to flight practice, excluding creative inputs, practice and detours described separately. Inputs include all commands except explicit waits. Scrolls are included in inputs. No agent timing is a measure of human hesitation.

| Goal | Layout | Result | First | Save | Navigation | Inputs | Scrolls | Wait (s) | Observation |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| 1 | Desktop | [Pass](baseline/base1d-7.jpg) | Y | Y | 3 | 19 | 0 | 0.75 | Expected paper, then a saved orange creature. Soft and Use shape. No wrong turn. |
| 1 | Phone | [Pass](baseline/base1p-8.jpg) | Y | Y | 3 | 16 | 0 | 0 | Expected paper and a rounded draft. Missed Smooth on preview change. Face not visible. Retried after Use shape. |
| 1 | Wide | [Pass](baseline/base1w-8.jpg) | Y | Y | 4 | 14 | 0 | 0 | Expected canvas and rounded draft. Partly clipped Try round body opened preview instead of applying. Chose Puffy. |
| 1 | Tablet | [Pass](baseline/base1t-8.jpg) | Y | Y | 3 | 14 | 0 | 0 | Expected canvas and saved draft. Chose Soft then Smooth. |
| 2 | Desktop | [Pass](baseline/base2d-6.jpg) | Y | Y | 3 | 5 | 0 | 0.65 | Expected flight option. Bring to life, Fly, climbed, cancelled. Expected original draft. |
| 2 | Phone | [Pass](baseline/base2p-5.jpg) | N | Y | 3 | 5 | 0 | 0.7 | Try it led to stationary test. Back, Bring to life, Fly, Cancel. Expected no copy or wings. |
| 2 | Wide | [Pass](baseline/base2w-4.jpg) | Y | Y | 3 | 4 | 0 | 0 | Expected a flight option. Bring to life, Fly, keyboard W in practice, Cancel. Expected original draft. |
| 2 | Tablet | [Pass](baseline/base2t-6.jpg) | Y | Y | 3 | 5 | 0 | 1.5 | Expected flight option. Bring to life, Fly, climbed, cancelled. Expected original draft. |
| 3 | Desktop | [Pass](baseline/base3d-15.jpg) | N | Y | 3 | 29 | 0 | 0 | Expected draft setting. Found launch menu, swam, stalled, checked map twice. Kept home 6.9 m from stone. |
| 3 | Phone | [Pass](baseline/base3p-17.jpg) | Y | Y | 3 | 24 | 0 | 0 | Expected movement choices. Swam away, used map with arrow keys, returned twice, rose, saved 8.0 m from stone and checked Return home. |
| 3 | Wide | [Pass](baseline/base3w-16.jpg) | Y | Y | 3 | 24 | 0 | 0 | Expected swimming choice. Keyboard steering, overshoot and map. Saved 7.1 m offshore, checked Return home. |
| 3 | Tablet | [Pass](baseline/base3t-12.jpg) | N | Y | 6 | 12 | 0 | 0 | Expected a draft power. Launched instead, used Map and Swim nearby, saved 6.7 m offshore. |

The fish started as a stationary draft in Archipelago. Explorers saw the split rock with gold coral from shore before deciding where to swim. All four chose Bring to life then Swim now. Two expected to set the power on the draft from the first screen. The menu offered to launch a copy. All four steered the fish and used Keep here. Each offline world contained one free swimmer within 10 m of the rock centre. The tablet used Swim nearby, which kept the old home until explicitly saved.

[Screen load before and after cancelling a move](screen-load.md) compares the same ten views at eight sizes, including the overlapping Angle and Cancel targets.

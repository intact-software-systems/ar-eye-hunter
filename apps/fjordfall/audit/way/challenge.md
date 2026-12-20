# The No Instructions Challenge

[Find Your Way baseline](README.md) · [Goals and scoring](../../../../plans/active/fjordfall-find-your-way.md#phase-2--the-no-instructions-challenge)

**Seven agent attempts, six goals, no human participants.** Five attempts reached the visible goal, including both Creator runs. Two reached part of it. **Zero attempts independently verified the full result after a fresh launch.** The [independent travel replay](travel.md) confirmed both objects survived in its own saved world. It did not verify either blind session.

## What to address first

| Priority | Evidence and next check |
| --- | --- |
| P1 · Finding a copy | Both Creators and the Lost player encountered different labels across Play, Home and My library. Show which world holds the copy and how to reach it. Reopen each world after reload and check both creations separately before drawing conclusions about persistence. |
| P2 · Choosing movement | The phone suggested Fly now for a trout. The tablet explorer searched Moves for Swim. Make the swimming shortcut easy to distinguish from customisation. Check that a bird can find flight from Wake up too. |
| P2 · Joining drawings | One tablet attempt reached a moving kit part. Test with two saved originals and check whether the player can predict where the part goes and see the whole creation during testing. |
| P2 · Resuming a swim | In a separate baseline run, [Dive and Rise](before/390-quick-05.jpg) disappeared after [Home](before/390-quick-06.jpg) → [Continue](before/390-quick-07.jpg). The fish remained, but the player had to choose Become fish again to steer it. Check that Continue restores control of the swimmer. |
| P2 · Resuming Shape | The separate baseline also showed [Shape open after Cancel](before/390-resume-06.jpg) and [folded after Home → Continue](before/390-resume-08.jpg). Check that the last open panel returns with the model. |
| P2 · Returning to play | Review placements showed [Play below Cancel update](challenge/returning-placements.png). The explorer closed the panel without trying Play. Verify which copy it opens. Recheck the separate report of a rapid return to the lagoon with a recording of tap timing. |
| P4 · Reading the exit | On one phone the preview's Cancel label overran its button. The tap worked. Retest narrow widths and larger text. |

No attempt demonstrated lost work or unintended sharing. The counts below describe these routes only. A screenshot supports what was visible. Expectations and tap intent come from explorer reports. Where a prediction was missing, the route describes the goal being pursued.

## Creator · Two visible completions

> Make a fish that swims in the sea. Make a bird too. Show me both again.

Both started with Create → Try the trout → Make 3D. On the phone, Bring to life was expected to offer swimming. [Fly now had the brightest button](challenge/phone-5.png). Swim now reached [Archipelago with dive controls](challenge/phone-7.png). On the tablet the explorer first tried Moves → Abilities → Expand, expecting Swim. [The visible choices included Fly and Float](challenge/pad-7.png). Bring to life → Swim now worked.

Both tried Draw → More starters, found no bird, cancelled and drew a gull with Brush. The phone explorer also tried [Wake up](challenge/phone-26.png), found Bob, Swing and Spin, then chose Back to drawing. Make 3D → Bring to life → Fly now reached [flight](challenge/phone-31.png).

Home showed [a placed gull and an on-paper trout](challenge/phone-32.png). My library showed both drawings as drafts on [phone](challenge/phone-33.png) and [tablet](challenge/pad-31.png). Review placements looked disabled. Living gallery showed just [the gull](challenge/phone-35.png) on phone and [the trout](challenge/pad-32.png) on tablet. Back to library recovered both thumbnails. The tablet explorer also opened separate turntables, including [the gull](challenge/pad-36.png). This satisfies “show me both again” as drawings. Neither run established that both were live together.

## Lost player · Visible completion on phone

> From here, get back to your game. Find your last creation. Start a different drawing without losing it.

The run began [inside Shape by touch](challenge/lost-0.png) with Home and Play dimmed. Cancel → Play returned to [the fish](challenge/lost-2.png). Looking for one creation, the explorer found [the same image twice](challenge/lost-3.png) on Home, Placed in Archipelago and On paper in Fjordfall. My library showed one draft. Close → Create → pencil stroke → Home → My library still showed [the trout with a Play option](challenge/lost-9.png). The explorer did not reload. A [separate scripted replay](lost.md) later recovered both the stroke and swimmer after a same-tab reload.

## Inventor · Partial on tablet

> Join two drawings, make a part move, try it out, fix a mistake and find the original drawings.

Build → Machines was the first attempt to join things. The empty world needed an existing creation. Draw → Try the trout → Make 3D → Parts → Combine → Wing put the [kit wing at the tail](challenge/inventor-10.jpg). Several placement choices showed ticks. [Front put it on the flank](challenge/inventor-11.jpg). Test pivot → Attach part → Try it cropped the fish, but Interact swung the wing [from flat](challenge/inventor-14.jpg) [to extended](challenge/inventor-15.jpg). Back → [Undo](challenge/inventor-17.jpg) → Redo → Combine still offered Wing. Draw showed [the original trout](challenge/inventor-22.jpg). Undo was reversible. The kit supplied the second part, so joining and recovering two independent drawings remains unverified.

## Returning player · Partial on tablet

> Find yesterday’s creation, change its colour, move it and carry on with your adventure.

My library → Review placements was expected to lead to the fish. It showed [coordinates and version actions](challenge/returning-placements.png). Close → Continue → Edit creation → Paint → Magic paint → Tide → Keep paint → Apply changes returned a silver fish to the water. Move again → tap water produced [“Choose deeper open water”](challenge/returning-spot.png). A deeper spot → Keep here → Play put [the explorer beside the recoloured fish](challenge/returning-after.png). The fixture restored browser storage from a previous session. It contained no named adventure and did not simulate a day passing.

## Playful explorer · Completed on phone

> Try things in any order. Turn the screen around, leave halfway through and come back to finish.

Explore lagoon → Become fish → rotate [kept swimming controls](challenge/playful-4.png). The explorer tapped Tips and saw how to steer with the stick and hold Dive or Rise to change depth. The explorer expected to leave with Back home and reported that a quick follow-up tap reopened [the lagoon](challenge/playful-6.png). The frame alone cannot identify what received that tap. Back home → Create → Try the trout → Brush twice → rotate to portrait → Home → leave and return to browser → Continue restored the two marks. Compare [before leaving](challenge/playful-10.png) and [after returning](challenge/playful-13.png). Make 3D → Bring into my world previewed [a road](challenge/playful-15.png). Water → Visit Archipelago → Keep here → Play put [the explorer beside the trout](challenge/playful-20.png).

## Curious explorer · Completed on phone

> Try changing the shape. Change your mind halfway through and keep drawing where you left off.

Create → one orange dot → More tools → Rectangle → Make 3D opened a cube. Shape was highlighted but needed a tap to show settings. Try round body was expected to preview a sphere. [Soft still looked cubical](challenge/curious-7.png) at a depth limit of one block. Cancel preview restored Blocky. Draw [restored the dot and Rectangle](challenge/curious-9.png) with the tools folded. Pencil → adjacent cell [extended the mark](challenge/curious-11.png). This tests cancellation on a single cell. A larger drawing could show a very different preview.

## Limits of the baseline

These were goal-only, visible-interface attempts on the local pre-change build. Touch emulation used Chromium at 390 × 844 and 820 × 1180, with WebKit for Inventor at 820 × 1180. Only Lost and Returning started with prepared work. The Playful explorer used in-game Tips. No outside coaching was reported. Detours belong to the same attempt. There was no separate silent human trial, reliable hesitation timing or controlled task-order comparison. Browser return, restored storage and an in-session Saved label answer different questions. None proves every edit survives a fresh launch.

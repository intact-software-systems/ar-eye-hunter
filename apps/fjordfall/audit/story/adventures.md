# The Greatest Adventure Is Mine

## 4A–B · Draw the cast

In **Build → Games → My story**, use the three sample cards in an empty
world or choose three drawings you placed. Tap a thumbnail to pick its
replacement on the map. Each selector also shows a number so drawings
can share names. Tap an arrow to change the order. Play privately, return
with **Edit world** and use **Keep story** to apply one undoable edit.
Existing courses ask before replacing objectives. Cancel leaves them alone.

[Phone rehearsal with the expanded tray](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/cards.png)

The browser first stopped at missing My story and then at missing map
selection. Review exposed a valid key order that still put the guardian
after the treasure. We now check both prerequisites. The guardian is a
checkpoint and the treasure requires the actual collected item. This
detects a backwards card dependency. It cannot prove every route through
arbitrary walls. Walk the course before sharing.

Nine focused quest tests passed, including playing a delivery through to
victory without changing the source. Four WebKit journeys passed across
picture cards and existing game rehearsals. The second picture-card run
verified returning from Play with the chosen theme and cancelling the picker.

## 4C–D · Many ways to finish

Choose **Any route** for a delivery without the helper checkpoint. The
test first found an unwanted checkpoint. Both flight and road now finish
the same two-objective course, consuming the parcel. A destination alone
doesn't win. Use active drawings for a custom cast or try the eight ideas
in an empty world. A race uses gates, the lagoon uses a diving search,
and the remaining prompts use a character, an item and a destination.
Village restoration here is a timber delivery. Change the scene in Build.

Review caught a saved race reopening with the ride as its first gate.
The board now recovers the cast from saved objectives. Reordering gates
or finds is unrestricted. Twelve focused tests passed including all
starter validations. Three WebKit journeys passed including a private
offline rehearsal followed by a saved underwater search.

## 4E · Dress rehearsal

Choose **Practise from** and **Practise scene** below the cards. Start at
the normal spawn so that moving a drawing in Build cannot put the player
inside an obstacle. Skip completed goals and keep the pickup when the
ending needs its item. For a saved course, move a goal in Build and
reopen **My story** to try the new arrangement. **Play my adventure**
always starts a fresh full run. On winning, choose **Ending postcard**
to frame the scene. Saving a picture is an explicit album action.

A new failing test reproduced review's finding that swapping the first
two finds changed their names when reopening an underwater search.
Restore their roles from the saved items. Fourteen quest and card tests
passed. WebKit played the last two steps, opened the postcard preview
and returned to a full three-step story. Review checked that the HUD
and simulation read the same temporary world.

## 4F · Your turn

Keep the story first. In **Worlds → Together → Host** check the route
and invitation before sharing a copy. View only remains the default.
Choose **Play together** to run it. Guests who want to remix can choose
**Save local copy** before leaving. Sharing uses the existing online
room. No drawing is published by a rehearsal or sent on opening Host.

The first host check found no preview. Four two-client Chromium tests
passed against local services, covering the route preview, quest entry,
declining a remix, leaving, rejoining after edits and the different
rights of a viewer, designer and builder. Both originals compared equal
after the story visit. Driving and flying to the same destination were
tested separately in solo simulation. Unaided discovery remains open.

The final map review found that tapping a drawing already selected in
Build returned the rule editor's self reference. A pointer test failed
with that value. Story cards now get the drawing's identity. Rule targets
keep their existing behaviour. All 28 gesture tests passed after the fix.

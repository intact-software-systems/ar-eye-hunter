# From one movement to another

Keep the [Simplicity freeze](../../../../../plans/active/fjordfall-the-art-of-simplicity.md). A player should know what will change, which creation will be saved and how to back out. These are software checks. Real phone, iPad and unaided first-time human trials remain pending.

## Baseline

All four [previous library players](first-choice.md) edited the right Pebble. All four were surprised by the loss of Curious and the added wings. Each had to correct the placement to Air before saving. A successful final save hid a repeated wrong turn.

Check the proposed home, the active and stored movement settings and the neighbours before and after changing a swimmer. Preserve intentional manual positioning. Require a deliberate save for a changed home and preserve cancellation and Undo. Keep private trials and copies separate.

The [last complete run](world-play.md) scored 36/40 on Simplicity and 34/40 on Anything, Anywhere. Keep those scores separate from later targeted tests and from the new independent run.

## What a successful final save can hide

| Where players hesitated in the last run                                                    | What to check on the new build                                                                                                                      |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| All four players changing a swimmer to Fly had to fix the suggested position.              | Keep the exact location when legal. Offer a valid height above it first. Moving, cancelling, Undo and returning to the previous swim must all work. |
| Four players missed what would happen to Curious and the wings.                            | Name the parts and settings that change before the switch. Identify the original and the copy before a save.                                        |
| One player read Repeat as a machine behaviour.                                             | Keep Repeat for looping motion. Use the same name for making copies at the entry, adjustment and recovery steps.                                    |
| One player stopped after drawing flat ellipses. Three were surprised by automatic filling. | Give the next action on marked paper, then describe the result where the player chooses its shape.                                                  |
| Two private walks ended with the edit discarded.                                           | Distinguish a test from world play and identify how to keep the changes.                                                                            |
| Four house moves were undone successfully, with an unexpected return to Build.             | Show what was undone and where the player is. Keep Redo available.                                                                                  |

These observations come from [the earlier run](world-play.md) and [its follow-up](first-choice.md). Keep separate routes where the outcome differs. Trying a movement should leave the original untouched. Applying an edit keeps the same resident. Saving as new starts placement of a second resident. Choosing a spot leaves the player in charge of the destination.

## Placement checks

The first unit check reproduced the rejection of a fish at its original water home. The next found that switching back from Fly could lose access to the previous swimming settings. The browser showed Apply changes where the player needed to choose a new home. After [FJ190](../../../../../docs/decisions/fjordfall/fj190.md), 27 relocation checks passed. In Chromium at tablet size the flight preview opened with Move here enabled. Confirming saved one flyer at height 4. The unit checks also covered moving away from the suggestion, cancelling, retrying, restoring a prior swim and undoing the move.

## Reviewing decisions on small screens

On a 320 × 568 swimmer edit the movement question and the workshop save were both highlighted. The candidate still had the old movement. On the placement path a browser check confirmed that Place here remained available too. [FJ191](../../../../../docs/decisions/fjordfall/fj191.md) keeps a single highlighted switch and names the other choice Cancel switch. After the decision the footer distinguishes This one from Place a copy. In the test with a Social swimmer, Undo must restore both its personality and rest schedule. A legal home may still use Apply changes.

[Make copies](../../../../../docs/decisions/fjordfall/fj192.md) names what Build will place. Repeat still loops motion. The searchable guide explains Choose spot once and uses Create 3D. My friends and the player guide point to Make a friend.

[Drawing and private tests](../../../../../docs/decisions/fjordfall/fj193.md) keep the existing controls. Direct drawing and starter art remain available. The shape preview names Openings when it fills enclosed areas. During a private walk the route back reads Back → Choose land → Move here if a move is needed. It stops at Apply changes for a legal home.

[Undo](../../../../../docs/decisions/fjordfall/fj194.md) identifies the reversed action and the return to Build. It makes no promise about saving. The regression checks distinguish a new placement, moving a resident and changing it in place.

## Independent review

The product and code reviewers checked all five changes and rechecked the fixes. A 900 × 500 advanced layout with pinned tools still exposed save actions during a switch. A new swim could change speed and turn Solid off without saying so. A grouped creation could be told to apply an edit that required ungrouping. A game world could announce a return from a placement confirmation it never displayed. Regression checks reproduced each case before correction. The pinned workshop, new swim warning, grouped trial and game Undo passed on their focused builds. Review also found old workshop wording in both player guides.

On the 568 and 844 pixel landscape checks the trial controls ended at 133.5 pixels and overlapped Tips at 114. With the message below the controls the bar ends at 86. The first Next label was too pale on mint. Six sizes now check its text colour against Make 3D and keep the text within the button. Those checks cover desktop, portrait, landscape and tablet plus 320 × 568 and 568 × 320.

The [13 short routes](../budgets.md) worked on Chromium with touch at 390 × 844 and 820 × 1180 on the integration builds. The phone used index-DZPXLYuC.js and the tablet used index-BtdMeqxB.js. Both started with a direct mark and undid it in one tap. Choosing a starter now goes via Ideas and Use starter before the measured Make 3D step. The edit and play checks used Choose spot, Place here, Edit creation, Discard edits as the exit label, and Play in world. These are scripted routes to known controls.

## What changed after the trial build

Keep all attempts on index-Crpx2lps.js. The two tablet players editing Pebble both saved the intended resident at height 4 without a placement correction. Both questioned the wing mounts. The gray support blended into the gray grid. The [wing change](../../../../../docs/decisions/fjordfall/fj195.md) uses the wing tint for each existing support. Both connections met the feather and the body in geometry checks. Replaying the same view showed the near support clearly, while the tail still partly hid the far one. The replay and the rechecked travel tests earn no additional attempt points.

On phone and tablet, two players left the machine editor via Back to draft. They reached private paper and missed their friend. [Name the friend on Play](../../../../../docs/decisions/fjordfall/fj196.md) keeps both exits because one continues drawing and the other returns to the world. The browser test failed on both the visible label and accessible name. With the cue in place, both layouts reached Pebble via Play and My companion.

A phone player selected the intended pine after Air and flew away. The home remained four metres above the tree. The [height cue](../../../../../docs/decisions/fjordfall/fj197.md) explains how to perch before confirmation. The browser check first found the four metres in the Height field without the message. On replay, the distance remained visible through Fly, lowering to zero cleared the warning and the saved flyer kept its perch. The existing Move case also passed. Compact views included 320 × 568 and 568 × 320.

Both the product reviewer and the separate code reviewer cleared the two changes. The combined build is index-DYuzA8xx.js.

The Collector chose Watch on unstriped Pebble #2 on phone. Striped #1 filled the view. Two isolated replays verified that Become fish continued with #2 and Edit fish selected #2's ID and artwork. The camera hid the subject. [Choose a clear shore angle](../../../../../docs/decisions/fjordfall/fj198.md) looks from the opposite side once on arrival when it is clear. The fixed frame had 411 red stripe pixels over the chosen fish before the change and zero after it. The product review could distinguish the fish even though their silhouettes still touched. Both sides blocked or insufficient water on the far side still use the original angle. All three portrait selection checks and 41 swimming and shore tests passed. The combined build with this change is index-TBmwqEhQ.js.

## Independent results

The [100 individual attempts](effortless-attempts.md) include every first run. Each explorer worked from screenshots. The attempt log specifies extra landmark views and identity cues. The results with these cues cannot certify the sentence-only challenge. All runs used index-Crpx2lps.js. Later changes, known routes and retries earn no points. First choice and save are separate prediction checks. Silent players did not answer prediction questions.

| Exercise           | Layout    | Complete | Missed tasks | First choice | Save  |
| ------------------ | --------- | -------- | ------------ | ------------ | ----- |
| Simplicity         | Desktop   | 10/10    | —            | 9/10         | 10/10 |
| Simplicity         | Phone     | 9/10     | 9            | 6/10         | 10/10 |
| Simplicity         | Landscape | 10/10    | —            | 8/10         | 10/10 |
| Simplicity         | Tablet    | 9/10     | 9            | 9/10         | 10/10 |
| Anything, Anywhere | Desktop   | 8/10     | 1, 6         | 10/10        | 10/10 |
| Anything, Anywhere | Phone     | 8/10     | 1, 2         | 9/10         | 9/10  |
| Anything, Anywhere | Landscape | 9/10     | 1            | 6/10         | 10/10 |
| Anything, Anywhere | Tablet    | 9/10     | 6            | 7/10         | 10/10 |
| No Instructions    | Phone     | 6/10     | 4, 5, 7, 8   | —            | —     |
| No Instructions    | Tablet    | 7/10     | 4, 7, 8      | —            | —     |

## What the scores mean

**Keep the freeze.** Simplicity reached the completion threshold on each layout, including every required task. First-choice predictions fell below nine on phone and landscape. Anything, Anywhere fell below nine on desktop and phone. The required hand-drawn fish near the rock missed on every layout except tablet. The required original shapes, Pebble edits and five-creation runs passed everywhere. These are single attempts per goal and layout. Small differences cannot rank devices.

- **Changing the right creation.** All eight Pebble edits changed the unstriped resident in place, kept the neighbour and private drawing, and accepted the first air position at height 4. That removes the four observed Air corrections in the earlier round. Switch to Fly and Move here remain separate decisions. The former accepts a change of movement and the latter saves a home. Added parts still surprised explorers.
- **What will this button do?** On both phone orientations, Choose spot was expected to open a map and Powers was expected to begin steering. The first opens a 3D view. The second starts an edit where Drive can be added. These players finished, but their first decisions were guesses. A future copy test could try “Place in 3D” and “Edit powers” at those two entry points. Check available space and existing steering first.
- **A visit or a home?** The desktop fish visited the rock and intentionally left its home 18.87 m away. The prompt asks to swim nearby while the scoring rule also requires a nearby home. Preserve Keep here as a deliberate choice. On phone no legal position at the chosen size and orientation came closer than 10.07 m. Quietly shrinking the fish or rounding into the target would hide the constraint. The landscape player modified a starter. The hand-drawing requirement still applies.
- **Reversing a change.** All four explicit bank walks returned to the original swimmer's home and settings. The second prompt omitted the bank. Two explorers chose the private test and undid the change. Their save predictions were right and neither took a live walk. Preserve the private test. The prompt difference matters when judging what the players wanted.
- **Undo and return.** Undo restored the original houses. All four explorers were still surprised to return to Build. The old placement confirmation would describe a move that had just been reversed. The new notice names the reversal and destination. Check whether people see it before adding another instruction.
- **Knowing which fish.** Both silent returning artists changed the striped fish and steered it. Their prompt gave no stripe clue and both synthetic fish were made minutes apart in one session. Scoring against the second fish makes both partials. This cannot establish how someone recognises yesterday's real artwork. By contrast, every player told which fish to choose selected correctly. The Collector's separate Watch failure was a camera problem.
- **Waiting safely.** Both delayed writes held the next drawing back. On tablet a retry started paper after the save. On phone the explorer stopped before seeing completion. Each reopen showed one placement. Avoid accepting a second drawing while the first write is uncertain. In both exploration runs a player also created a return pin before discovering Return home. The old destination guidance remained after returning.

The observer compared the stored records at finish and after an offline reopen across all 100 attempts. Differences were confined to Home views. That tests persistence of what was actually saved. It cannot establish that a player chose the result they intended.

Both adventurers resumed via Home and won at 3/3. Neither rotated nor exited after winning. Counting the full [original exercise](../effortless.md) makes both partial even though both achieved the spoken goal. A separate scripted test cannot supply missing unaided actions.

## Fresh checks of the changes

Four different explorers tried the affected goals on index-TBmwqEhQ.js. Keep these outside the scored round.

- **Machine on phone and tablet.** Both predicted that Play Friend would return them to their friend. Both reached play with the same travelling companion and the conveyor moving a parcel. The saved world matched the original eight objects. On phone Undo removed the machine during an unfinished switch and the explorer recovered it with Redo. On tablet Undo reversed Bounce directly.
- **Bird on phone.** The explorer corrected the west pine to the northwest pine, chose Fly and flew away at 10 km/h. The hand-drawn gull reopened in the leaves at 5.4, 9 with height zero. This route did not select Air first. The targeted browser test covers that specific height correction.
- **Collector on phone.** The explorer tried a copy of the striped fish and watched the other one. The plain fish was in front. Both originals matched. The explorer still found them difficult to distinguish where the silhouettes overlapped.

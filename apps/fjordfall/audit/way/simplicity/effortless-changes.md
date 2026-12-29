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

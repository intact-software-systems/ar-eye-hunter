# What did Back do after a break?

[Entry and history checklist](inventory.md#entry-and-history) · [Atlas](README.md#navigation-atlas)

**Original replay before repairs.** Two paths blocked a return to drawing on both layouts. Back alternated between 3D and placement after resuming. After saving a placement it could instead ask for a shape and leave the player in Build.

## Reproduce the two failures

Start at `/#studio` in a fresh world. Choose Try the trout → Make 3D → Bring into my world. Wait for Keep here. Creation 1 is still a preview. As a control, two taps on Back one stage reached Create 3D and then Draw without a break.

1. **Resume.** Reload at the preview. Browser Back showed Creation 1 in Create 3D with Shape, Paint, Parts, Moves and Bring into my world. The second Back showed the placement preview with Water, Air, Cancel and Keep here again. The third and fourth repeated those screens. Escape after reload and Back one stage after Home → Continue each repeated the same four steps. Cancel → Draw worked. The [stage history](../../src/controls/actions/use-creation-back.ts) began in Build after remount. The fallback to Create counted as a fresh visit from Build, making the preview the previous stage again.
2. **Save.** Instead tap Keep here. Wait for “Creation 1 lives here · Saved”. Tap Back one stage three times and use browser Back twice. Build stayed open with Move again, Undo placement and Edit tools. Each attempt showed “Draw a shape before making it 3D.” Back tried to revisit Create after placing had consumed the draft. The [mode handler](../../src/world/studio/creation-mode.ts) refused to create from empty paper. Back should skip that unavailable stage while keeping the saved trout.

| Browser Back after reload | First                                                                                                                                                          | Second                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phone                     | [3D editor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/390-1.jpg) | [Preview again](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/390-2.jpg) |
| Tablet                    | [3D editor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/820-1.jpg) | [Preview again](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/820-2.jpg) |

## Entry checks

WebKit touch emulation at 390×844 and 820×1180, local preview bundle `index-B77paCRA.js`. Each trial used a disposable browser context with a previous Home document at `/?prior` and a distinct `?trial=` query on the next document. The table shows only the fragment unless the document changed. Both layouts agreed. Focus returned to the document body unless a control is named. Each browser Back was followed by a 220 ms settling interval. These scripted observations cannot establish physical gesture behavior.

| Starting state                                                                                         | First browser Back                                    | Second browser Back                                             |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------------- |
| Clean `#studio`, blank Draw                                                                            | Home, no fragment, Start drawing                      | Previous document `/?prior`, Home                               |
| Reload pending at `#studio`, or Home → Continue                                                        | Creation 1 in Create 3D, `#studio`                    | Place Creation 1, `#studio`                                     |
| Change pending URL to `#studio/other` in the same document, then reload                                | Home, Continue offers placement, `#studio/other`      | Home still offers placement, `#studio`                          |
| Hold the [world write](../../../../tests/playwright/fjordfall/studio-controls.ts) during Keep here     | Saving copy, Creation 1, `#studio`                    | Same saving state, `#studio`                                    |
| Try the trout → Home → Choose world → Worlds → Archipelago → Edit world → header Draw                  | Home, Continue offers Archipelago · Draw, no fragment | Same Home, URL now `#studio`. Reload opened Draw                |
| From Home, Choose world → Worlds → Design your world → My templates, focus on Close                    | Design, focus on My templates                         | Worlds, focus on Design your world. Both stayed at the Home URL |
| Uninterrupted placement → More tools → Advanced, focus Height (m), then two consecutive Escape presses | Create 3D, Creation 1, `#studio`                      | Draw with Pencil, Brush, Fill and Eraser, `#studio`             |

The held write completed once released. Export showed one object. Repeating without export still left Build visible after three browser Backs, one visible Back and two more browser Backs. This isolates the failed exit from the save delay and export dialog.

The rapid Escape pair folded Advanced and More tools, returning focus to More tools before the two browser Backs. Two separate Escape presses from My templates restored the same launchers as browser Back.

## Home and its address

The world switch exposed a separate mismatch. To reproduce on either size, open `/#studio`, tap Home, then use browser Back. Home stayed on screen while the address changed from `/` to `/#studio`. Reload opened Draw unexpectedly. Starting at `/` and tapping Start drawing before the same steps had the same result. No world change or edits were required. Entering and leaving Draw twice added another history entry. This differs from using browser Back directly on paper, which consumed the editor's history entry before showing Home.

## Placement repair replay

An independent pass on `index-JvU2-cdk.js` repeated seven paths at each WebKit size. The [placement regression tests](../../../../tests/playwright/fjordfall/placement-back.spec.ts) exercise the same state transitions. Only visit history changed. No saved world or drawing format changed.

- **Pending** — Browser Back after reload, Escape after reload and visible Back after Home → Continue each reached Create 3D on the first step and Draw on the second. The rapid Escape pair followed by two browser Backs also reached Draw. In all four cases, tapping Build restored Creation 1 with Keep here available.
- **Saved** — After an ordinary Keep here, one visible Back reached fresh paper with Draw mine available. During a held write, two browser Backs stayed on Saving copy. After release and the Saved confirmation, one browser Back reached fresh paper. Exporting from paper showed exactly one object in each of the four worlds across the two sizes. No one needed to redraw the trout or undo its placement.
- **Home** — The separate Home address mismatch still reproduced on this placement build at both sizes. The placement checks do not certify a fix to Home navigation.

## Keeping Home on reload

The shortest failure was a direct visit to `#studio`, then Home and browser Back. The editor address reappeared behind Home. Reload opened Draw. Starting from the main menu and choosing Start drawing had the same result.

Home now clears the stale editor fragment on browser traversal while preserving the query. An initial correction still took extra Back actions to leave after repeated Continue visits. Reusing the editor entry removed the surplus steps. The [Home regression tests](../../../../tests/playwright/fjordfall/home-button.spec.ts) compare paper across navigation and reach a prior page. Fourteen focused checks passed on two engines including nested world choices. A separate reload replay recovered one swimmer and one painted cell.

This address correction does not implement dialog dismissal. From Home, browser Back with My library open could still leave the document or traverse the editor marker without closing the dialog. The visible Close control remains available.

## The fourth drawing after Redo

The phone sweep stopped at Draw mine in the fish, bird and house journey. Build still showed the previous world, a Saved label and the alert “Finish saving this world before switching drawings.” This is different from the placement Back loop. The player had already tapped Draw another.

Holding a Redo write exposed an enabled button on the old build even while the action would refuse. A failed Redo also left it enabled. Build now uses the same world readiness check as Play and waits for any placement in progress. Save failure leaves Retry in charge. The player still chooses when to start another drawing after recovery.

The [two new regressions](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) cover release and retry. An independent touch check at 390 and 820 verified that the button enabled automatically after each successful write. The new sheet exported zero painted cells and one retained object. Both the standard and compact three-creation journeys reached the fourth drawing and reopened offline on both engines.

## Closing Home panels one at a time

On a fresh visit, browser Back left the document with My library, Settings, Play together, My explorer or Choose world open. After editing, Back could leave both Living gallery and My library open. The next Back exited. We reproduced all six failures and a separate extra step after using Close or Escape.

The [dialog handler](../../src/controls/actions/dialog-back.ts) now shares one browser history entry with the editor. Back leaves the gallery for the same library and the library for Home. In the chooser it unwinds My templates, Design and the chooser in turn. The dedicated Back to featured action switches lists. Close and Escape return focus to the launcher. Close with a missing marker stays in the app. No extra action is required to reopen a panel.

The [browser regression](../../../../tests/playwright/fjordfall/home-panel-back.spec.ts) uses a real prior document and checks the URL and focused element. Thirty checks passed, then 22 after the missing-marker guard. Independent compact WebKit runs repeated Close, Escape and reopen, recovered Dive through Continue and verified the entire world export after trying a copy. Double Close stayed on Home and Blank world entered the studio.

**Remaining exception.** Reload with a Home panel open returns to Home. Browser Back can take an extra step to leave. Do not navigate to a previous document automatically on startup. No loss of work or growing stack was seen in those checks. Physical edge swipes remain unverified.

### Counting the extra step

At b3d04d851f we used a real prior document on both WebKit phone and Chromium tablet. Reloading plain Home and going Back returned to that document in one step. With My library or Settings open, reload closed the panel but retained the editor history entry. The first Back stayed on Home. The second reached the prior document. Opening and reloading a panel three times did not grow the stack. Four control cases passed. Eight expectations of exiting in one step failed and all eight reached the prior page on the second step.

Keep the extra step in this case. Automatically going back at startup risks leaving the game without a tap. Restoring the library on startup could expose private drawings. This exception concerns leaving the document after reload. A panel still open in the live game should dismiss on Back.

## Browser Back during Play

In the original Play tests, Invite Pip and the actions for a 48-character name stayed open on browser Back. This happened on both engines as the first dismissal and after earlier exits. The visible buttons and Escape worked. Back consumed the editor history entry, leaving the open panel behind. Six focused regressions covering these panels, a nested label and a steering interruption failed before repair.

The [history listener](../../src/controls/actions/dialog-back.ts) now handles solo Play and editing. Back from a nested action label leaves its parent menu in view. Back in a panel returns to the game. Back in ordinary Play goes Home. Continue restores the live ride. A pending placement keeps its save protection. Shared rooms retain their departure controls.

Six focused checks passed after the change. Twelve independent dismissal checks and two address checks passed. [Invite Pip](../../../../tests/playwright/fjordfall/little-village.spec.ts) reopened without a destination selected. A repeat expected focus after a pointer click and failed in WebKit. Pointer activation there did not focus the launcher even with the visible Back button. The regression now checks focus after keyboard activation and the independent pointer runs check dismissal and reopening. A separate Photo mode test returned to Play menu first, then Dive.

## Back from a temporary copy

Browser Back also left the player in Try it or Try a copy. The first correction restored the card but lost focus on the next return from My library. The [regression](../../../../tests/playwright/fjordfall/home-panel-back.spec.ts) now follows both callers all the way to the preceding document. A trial ends without keeping changes. When the library is shown again, the launcher regains focus before the dialog opens so that closing the dialog has a return target.

An independent run saved a Blue trout, tried a copy and restarted it. Both visible Back and browser Back returned to the same card on [phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/trial-phone.png) and [tablet](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/trial-tablet.png). The next Back restored My library on Home. One more reached the previous document. Reopening the draft and comparing exports confirmed the private world was identical in all four runs.

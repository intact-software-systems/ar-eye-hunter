# Following the missed steps

[Original run](results.md) · [First attempts](challenge.md) · [Second attempts](repeat.md)

## A companion house before reload

The tablet project ran this case at 390 × 844 in Chromium. The check earned a shell, decorated a companion home and reloaded offline almost immediately after pressing Save home. In the failure recording, the last pre-reload image showed Welcome home and **Saving…** at the same time. The next visit did not offer Welcome home.

Holding the write made the difference visible. [Decorate house and Welcome home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/pending.png) can be used while the change is pending. Neither proves persistence. The [settled profile](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/settled.png) says Flying with you and re-enables travel. The app made no claim the change had finished. Reload during a pending write can still lose the new decoration.

Two of four repeats failed before the correction. The [offline check](../../../../tests/playwright/fjordfall/companion-shell.spec.ts) now waits for the visible settled movement state, Welcome home and no save alert before the deliberate reload. All four Chromium repeats passed. The check still requires the shell, trick and welcome after reload. This corrects test timing and leaves gameplay unchanged.

## Fine curves

The WebKit sweep had Fine curves switched off but did not reproduce the original canvas image byte for byte within five seconds. There was no retained comparison image for that failure.

On the original replay build the unchanged [comparison](../../../../tests/playwright/fjordfall/fine-curves.spec.ts) passed eight serial repeats, fifteen repeats across five workers and two repeats alongside the four neighbouring cases. In each of the fifteen captured sets the enabled view was distinct and the restored image matched the original byte for byte. Keep the strict comparison. The original mismatch remains unexplained.

## Drawing while steering

Place a swimmer, steer away, then choose Keep here. Use the top Draw action before the save completes. On WebKit at 390 × 844 and 820 × 1180 the button was enabled while saving. It was also enabled when either the world or workspace write failed. [Pressing it added a refusal](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/steer-390failedafter.jpg). This action is separate from Draw another beneath the placement confirmation.

The Play toolbar now waits for a [world write](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/postdraw-820heldbefore.jpg) or a [successful retry](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/postdraw-390failedbefore.jpg). An ordinary draft write can still accept one tap and open paper when it settles. The [regression tests](../../../../tests/playwright/fjordfall/keep-home.spec.ts) reproduced all three refusals before the fix. The corrected flows exported one swimmer with its new heading. After drawing, Resume play returns to walking. Become fish restores Dive. Home → Continue during a live ride keeps steering directly.

Eighteen checks passed across both sizes including the original home controls and fresh paper. Two additional single-tap checks waited for a held draft and restored it through Resume drawing. Independent touch repeats confirmed Draw was disabled during the world write and a failed write at both widths.

## Two more first attempts

Two fresh agents used the [original prompts](../../../../plans/active/fjordfall-find-your-way.md#phase-2--the-no-instructions-challenge) and only the visible interface on build a5fd66fe7c. The tasks were selected because they had stalled earlier. Keep these two attempts separate from the seven-attempt rounds. These are agent observations without human participants. Timings include screenshot and tool delay.

### Inventor · WebKit tablet

**Partial in 21 taps over 119 seconds** at 820 × 1180. The first surprise was that [Build had zero objects](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-4.jpg) after choosing the starter trout on paper. Create 3D → Parts → [Combine](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-7.jpg) led to a kit wing. The explorer expected a pair on the flanks. [One wing appeared at the nose and one at the tail](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-9.jpg). After attaching and undoing that pair the explorer chose [Front for one wing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-15.jpg). The Interact hint helped them [swing it in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-19.jpg). The kit piece and [original trout](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/maker-23.jpg) were still available. This demonstrates recovery. The player did not combine two personal drawings.

### Playful explorer · Chromium phone

**Partial in nine taps and three holds over 95 seconds.** Play → Discovery trails → Carry water in The Mountain Workshop. The explorer rotated from 390 × 844 to [844 × 390](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-007.jpg), walked partway, went [Home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-009.jpg), left the page and reopened it. First surprise was that [Continue changed from Play to Build](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-011.jpg). The player saw [the editor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-013.jpg). Play then [started at the beginning](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-014.jpg). Holding the stick carried the bucket to the wheel. The explorer [dropped the bucket](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trail-017.jpg) and saw the wheel turn. They rotated back and looked in Tips and the Play menu for a finish signal. The trail uses the wheel itself to show success. The player could not tell whether the task was complete. This route did not test the Rescue pedal.

## Which side will get the wing?

Pair wings reflects the part across the picture, so it attaches to the left and right edges. Front means the painted side. We kept that geometry. The [revised hint](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/paired-320.png) states both consequences before attachment. Other usable single snaps say Fits instead of showing several ticks that look selected. A blocked pair still has its own alert.

The first correction clipped the controls while editing a placed drawing. Reserving room for the hint only when pairing is available keeps [Attach part and the original reminder](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/editing-480.png) in view even at 480 × 320. Twenty [attachment](../../../../tests/playwright/fjordfall/attachment-fit.spec.ts) and [creature fit](../../../../tests/playwright/fjordfall/fit-creature.spec.ts) checks passed. Independent WebKit review found no overflow on either Right or Front at 320 × 568, 568 × 320 and 480 × 320. The new wording has not had an unaided retest.

## After a fresh visit

The [discovery trail regression](../../../../tests/playwright/fjordfall/discovery-trails.spec.ts) first failed on both engines. Both cards led back to Build. We kept Continue for the saved workspace. In an idle Build with placed objects and a drawing cover, the current recent card now offers **Play from start**. This launches at the starting point. It makes no promise to remember where you walked after closing the page.

[Compact portrait](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/fc-workshop-webkit320.jpg) and [landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/fc-workshop-chromium844.jpg) show both options. Three long project names can require scrolling in short landscape. Unfinished work, a selected object, games, challenges and chosen portrait or landmark covers retain their original routes. A failed save disables starting while Continue still allows recovery.

The explorer's route now has a test that walks away, checks the map changed, leaves the page, opens Build and then starts Play from Home. The starting coordinates returned and the exported world was identical. Twenty-two focused checks and twelve repeats passed. An independent WebKit check on a different one-object world confirmed that marking paper kept Build and a blank workspace offered Play. These checks did not establish whether the wheel communicates completion.

## Two drawings of my own

A separate WebKit tablet attempt at 820 × 1180 asked “Draw two different things yourself. Join them, make one part move, try it, then find the two drawings again.” This changes the prompt and omits correcting a mistake. Keep it separate from the seven original attempts.

The explorer finished in 240 seconds including tool waits on the earlier a5fd66fe7c build. They drew an orange hull and a blue sail. [Both were called Creation 1](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boat-12.jpg). Their thumbnails and folders differed. Editing a hull copy was blocked while the sail was active. Combine on the sail [showed another sail](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boat-14.jpg). The native picker was outside the capture. This is a limit of that trial, not evidence of a broken picker.

After another blocked edit the explorer opened a new world, edited a hull copy, [tested a hinged sail](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boat-23.jpg), attached it and chose Try it. Interact [tilted the sail](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boat-27.jpg). Home → My library showed [both separate drawings](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boat-28.jpg).

Combine now prefers a saved drawing that differs from the current object in solo play. The current item remains available for intentional copies. Comparing the complete saved object avoids excluding a different version by name alone. This changes the first preview. It leaves the earlier protection against replacing active work intact. We have no unaided timing after the change.

The [regression](../../../../tests/playwright/fjordfall/inventions.spec.ts) opens Combine from each saved drawing. It caught a trout previewing itself. After the change, [the boot offers the trout](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/boot-with-trout.png) and [the trout offers the boot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recheck/trout-with-boot.png). Choosing the same drawing still works. A copy with different metadata is a different object even if it looks identical.

## What counts as turning?

One later tablet repeat of the failed workspace save stopped steering as soon as Away from home appeared. The export had turned by 0.00413 radians. The check needed at least 0.005 to distinguish it from zero. Eight unchanged repeats passed. The [two steering journeys](../../../../tests/playwright/fjordfall/keep-home.spec.ts) now use the same 350 ms turn, followed by the visible cue. The heading and object count checks are unchanged. All twenty repeated checks passed.

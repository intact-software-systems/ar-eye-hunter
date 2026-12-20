# Find Your Way · What can we conclude?

**Keep new features frozen.** A player can now back out of a resumed placement, use a saved creation again and get another sheet after a delayed save. We have repeatable browser evidence. We still need physical phone and iPad observations to say whether a player will find those paths.

| Work | Evidence and decision |
| --- | --- |
| Baseline and map | [Calibrated start](README.md), [ten areas](coverage.md), [original sweep](sweep.md) and [44 comparisons](replay.md). The event sample is a search aid. The set of all meaningful transitions has no verified total. |
| Discovery | [First round](challenge.md) and [repeat](repeat.md) each had five visible completions out of seven agent attempts. Both repeat Creators found both originals. The Inventor still used a kit piece. The Playful explorer stalled on Gas. [Two more attempts](recheck.md#two-more-first-attempts) remained partial. The Playful explorer chose a different activity. |
| Escape and recovery | [Placement, Home and starting another drawing](history.md), [steering](travel.md), [failed saves](recovery.md) and [separate paper and Play](lost.md). Continue restores a live ride. Reload uses saved state. [FJ176](../../../../docs/decisions/fjordfall/fj176.md#fj176) records the rule. |
| Creating and playing | [All 13 measured target categories](budgets.md) met their scripted budgets on both WebKit layouts. [Movement](movement.md), [camera](fit.md) and [library choices](library.md) changed. [Paired visits](pair.md) preserved the placed drawings. These results do not measure first-time search effort. |
| Physical validation | [Session sheet](field.md). Zero first visits and zero later visits recorded on each family. No percentage or release approval can be inferred. |

## Browser evidence and its limits

The second sweep used five workers against a fixed production build through 6cad098ccf. It scheduled 2,172 checks across Chromium tablet and WebKit phone, with 2,156 passes, ten failures and six project exclusions. Some cases set their own viewport. Later changes were verified with focused checks. The full sweep did not run on the final revision.

| Failures | What the follow-up established |
| ---: | --- |
| 6 | Three models on two engines reproduced the [short landscape overlap](fit.md#the-landscape-movement-row). All six passed after the CSS correction. |
| 1 | [Draw another after Redo](history.md#the-fourth-drawing-after-redo) could refuse a tap. Delayed and failed saves now gate the action. Standard and compact offline journeys passed. |
| 1 | Rescue finished while the check was still waiting for the first step. Two of three WebKit repeats failed. Both recordings contained the expected text. One measured interval was 359 ms. The [test](../../../../tests/playwright/fjordfall/test-game.spec.ts) checks visibility every 50 ms with the same 18-second deadline, release and Reset checks. Five repeats passed both cases. Gameplay is unchanged. |
| 1 | Tablet Welcome home timed out in the companion shell journey. [The reload raced the save](recheck.md). Four repeats passed after checking visible completion first. |
| 1 | Phone Fine curves did not return a byte-identical screenshot within five seconds. [25 unchanged repeats](recheck.md) passed on the original build. The cause is unresolved. |

The exclusions covered two account runs, two desktop hint runs and two tablet runs of phone-specific cases. The [separate local server run](coverage.md#after-the-host-leaves) exercised accounts and shared rooms. Both desktop hint tests passed separately. The two phone-specific cases ran on the phone project.

## Release checks

All 144 adjacent Home, library, invitation, keyboard and chooser checks passed on WebKit and Chromium at phone width. That run preceded the last missing-marker guard. Another 22 focused checks passed with the guard on phone and tablet.

Another 130 phone and tablet checks passed before the final card refactor and Combine change. On the updated build all 62 Home, discovery trail, invention and Keep here checks passed. Both desktop hint cases passed. A local [guest offer](../../../../tests/playwright/fjordfall/multiplayer.spec.ts) passed through review and return, approval and leaving the room with both private worlds intact.

The [returning explorer](recheck.md#after-a-fresh-visit) now has a choice between the editor and starting Play. A [separate two-drawing attempt](recheck.md#two-drawings-of-my-own) completed with a detour. Combine now prefers another saved drawing when the first option exactly matches the current one. Neither change has been retested by a first-time player.

The production build including the Play history changes passed with a large-chunk warning. Desktop and phone each measured **1,979,329 gzip response bytes** on the first visit, 20,671 below the 2,000,000 limit. The app unit run passed 2,665 tests in 341 files. Test type checking, the separate Atlas type check and the scoped source style check passed.

## Play and trial recheck

The [current Atlas](current-routes.ts) now includes the [Play panel and private trial exits](history.md#browser-back-during-play). All 138 focused navigation checks passed on the updated build. Separate tests verified nested photo dismissal, keyboard and touch activation and equality of the original world on both returns from a library trial.

Nine of ten initial download and offline checks passed during parallel browser runs. Desktop Start drawing missed the 11-second deadline with a deliberately stalled installer. The failure snapshot already included the button. The [startup fallback](../../src/start.ts) waits up to eight seconds for installation. Keep the original deadline. Three unchanged desktop repeats passed in 9.6 to 9.9 seconds, followed by all ten checks with one worker and both desktop hint cases. The earlier timeout remains unexplained.

## Still open

- Verify physical Safari gestures, keyboard and assistive technology, native pickers, backgrounding mid-save and real network transitions. Browser Back after reloading an open Home panel can still take one extra step to exit. Resume may leave a moved fish partly out of view until Follow fish.
- Check whether fresh players can combine two of their own drawings, hold Gas, identify the gallery chooser and explain what they saved. Record them separately from the known-route measurements.
- Recheck the screenshot comparison and shared-session timing if they recur. Review all remaining [inventory questions](inventory.md) against the specific starting state. No blanket claim of exhaustiveness or usability sign-off.

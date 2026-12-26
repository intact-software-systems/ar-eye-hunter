# Find Your Way — Effortless Play

[Implementation evidence](../../apps/fjordfall/audit/way/effortless.md) · [Repeat results and remaining validation](../../apps/fjordfall/audit/way/repeat-play.md)

[Fjordfall](fjordfall.md) · [Find Your Way](fjordfall-find-your-way.md) · [Design decision FJ177](../../docs/decisions/fjordfall/fj177.md#fj177) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**Draw it. See it come alive. Put it where you want. Play with it. Make something else.**

A child draws a fish, tries a fin, changes their mind and puts the fish in water. They know when it lives there. They can swim with it, make a bird and find both again. If they open the wrong tool, they can leave it without worrying about their drawings.

Keep new features frozen under [FJ175](../../docs/decisions/fjordfall/fj175.md#fj175). Improve existing activities, preserve creative range, private work, offline use and accessibility. Keep the editor usable without an account. No new modes, progression, analytics, onboarding tour or replacement navigation system. Physical testing is deferred to phase 9. It still governs release of the freeze.

## Why this pass

All [13 sampled interaction budgets](../../apps/fjordfall/audit/way/budgets.md) were met on both layouts. [First](../../apps/fjordfall/audit/way/challenge.md) and [repeat](../../apps/fjordfall/audit/way/repeat.md) agent rounds each reached five of seven visible goals. Neither result measures children's success. A known one-tap path can still take a minute to find.

Start with the gap between what a player expects and what happens. These examples guide the order of work.

| Captured moment                                                                                                                                                              | Question to settle                                                   | Recommended direction                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [After placement](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-saved.jpg)     | Why choose between Draw, Draw another, Create 3D and Edit tools now? | Confirm the resident, then offer Play and Draw another.                                            |
| [Fresh paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-another.jpg)       | Does Draw mine look like a required step?                            | Accept the first stroke immediately. Group optional starters under Ideas.                          |
| [One saved drawing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/history/trial-phone.png) | Which action affects my original?                                    | Lead with its picture, location and the safest likely action.                                      |
| [Two original drawings](../../apps/fjordfall/audit/way/recheck.md#two-drawings-of-my-own)                                                                                    | Can I join the hull and sail without opening a new world?            | Preserve active work and make the other drawing recognisable. Recheck the revised Combine default. |

## Phase 0 · Measure discovery and recovery

**0A · Expanded No Instructions Challenge.** Run the following ten goals once per layout before changes, with a fresh independent explorer per attempt. Use disposable worlds on a production build. Give only the quoted goal and access to the running game. Keep the setup and scoring columns private from the explorer. No source, selectors, route hints, screenshots of the solution or coaching. Rotate task order and artwork. Record any in-game help. Keep prediction interviews separate from silent attempts.

| Explorer         | Prompt                                                                                                  | Setup and independent proof                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creator          | “Draw a fish, a bird and a house. Make them live together. Play with each and start another picture.”   | Clean world. Verify water, air and land, actual interaction, exactly three residents and an unfinished fourth picture after offline reopen.              |
| Explorer         | “Go somewhere new, find something interesting and get back to where you started.”                       | Start with a distinctive creation. Identify the destination and recover that creation and activity.                                                      |
| Inventor         | “Draw two different things yourself. Join them, make one part move, correct a mistake and try it.”      | Empty collection. Confirm movement, correction and both originals. A kit part is partial.                                                                |
| Returning Artist | “Find the creature you made yesterday, change its colour and play with it again.”                       | Prepared returning world with similar residents. Confirm the intended resident changed once and can be controlled. Record a simulated return separately. |
| Collector        | “Find both of your similar pictures. Try one without changing it, then visit the other where it lives.” | Same-name drawings, versions and placements. Compare original exports and destination identity.                                                          |
| Mistake Maker    | “Explore a tool you have never used, change your mind and carry on with your picture.”                  | Layered draft. Check the picture, selection, tool and next successful stroke.                                                                            |
| Adventurer       | “Start a rescue, take a break, come back and finish it.”                                                | Include vehicle control, a Home interruption and rotation. Verify progress, completion and exit.                                                         |
| Impatient Player | “Get your creation into the world quickly and begin another while the first is saving.”                 | Delay a write safely. Record retries and check for duplicates, false success and lost work.                                                              |
| Minimal Reader   | “Use the pictures as much as you can to make something fly and bring it back.”                          | Fresh session. Record where reading or help was needed. Verify flight and safe return. This cannot establish literacy or accessibility outcomes.         |
| Offline Player   | “Without a connection, create something, leave, come back and change it.”                               | Previously installed build, disconnected before launch. Verify the change after a second offline reopen.                                                 |

**0B · Wrong Turn Challenge.** A different tester takes each detour on both layouts. Capture the starting screen, subject, world, save state and expected exit first. Repeat from each caller that changes the result. Compare the recovered creation and exported world with an untouched copy. Score before helping.

| Detour to induce                                                                                     | Expected recovery                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pick the wrong movement or destination, open an unfamiliar tool, back out of nested settings         | One level per dismissal, same draft, angle and tool underneath.                                                                                                  |
| Double-tap placement, drag instead of tapping, touch an unavailable object                           | One intentional result at most. Preview stays adjustable. Explain a refusal near its cause.                                                                      |
| Begin another drawing mid-save, open the library during placement, switch objects or worlds mid-edit | Preserve both works. Wait safely or offer a direct route back to the unfinished step.                                                                            |
| Interrupt a write, fail a retry, reconnect after another tab changed the world                       | Keep the last good save, distinguish pending from saved and protect the newer work.                                                                              |
| Rotate while drawing or driving, go Home mid-adventure, switch Play and Edit rapidly                 | Preserve the correct subject, progress and viewpoint. Release held inputs.                                                                                       |
| Use repeated Back, Close, Cancel, Escape and browser Back through a panel, trial and library         | Restore the exact caller and focus. Leave only when intended. Include the [reload exception](../../apps/fjordfall/audit/way/history.md#counting-the-extra-step). |
| Move a swimmer, resume, switch worlds and return                                                     | Verify identity and location. Make finding the moved swimmer obvious without silently moving the player.                                                         |

For both challenges begin at 390 × 844 and 820 × 1180. Cross-check touch behaviour in WebKit and Chromium. Replay failures at 320 × 568, short landscape and tablet split widths. Record build, engine, actual dimensions, orientation, input, motion, text size, connection and starting state. Use visible controls. Keep inspection of saved data separate from exploration.

Stop at two minutes without progress, three identical unsuccessful loops, a request to stop or risk to work. Record success, partial, assisted, blocked and failed separately. Keep every assigned attempt in the report. A missed save believed successful is a failure. Mark harness limitations explicitly and rerun with capable input. Never infer an interaction from a screenshot alone.

Publish the first surprise, wrong choices, predicted and actual destination, taps, holds, scrolls, decisions, assistance, backtracking, recovery actions and final proof. Time from interactive readiness to the first action advancing the goal. Keep load, tool delay, creative time and total elapsed time separate. Report missing timings as unknown. Compare medians, worst cases and denominators by task and layout where observations permit. Do not infer first-action times from earlier totals.

Update the [Navigation Atlas](../../apps/fjordfall/audit/way/README.md#navigation-atlas) with paired captures, caller, result, exit, save outcome, owner and test. Preserve the historical baseline. Rank losses, unintended sharing and duplicates first, then traps and wrong returns, repeated confusion and finally polish. Select the next two slices from that evidence.

## Phase 1 · One obvious next step

- **1A · Establish intent.** Review each screen in the [ten interface families](fjordfall-find-your-way.md#required-coverage). Name its subject, main task, most likely next action and safe exit. Identify actions that look interchangeable but have different consequences.
- **1B · Set the hierarchy.** Give one action visual priority, or two at a genuine fork. Keep contextual adjustments nearby, specialist options folded and global exits stable. Give every displaced capability a labelled route.
- **1C · Verify the choice.** Compare the first tap on busy screens before and after. Reject a shorter layout if players search longer, lose a safety check or cannot find an existing tool.

## Phase 2 · Drawing, 3D and placement

- **2A · Start on paper.** Make the first stroke obvious. Keep favourite tools and colours within reach. Let starter choices recede after drawing begins and return through Ideas.
- **2B · Shape the model.** Give the object the available space. Separate orbit from painting and shaping. Show the active part and tool. Keep precise settings one or two actions away. Cancel restores the prior model and panel.
- **2C · Place with confidence.** Show the chosen destination and a live adjustable preview. Explain invalid spots locally. Swimming must lead visibly to water. Keep here commits once. Show saving, failure, retry and confirmed placement distinctly.
- **2D · Play or draw again.** Lead with Play and Draw another. Keep Move, Edit and Undo reachable. Remove redundant choices only after checking their effects. Replay [fish, bird and house](../../tests/playwright/fjordfall/draw-play-repeat.spec.ts), including one edit, undo, fourth drawing and offline reload.

## Phase 3 · My creations and saved work

- **3A · Recognise the original.** Lead with thumbnail, name and world. Distinguish similar names visually. Show a location for one resident, a chooser for several and a placement action for unplaced work.
- **3B · Simplify the card.** Prioritise finding a resident or placing a drawing. Keep editing explicit about its target. Group trials, copying, versions, turntable, sharing, export and deletion by purpose. Preserve privacy and destructive confirmations.
- **3C · Protect unfinished work.** Explain why switching is blocked and offer a direct return. Offer save-and-switch only where success is verifiable. Failed saves stay recoverable in context. Recheck two original drawings, gallery selection and recovery after a cancelled trial.

## Phase 4 · Predictable returns

- **4A · Preserve context.** Check creation, activity, camera, tool, scroll position and focus across editing, trials, travel, companions, adventures and Home. Distinguish live Continue from reopening stored work under [FJ176](../../docs/decisions/fjordfall/fj176.md#fj176).
- **4B · Keep the subject visible.** Reproduce the [partly cropped swimmer](../../apps/fjordfall/audit/way/repeat.md#after-editing-a-swimmer). Prefer framing or a clear existing Follow action. Preserve the player's position when resuming. Verify Visit, Follow and steering independently.
- **4C · Recover through interruption.** Compare touch and keyboard exits, repeated Back, rotation, reload, offline return and failed saves. One dismissal must consume one layer without committing a trial.

## Phase 5 · Let play explain itself

- **5A · Make gestures readable.** Retest sustained Gas, steering and movement selection with unfamiliar drawings. Show immediate response during a hold and clear release feedback.
- **5B · Preview consequences.** Make attachment side, pair versus single, pivot and selected part apparent before committing. Recheck Undo and Redo during assembly and testing.
- **5C · Show the outcome.** Use existing world feedback for a successful placement, companion interaction and turning water wheel. Distinguish free exploration from a completed mission. Verify that explorers can explain what happened without searching menus.

## Phase 6 · Recover from mistakes

- **6A · Resolve refusals.** Replace dead-end messages with a safe next step near the affected control. Keep waiting, retrying, cancelling and returning distinct.
- **6B · Protect intent.** Check rapid taps, accidental drags, held input, two fingers and stale writes. Prevent duplicate effects and silent replacement. Preserve disabled-state explanations.
- **6C · Retest exits.** Replay every phase 0 detour and newly discovered loop from its original caller. Compare recovery cost and saved content. Keep purposeful confirmation where recovery would otherwise be unsafe.

## Phase 7 · A consistent interface

- **7A · Align controls.** Reuse the existing top bar, activity toolbar, contextual strip and confirmation treatment. Standardise verbs, spacing, icon meaning, selection and disabled states. Keep controls stable under the finger.
- **7B · Protect the centre.** Prefer bottom sheets on phones and side panels where width permits. Reserve blocking dialogs for consequential choices. Compare unobstructed canvas and world area in matched screenshots, including expanded tools.
- **7C · Check fit and access.** Verify 44 × 44 CSS pixel targets, ample spacing, long names, enlarged text, safe areas, keyboard order, accessible names, contrast, reduced motion and both hands. Include empty, loading, failed and offline states. Record physical-only checks separately.

## Phase 8 · Repeat and compare

- **8A · Repeat both challenges.** Use fresh explorers, equivalent starting states and unfamiliar artwork. Repeat all 20 first attempts and every wrong turn. Separate assisted retries from unaided results. Publish failures alongside wins.
- **8B · Reconcile the Atlas.** Account for each changed, merged or removed route and where its capabilities went. Review the slowest recovery and every unresolved high-risk transition. Keep sampled observations separate from verified exits.
- **8C · Protect strengths.** Recheck the original 13 budgets, saved worlds, private copies, shared-room departure, export, offline recovery, accessibility and the production build. Keep the first visit below 2,000,000 compressed response bytes using the [existing measurement](../../tests/playwright/fjordfall/first-visit.spec.ts). The [previous result](../../apps/fjordfall/audit/way/results.md) left 20,671 bytes of headroom.

### Engineering targets

| Measure             | Target for the repeat round                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| Unaided completion  | At least 9 of 10 agent goals on each layout. Investigate every miss.                              |
| First useful action | Under five seconds of active interaction on each measured core start. Report unknowns separately. |
| Wrong turns         | At most one per core journey. Zero unexplained context changes.                                   |
| Recovery            | Every detour recoverable. One action to leave an unwanted tool, one per nested level.             |
| Integrity           | Zero lost work, accidental duplicates, unintended sharing or false save confirmations.            |
| Clarity             | Zero unexplained disabled primary actions. No lost capability or repeated core confusion.         |

A strong aggregate cannot excuse an unsafe route. Any critical failure reopens the responsible slice. These are design targets for agent trials. Human acceptance remains separate.

## Phase 9 · Physical player validation, deferred

- **9A · First encounter.** Use the [anonymous field sheet](../../apps/fjordfall/audit/way/field.md) with five first-time players per family, phone and iPad. Obtain appropriate consent and guardian involvement. Use disposable work and keep only anonymous counts and recovery notes. Check actual gestures, software keyboards, assistive technology, backgrounding and native pickers.
- **9B · Later return.** Observe five later attempts per family to find, change, escape and resume. Report missing returns. Use fresh participants to evaluate repairs.
- **9C · Owner review.** Keep the [original release criteria](fjordfall-find-your-way.md#release-the-feature-freeze-only-when). Each family needs at least four of five unaided successes on each core task and five of five safe recoveries. Resolve critical and repeated core problems, account for all high-risk exits and review the evidence with the product owner. Without observations, leave this phase open and the freeze in force.

## How to deliver each slice

Only 0A and 0B are scheduled in detail now. Reassess the next pair after each result. Ask what a newcomer would expect to happen and how they would recover. Keep an already effective path when evidence supports it.

Capture the failure first. For a defect, write a failing test at the owning boundary, make the smallest correction and prove the visible outcome. Reuse existing controls and shared utilities. Remove displaced code and redundant checks. Require runtime evidence before proposing any platform change.

Have an independent agent exercise the journey, another assess it against the original player complaint and a separate reviewer inspect the PR. Assign confirmed findings to another agent for test-first repair. Repeat until clear. Publish decisions, rejected alternatives, before-and-after evidence, checks and outstanding risks on [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) at each meaningful slice. Keep the review tooling outside the shipped game.

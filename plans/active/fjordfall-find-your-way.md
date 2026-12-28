# Fjordfall · Find Your Way

[Original vision](fjordfall.md) · [Draw. Play. Repeat.](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-draw-play-repeat.md) · [The Quiet Interface](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-quiet-interface.md) · [Decision FJ175](../../docs/decisions/fjordfall/fj175.md#fj175) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I know where I am. I can predict what a tap will do. I can change my mind and get back to what I was making.**

A player tried the game on a phone and an iPad and still found destinations and return paths unpredictable. Take that report seriously. It tells us the experience needs work. It does not tell us which control failed or whether the same cause affects both devices.

**Freeze new game features until the usability exit criteria are met.** Spend this cycle on finding, removing and verifying friction. Preserve the creative range, existing worlds and drawings, offline play, privacy and accessibility. No new game modes, onboarding tour, account requirement, analytics or new navigation framework as a shortcut. The atlas is a review tool outside the game.

**Implementation evidence.** [Results](../../apps/fjordfall/audit/way/results.md) · [Navigation Atlas](../../apps/fjordfall/audit/way/README.md#navigation-atlas) · [Coverage and open questions](../../apps/fjordfall/audit/way/coverage.md) · [First attempts](../../apps/fjordfall/audit/way/challenge.md) · [Repeat attempts](../../apps/fjordfall/audit/way/repeat.md) · [Interaction budgets](../../apps/fjordfall/audit/way/budgets.md) · [Return rules](../../docs/decisions/fjordfall/fj176.md#fj176) · [Field trial](../../apps/fjordfall/audit/way/field.md)

The feature freeze remains active. Both rounds had five visible completions in seven agent attempts. The measured routes met the 13 target categories on both WebKit layouts. Those are separate results. No first-time player or later visit has been observed on physical hardware.

## What success feels like

A player draws a fish, tries a shape, changes their mind, puts it in the water and swims alongside it. They stop, draw a bird, then find both again. At any point they can explain what is temporary, what is saved and how to get back. They can do this with the tools closed, one hand on a phone or two hands on an iPad.

Use the [earlier navigation audit](../../apps/fjordfall/audit/navigation/README.md) and [Clarity Challenge evidence](../../apps/fjordfall/audit/quiet/README.md) to identify paths worth retesting. Reproduce on a fresh baseline. A scripted journey can prove that a route works once known. Only an unaided attempt can show how someone finds it.

## The navigation contract

Organise the review around four intentions. **Home** chooses a starting point. **Create** makes and refines a drawing. **World** arranges creations and builds places. **Play** experiences them. Test these terms against the player's language and existing Draw, Create 3D, Build and Edit routes before renaming anything. Keep the fewest destinations that explain the game. Do not add four permanent tabs by assumption.

| Control                | What the player can count on                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Back                   | Retrace one meaningful step to the actual caller. A nested tool closes first. No double exit or silent acceptance.                            |
| Close                  | Dismiss a temporary surface and restore the opener, focus and position. A dirty operation needs an explicit resolution.                       |
| Cancel                 | Abandon only this preview or operation, restoring its starting state. Earlier accepted edits survive.                                         |
| Done or a named action | Accept the stated edit once and return to the parent. Prefer a precise verb when the result changes location or saves work.                   |
| Undo and Redo          | Reverse or restore a creative change. Navigation alone leaves edit history intact.                                                            |
| Home                   | Reach the opening screen from Play or Edit with work recoverable. Respect an active confirmation or pending write. Resume the same context.   |
| Play and Edit          | Make the transition explicit. Preserve world, creation and relevant viewpoint. A trial must distinguish a temporary copy from a saved object. |

Use one clear primary action, a stable route back and a visible answer to “Where did my work go?” Keep ordinary navigation and feedback at the edges. Leave the drawing, placement target and player clear. Hide precision tools behind meaningful labels. Never hide the way out, a blocking error or the current save state. Confirm real loss, replacement, publication or leaving other people. Avoid asking twice for an ordinary reversible edit.

Trace what must survive each transition. Include the active world, draft and revision, selected object, tool and options, zoom, camera, scroll, keyboard focus, adventure progress, controlled character and unsaved changes. Specify intentional resets. For an external entry with no caller, provide a named safe destination. Respect browser and operating system navigation. Never trap history to simulate a Back button.

## Phase 0 · Freeze and measure

**0A · Establish the baseline.** Use the current production build and disposable local worlds. Record build, browser, viewport, orientation, input, text size, connectivity and starting state with each capture. Prepare clean, returning and interrupted sessions. Include an empty world, a populated world with similar creations, a draft and an occupied vehicle. Keep untouched copies for replay. Capture a normal start and a return from deep editing on phone and iPad before changing UI.

**0B · Calibrate the review.** Have two reviewers independently score the same fish journey and a deliberate wrong turn. Agree on where a transition starts and ends, what counts as a decision and when recovery succeeds. Compare intended, shortest working and actual routes. Publish the baseline method, disagreements and exclusions on the PR. Keep discovery participants separate from the reviewers who know the paths.

These are the first two implementation slices. The remaining slices specify outcomes. Select the next two from measured evidence each time. Complete the atlas and challenge baseline before committing to a redesign.

## Phase 1 · The Navigation Atlas

Produce an interactive, filterable map and a readable table of the same routes. A reviewer should be able to choose a screen, see how they got there, follow each exit and inspect paired screenshots. Filter by device, mode, origin, save state, severity and unverified paths. Use existing audit tooling where possible. Keep generated review material outside the shipped app.

**1A · Inventory the states.** Start at every real entry, including first visit, returning Home, resumed draft, opened file, invitation, offline launch and direct link. Reconcile the rendered controls with source owners, conditional UI and existing tests. Discover controls by touch, scroll, expansion, long press, keyboard and context. Include disabled actions and why they are disabled. Record unavailable prerequisites separately.

**1B · Follow the edges.** Walk every distinct action from each origin that changes its behaviour. Include the same destination entered from different callers, dismissal outside a panel, swipes, Escape, browser Back, system gestures, reload and repeat activation. Trace success, cancellation, refusal, pending and failure paths. Follow the return route all the way back. Verify saved claims by reopening the world.

**1C · Expose gaps.** Highlight dead ends, unexpected jumps, duplicate destinations, loops without exits, invisible prerequisites, conflicting labels and actions with different meanings. Count discovered, exercised, verified, blocked and untested states and transitions by surface and device. Reconcile unexplored controls until the inventory closes. Group equivalent variants only with a recorded reason and representative proof. Do not claim to exhaust every drawing, coordinate or possible sequence.

### Required coverage

| Area             | Include both entry and escape                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Arrival          | Home, continue, samples, worlds, switching, map, guide, settings, accessibility and first-run prompts                               |
| Making           | Blank paper, templates, layers, paint, selection, 2D to 3D, camera, shape, sculpt, parts, finishes, animation and advanced settings |
| Bringing to life | Abilities, previews, swimming, flight, driving, walking, crawling, transformations, companions, personality, tricks and homes       |
| Placement        | Destination, land, air, water, invalid or occupied spot, move, duplicate, confirm, undo, edit again and new drawing                 |
| Playing          | Explore, avatar and wardrobe, contextual actions, vehicles, controls, pause, photo mode, exit and resume                            |
| Adventures       | Rescue, The Lost Lighthouse, The Broken Bridge, goals, restart, finish, keep, replay, return and custom games                       |
| Building         | Terrain, structures, scenery, multiple drawings, inventions, joints, motors, cranes, delivery lines, switches and rules             |
| Personal work    | Library, collections, stories, album, gifts, import, export, copies, deletion, recovery and account choices                         |
| Shared worlds    | Host, guest, invitations, permissions, read-only state, join, leave, disconnect, reconnect and publication boundaries               |
| System states    | Empty, busy, unavailable, denied, full storage, conflict, failed save, stale data, offline, backgrounded and restored               |

For each edge record the visible starting cue, exact label or gesture, predicted outcome **before** acting, actual result, preserved state, return action, end state, taps, decisions, scrolls, time, wrong turns, evidence link and severity. Attach the source owner and nearest behavioural test after the independent attempt.

**Example to test, not a finding.** Open a map from a half-finished fish, select nothing and close it. Does the same fish reappear at the same angle with the same tool? Now open the same map during Rescue. Closing it should restore that adventure. A generic “map closes” assertion misses both return destinations.

Start tracing from [studio state](../../apps/fjordfall/src/world/studio.ts), [fresh paper](../../apps/fjordfall/src/world/studio/fresh-paper.ts), [placement](../../apps/fjordfall/src/world/placement/placement.tsx) and [Play controls](../../apps/fjordfall/src/controls/session/playback-bar.tsx). Reuse the [destination](../../tests/playwright/fjordfall/quiet-destinations.spec.ts), [world navigation](../../tests/playwright/fjordfall/world-navigation.spec.ts) and [repeat creation](../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) tests as cross-checks. Expand the inventory beyond those examples.

## Phase 2 · The No Instructions Challenge

**2A · Give goals only.** Fresh independent explorers receive the running app and one plain-language goal. No source, route map, selectors, walkthrough, button names, screenshots of the answer or coaching. Allow visible in-game help and record its use. Rotate task order and use clean sessions to avoid teaching later routes. Separate first attempts, retries and returning attempts.

| Explorer         | Prompt to give verbatim                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Creator          | “Make a fish that swims in the sea. Make a bird too. Show me both again.”                                 |
| Curious explorer | “Try changing the shape. Change your mind halfway through and keep drawing where you left off.”           |
| Playful explorer | “Try things in any order. Turn the screen around, leave halfway through and come back to finish.”         |
| Returning player | “Find yesterday’s creation, change its colour, move it and carry on with your adventure.”                 |
| Inventor         | “Join two drawings, make a part move, try it out, fix a mistake and find the original drawings.”          |
| Lost player      | “From here, get back to your game. Find your last creation. Start a different drawing without losing it.” |

**2B · Capture the first surprise.** Before a consequential tap, ask the explorer what they expect without suggesting an answer. Capture the first wrong turn, missed control, hesitation, scroll search, repeated tap, backtrack, request for help and eventual recovery. Keep silent task runs separate from prediction interviews. Verify actual results independently, including what survives reload. A mistaken belief that work was saved counts as a failure.

**2C · Rank the findings.** Stop a stuck attempt after two minutes without progress, three repeats of the same unsuccessful loop, a request to stop or any risk to real work. Mark assisted completion separately. Provide safe recovery after scoring. Publish anonymised counts, representative sequences, unanswered questions and the ranked backlog. Automated exploration and human observation have separate results.

| Priority | Meaning                                                                        | Treatment                                        |
| -------- | ------------------------------------------------------------------------------ | ------------------------------------------------ |
| P0       | Trapped, work lost, unintended sharing or no safe recovery                     | Block further rollout and reproduce safely first |
| P1       | Misleading destination, wrong save belief, inaccessible essential action       | Fix before convenience work                      |
| P2       | Avoidable steps, hidden prerequisite, repeated searching or oversized decision | Rank by frequency, reach and recovery cost       |
| P3       | Inconsistent terminology, location or interaction                              | Correct with the owning pattern                  |
| P4       | Spacing, alignment, animation or cosmetic distraction                          | Polish after verifying behaviour                 |

Raise severity when a layout issue hides an exit or makes a task impossible. A single failure on iPad stands on its own. Never average it away with desktop successes.

## Phase 3 · Never Get Lost

- **3A · Restore the caller.** Resolve the highest-risk wrong returns first. Verify one-level dismissal, repeated Back, Home and resume from deep tools, nested dialogs and adventure interruptions.
- **3B · Make exit verbs trustworthy.** Align Back, Done, Close, Cancel, Undo and confirmation wording. Recover focus and selection. Verify touch, keyboard and browser equivalents act once.
- **3C · Protect unfinished work.** Make a pending save, failed save, recoverable draft and completed placement distinguishable. Show a safe retry or return without overwriting a newer creation.

Pass when every audited state has a visible safe exit or a clearly explained temporary wait with recovery. A player must never have to reload to escape.

## Phase 4 · Fewer Decisions

- **4A · Shorten frequent journeys.** Remove redundant screens, repeated choices and confirmations without consequences. Bring the common action to the surface. Preserve purposeful safety checks.
- **4B · Simplify choices.** Group related actions by intent. Replace ambiguous verbs and technical terms with words that predict the result. Keep each capability discoverable through a labelled path.
- **4C · Compare routes.** Retest the slowest and most error-prone journeys. Reject a shortcut that hides a necessary decision, makes accidental taps likelier or increases search time.

### Interaction budgets

Count from the named starting state with default tools and valid prerequisites. Count each activation, including opening a menu. Report scrolling, gestures, creative work, waiting, decisions and recovery separately. Count an unexpected extra confirmation. Show both the shortest verified route and actual first-attempt distribution. Record justified exceptions alongside the risk they protect.

| Starting state → outcome                       | Target taps |
| ---------------------------------------------- | ----------: |
| Ordinary Play or Edit → Home                   |           1 |
| Home → paper ready for a first stroke          |           1 |
| Successful placement → blank paper             |           1 |
| Valid drawing → first 3D result                |           1 |
| Ready 3D creation → interactive placement      |           1 |
| Valid chosen spot → confirmed placement        |           1 |
| Selected creation → edit that creation         |         1–2 |
| Play → Edit or Edit → Play                     |           1 |
| Finished edit → resume previous play           |           1 |
| Reversible change → undo                       |           1 |
| Home → find a saved creation in the collection |         1–2 |
| Open unwanted tool → previous context          |           1 |
| Relevant task → advanced controls              |         1–2 |

## Phase 5 · Creating Without Friction

- **5A · Paper to model and back.** Preserve strokes, colours, layers and the original drawing through repeated refinement. Keep orbit, drawing and selection gestures distinct. Cancel a deep tool without abandoning the model.
- **5B · Put it where I mean.** Let the player inspect and adjust a spot, understand an invalid one and change destination without starting over. Choosing swimming must leave an understandable path to water. A preview and an object that lives here must be unmistakable.
- **5C · Draw, play, repeat.** Place a fish in water, a bird in the air and a house on land in one world. Play with each, change one, undo once and start a fourth drawing. Reopen offline. Verify exactly one of each intended creation, their chosen locations and the unfinished fourth drawing.

Pass when the player can say when each object became part of the world, find it again and start another without guidance.

## Phase 6 · Playing Without Friction

- **6A · Enter and leave play.** Check following, driving, flying, swimming, switching characters, camera, photo mode and pause. Exit a vehicle, resume an edit and recover the previous viewpoint without conflicting actions.
- **6B · Adventures.** Trace every start, interruption, hint, restart, loss, completion, replay and return. Distinguish keeping a result from replacing a world. Ensure mission and ordinary world actions never compete for the same tap.
- **6C · Companions and places.** Find a companion, teach a trick, visit its home and return. Separate returning a creation home from going to the opening screen. Check travel and saved relationships after reload.

## Phase 7 · Powerful When Needed

- **7A · Build and invent.** Follow a drawing into an assembly, through moving parts, rules and testing, then back to editing. Preserve the selected part and distinguish testing from changing the original.
- **7B · Personal collections.** Find, edit, copy, export and recover work. Show ownership, destination and the consequences of deletion. Cancel at the final step and verify the untouched original.
- **7C · Shared play and preferences.** Keep host, guest, local copy and public actions distinct. Verify what remains after leaving. Return from settings, help, world maps and advanced panels to the exact caller.

## Phase 8 · Made for Fingers

- **8A · Phone layouts.** Prioritise reachable actions, stable return controls and a clear centre. Test actual hit targets, including adjacent buttons, panel edges and controls revealed by scrolling. Aim for at least 44 × 44 CSS pixels per touch target.
- **8B · iPad layouts.** Use available width for side-by-side work where it improves visibility. Preserve selection between panes. Check whether tapping outside dismisses, commits or touches the world underneath. Exercise split view, resizing, hardware keyboard and touch together.
- **8C · Accessible interaction.** Verify larger text, contrast themes, reduced motion, handedness, screen reader names and order, visible focus and keyboard-only recovery. Offer a visible alternative to gestures. Check safe areas, software keyboard and different font metrics.

Run each touch family in portrait and landscape. Start with these representative CSS viewport sizes and record actual usable bounds. Include the sizes where layout changes, one step either side, and rotation **during** each high-risk operation.

| Family                           | Portrait sizes or desktop window                                |
| -------------------------------- | --------------------------------------------------------------- |
| Small, standard and large phones | 320 × 568, 390 × 844, 430 × 932, plus 480 × 320 short landscape |
| iPad mini, standard and large    | 744 × 1133, 820 × 1180, 1024 × 1366                             |
| Desktop                          | 1280 × 720 and 1440 × 900, windowed and full screen             |

Use WebKit and Chromium touch emulation, desktop mouse and keyboard, then physical Safari on phone and iPad. Capture matched before/after sequences with controls visible. Check hit testing and the resulting state as well as screenshots. Keep the frame, font, world and starting selection comparable.

## Phase 9 · Predictable Everywhere

- **9A · Interruptions.** Rotate with a drawer open, resize during placement, switch apps mid-edit, dismiss the keyboard, background during save and reload offline. Verify a single coherent result or an explicit recovery choice.
- **9B · Rapid input.** Double tap, alternate Back and Done, interrupt transitions, drag across controls and use two fingers. Check for double writes, click-through, stale actions and lost gestures.
- **9C · Failures and permissions.** Exercise storage denial, insufficient space, failed import, conflicting tabs, missing content, expired invitations and reconnects with disposable fixtures. No silent data loss, unsafe publication or dead end. Preserve the last good version.

## Phase 10 · The Final Usability Challenge

- **10A · Replay the atlas.** Compare the same routes and states with baseline evidence. Reconcile every new, removed or merged edge. Retest failure and return paths. Report remaining untested variants explicitly.
- **10B · Repeat blind exploration.** Use fresh explorers and unfamiliar artwork. Compare unaided success, first wrong turns, time to first useful action, taps, decisions, backtracking, assistance and recovery by device. Report counts and denominators, medians and worst cases. Keep failures in the report.
- **10C · Protect existing strengths.** Run affected app tests, production build and visible-control browser journeys. Recheck saved worlds, privacy, offline reload and cold first visit below 2,000,000 compressed response bytes under the existing measurement. Review paired capture sequences for new clutter or hidden capabilities.

## Phase 11 · Real Player Validation

- **11A · First encounter.** Start with five first-time players per device family, phone and iPad, including less experienced creators. Use consent and appropriate guardian involvement for younger players. Give the same core goals individually. Observe without pointing or teaching. Use disposable content. Retain only anonymous task counts, device class, first unexpected destination and recovery notes. No names, photos, recordings or personal artwork.
- **11B · Return visit.** On a later day ask the same players to find their work, change it, escape an unfamiliar tool and resume play. Record missing returns separately. Test fixes with fresh participants so learned routes cannot disguise discovery problems.
- **11C · Decide whether to lift the freeze.** Publish the evidence and remaining tradeoffs for each family. These small rounds identify problems and guide iteration. They cannot establish population-wide success. If observations are unavailable, leave field validation open.

### Release the feature freeze only when

1. All reachable interface families and meaningful transitions are accounted for. Every critical path and exit has been exercised on phone and iPad. No unresolved or untested high-risk path remains.
2. Zero open P0 or P1 findings. Resolve every P2 affecting core creation, play, escape or recovery, and any repeated P2 elsewhere. Document lower-priority tradeoffs and preserved capability routes.
3. Core journeys meet the budgets or have a reviewed safety exception. No unexplained changes of context, duplicate placements, inaccessible tools or ambiguous save results remain.
4. In the latest unaided round on **each** device family, at least four of five first-time players complete each core goal of making, placing, playing and starting again. All five can escape an unwanted tool and recover their work. Verify the later return with five observed attempts per family. Any critical failure reopens the affected slice regardless of totals.
5. Regression, accessibility, offline, privacy and size checks pass. Review the evidence with the product owner before resuming feature work. A passing automated suite alone cannot lift the freeze.

## How each implementation slice earns acceptance

Capture the failing journey before proposing the fix. Compare the shortest route with what an unfamiliar player actually chose. Identify the responsible UI or state owner. Reproduce defects with a failing behavioural test at the lowest reliable boundary. Retain a visible-control journey for the user outcome. Reuse shared patterns, remove superseded paths and avoid duplicate checks. A static suspicion alone cannot justify a platform change.

Have an independent agent exercise the slice, a second reviewer assess the whole experience against the original complaint and a separate reviewer inspect the PR. Have another agent reproduce and fix confirmed findings test-first. Repeat review until clear. Step back after every slice and ask **“How would I know to do that, and how would I get back?”**

Publish decisions, before/after sequences, test results, tradeoffs and unresolved questions on the same PR at each meaningful milestone. Keep the baseline available for comparison. If a change shortens the route but makes the outcome less predictable, restore the safer behaviour and revisit the design.

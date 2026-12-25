# Fjordfall · Anything, Anywhere

[Fjordfall vision](fjordfall.md) · [Effortless Play](fjordfall-find-your-way-effortless-play.md) · [Design decision FJ178](../../docs/decisions/fjordfall/fj178.md#fj178) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I can draw anything, decide what it does, put it where I want and change my mind later.**

Draw a purple squiggle. Round it out in 3D. Try swimming. Put it beside a particular rock in a lake and swim with it. Tomorrow, tap the same squiggle, add wings and fly away. The marks, name and history still belong to that one creation. A player should be able to discover the whole journey without knowing how Fjordfall classifies a fish.

This is a product plan for improving existing tools. The [feature freeze](../../docs/decisions/fjordfall/fj175.md#fj175) stays in force. Start with editable solo worlds, including offline play. Preserve existing shared, adventure and private-copy boundaries. Defer new powers, hybrid movement, new worlds, tutorials and progression. Physical phone and iPad validation remains a separate decision in phase 9.

## Implementation checkpoint

The solo changes are on [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181). The [latest full replay](../../apps/fjordfall/audit/anywhere/matrix.md) met the agent discovery target. Desktop, portrait phone, landscape phone and tablet each reached **10/10**, including all four required tasks. Earlier runs scored 14 and 25 out of 40. The latest round clarified the hidden house landmark and specified the bank for walking. [Focused diagnostics and repairs](../../apps/fjordfall/audit/anywhere/bank.md) are separate from the score. The physical and human checks remain open.

| Slices       | Evidence                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0A–0B        | [Challenge setup and replays](../../apps/fjordfall/audit/anywhere/README.md) and [40 baseline attempts](../../apps/fjordfall/audit/anywhere/baseline.md) |
| 1A–3B        | [Workshop, Powers, practice and switching](../../apps/fjordfall/audit/anywhere/workshop.md)                                                              |
| 3C–5C        | [Changing homes, terrain, preview, placement and play](../../apps/fjordfall/audit/anywhere/placement.md)                                                 |
| 6A–7C and 8B | [Selection, recovery, access and navigation budgets](../../apps/fjordfall/audit/anywhere/return.md)                                                      |
| 8A and 8C    | [40 fresh attempts](../../apps/fjordfall/audit/anywhere/repeat.md) and [targeted repairs](../../apps/fjordfall/audit/anywhere/recovery.md)               |

The repeat identifies two limits to the evidence. The cabin obscured the path in the house task. Separate trials used visible grass. A quick swim can start in safe water some distance from the intended landmark. Choosing a precise home and steering there after a quick launch need separate observations. Preserve the original misses. Phase 9 and the decision to lift the feature freeze remain deferred.

## Where the experience breaks

An adult player could draw and refine a model yet could not reliably find Swim, put it in water and change it afterwards. The [previous trials](../../apps/fjordfall/audit/way/repeat-play.md) measured eight of ten unaided agent goals on each layout even with all 13 scripted budgets met. Those scores belong to a different challenge. Measure this one from scratch.

| What the player expects               | What to investigate in the current game                                                                                                                                                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Swim sits beside Drive and Fly.       | [Abilities](../../apps/fjordfall/src/abilities/ability.ts) includes Float. [Bring to life](../../apps/fjordfall/src/swimming/workshop/swim-workshop.tsx) has a separate swimming route. Float keeps something on the surface. Swim gives it movement in water.                                                                       |
| I can teach a house to swim tomorrow. | [Life tools](../../apps/fjordfall/src/abilities/life-tools.tsx) gates some editing controls on existing swimming data. [Motion conflicts](../../apps/fjordfall/src/abilities/recipes/motion-conflict.ts) can send the player elsewhere to remove another setting.                                                                    |
| Pick a power, then pick a spot.       | [Quick moves](../../apps/fjordfall/src/swimming/quick-moves/propose-moves.ts) checks for a safe launch and can offer a different world. [Swimming release](../../apps/fjordfall/src/swimming/swim-release.tsx) has several endings. A failed launch should never hide the power itself.                                              |
| Editing changes the thing I tapped.   | Trace the original and its copies through [first swim](../../tests/playwright/fjordfall/first-swim.spec.ts), [two swimmers](../../tests/playwright/fjordfall/swimmer-identity.spec.ts) and [repeat creation](../../tests/playwright/fjordfall/draw-play-repeat.spec.ts). Check the visible result and the saved world independently. |

## The recommended experience

- **Create.** Paper → Make 3D → Shape, Paint, Parts or Powers → Place in world. Keep the model large and interactive. Put Back and the creation name at the top. Keep one primary next action by the lower edge. Draw and refine without choosing a template or movement first.
- **Choose.** Powers opens in one tap. Show Stay, Walk, Crawl, Swim, Fly, Drive and Float together with pictures and plain words. Mark the current choice. Separate extra effects such as glow, sound and bounce from movement. Keep animation, behaviour, fine settings and machine tools available by purpose. Test a change immediately with Try it.
- **Place.** Show the actual creation moving in the chosen world. Offer Land, Water, Air and Free, plus Rotate, Size, Powers and Undo. A suggested spot is a starting point. The player can point, drag or nudge to a different one. Preserve the exact chosen pose across a trip to Powers.
- **Play.** Place here commits once. Show a brief edge message such as “Bubbles lives here” when saved. Offer Play, Edit, Move and Draw another. Play starts the appropriate activity with that creation. No additional placement step.
- **Return.** Tap an owned creation to reveal its name and current movement with Play, Edit, Powers and Move. Put duplicate, export and delete under More with appropriate safeguards. Offer the same choices from the library for a specific placed creation. Show which world and which object when names repeat.

On phones use a compact edge tray with a stable heading, selected state and reachable dismissal. On larger screens use the same order in a side panel. Avoid covering the subject, centre-screen tool menus and surprise panel changes. Keep technical settings folded by default. A player who expands a tool should return to the same tool after a preview.

### What changes and what stays

| Situation                                       | Recommended outcome                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select Swim on paper turned into 3D             | Preview it immediately, even in a dry world. Keep the drawing private. No placement, world change or saved resident yet.                                                                                                                                    |
| Put an ordinary object in water                 | Keep the chosen point. Offer **Make it swim?** with Swim, Float and Keep as is where valid. Dismiss without changing movement. A boat and a fish should feel different.                                                                                     |
| Pick Swim before placement                      | Suggest Water. Show the swimming preview there without asking again. If already swimming, open its settings. Always show the current power.                                                                                                                 |
| A driving creation becomes a swimmer            | Show what switching will replace. Offer **Switch to Swim** and Back in place. Preserve compatible settings, art and parts. Restore the complete previous configuration on Undo. Never ask the player to hunt for a conflicting control.                     |
| A new movement needs another surface            | Preview movement and the new location together. Keep the old home and movement valid until both changes succeed. A walking fish may need the bank. Let the player choose it.                                                                                |
| Water is absent, shallow, occupied or too small | Explain the specific problem by the preview. Offer Find water, another spot, an explicit size adjustment or Choose world as appropriate. Never silently shrink, teleport, create a world or drop a power.                                                   |
| Edit a placed creation                          | Save changes to that resident. Preserve identity, name, artwork, compatible links and home unless explicitly moved. Creating the first resident leaves the paper original intact. Subsequent edits add no resident.                                         |
| Another world or a protected object is involved | Make world names and copy consequences explicit. Offer only supported moves. If only a separate copy is possible, label it Make a copy and leave the source untouched. Explain read-only and room limits.                                                   |
| Try, move, play or leave                        | Try it is temporary. Move previews a new home. Ordinary play leaves home alone. Keep here while steering deliberately changes it. Back unwinds one level. Cancel restores the last committed state and the caller. Undo reverses the last committed change. |

## The Anything, Anywhere Challenge

Run before changing the UI and again after integration. Give each explorer only the sentence in the middle column. Keep the scoring column, route names and reference screenshots hidden. Let the explorer decide when they are done. Observe where they expect to return and ask afterwards what they believe was saved.

| #  | Player prompt                                                                   | Independent pass evidence                                                                                                                       |
| -- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | Draw a fish and swim with it beside the big rock in this lake.                  | A hand-drawn fish starts in the named water by the rock. Steering works. Reopen finds one fish with the chosen home.                            |
| 2  | Draw a bird, put it in that tree and then fly away.                             | The bird starts at the chosen branch or safe perch. The same bird flies. Flying away leaves its home intact.                                    |
| 3  | Draw a house on the hillside, then move it beside the path.                     | One house at the second spot after reopen. No house left at the first spot.                                                                     |
| 4  | Draw a car, drive it, then make it float on the lake.                           | The same car rests on the surface with its artwork intact. The player understands what changed.                                                 |
| 5  | Draw a shape nobody has seen before. Make it swim here.                         | No template or fish features needed. Test an ordinary placed shape with no swim history as a second start.                                      |
| 6  | Give your swimming creature legs and take it for a walk. Then change your mind. | It walks on the chosen bank. Reversal restores the same swimmer, its settings and home.                                                         |
| 7  | Find yesterday’s creature. Repaint it and change how it moves.                  | Seed two similar residents and a private drawing. Only the requested resident changes. Reopen offline and compare all three.                    |
| 8  | Your creation landed in the wrong place. Put it exactly where you wanted.       | Recover both before and after committing. No forced restart, duplicate or snap back to a suggested point.                                       |
| 9  | Leave midway through making something, then come back and finish it.            | Interrupt during refinement and again during placement in separate attempts. Resume the right work, finish once and check the saved result.     |
| 10 | Make five different things here and play with each one.                         | Start the next drawing after each placement without losing earlier work. Five distinguishable residents remain in the same world after restart. |

### How to run and score it

- Run all ten tasks independently on desktop, portrait phone, landscape phone and iPad layouts. Use 1366 × 768, 390 × 844, 844 × 390 and 820 × 1180 CSS pixels as repeatable starting points. Record engine, input method and actual dimensions. Add 320 × 568, short landscape, split view and mid-gesture rotation as stress cases.
- Each round has **40 primary first attempts**. Keep a fresh explorer per task and layout, matched starting saves and unfamiliar drawings. Preselect a visible landmark and acceptable area for precise placement. For later visits use an explicitly labelled seeded save until a real return can be observed. Keep extra starts, assisted retries and scripted checks separate.
- Record success, partial or blocked, first intended tap, wrong turns, time to first useful action, action count, wait time, recovery steps and any mismatch between expected and saved state. Partial counts as a miss. Record a wrong turn when the player reaches an unintended tool, world, object or mode. Exclude creative strokes and deliberate exploration from navigation counts.
- Capture before, first confusion, recovery and offline reopen with synthetic art. Compare object count, identity, artwork, movement, position, direction, depth and unaffected neighbours. A screenshot of a moving model alone cannot establish persistence. Use anonymous notes only for human trials.
- Replay detours from each affected start. Try the wrong power, an occupied shore, a dry world, an accidental world change, Back inside Try it, Cancel after moving, double confirmation, rotation during steering, interrupted storage and retry offline. Preserve the original on failure and show exactly what remains unsaved.

### Targets for the repeat round

| Measure         | Required result                                                                                                                                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery       | At least 9/10 unaided goals **on each layout**. Tasks 1, 5, 7 and 10 must all pass. Investigate every miss.                                                                                                                                              |
| Reach           | Powers in one tap from the workshop or two from the world including selection. Swim in one tap inside Powers. Water in one tap inside placement. Count any extra prerequisite or scroll separately.                                                      |
| Recovery        | One action to leave an unwanted tool and one per nested level. No unexplained context switch. All deliberate detours recover safely.                                                                                                                     |
| Integrity       | Zero lost work, unrequested copies, silent power changes, wrong-object edits or false saved messages. Any one blocks acceptance.                                                                                                                         |
| Access and cost | Preserve the [13 navigation budgets](../../apps/fjordfall/audit/way/budgets.md), accessible 44 × 44 CSS pixel targets, offline play and a [first visit](../../tests/playwright/fjordfall/first-visit.spec.ts) below 2,000,000 compressed response bytes. |

## Phases and implementation slices

Start with 0A and 0B. Use their evidence to choose the next two slices. Later slices describe player outcomes and the proof each needs. Follow a single drawing from paper through a later edit at every checkpoint.

### Phase 0 · Establish the baseline

- **0A · Watch first attempts.** Prepare equivalent fresh, returning and five-creation starts. Run the 40 primary attempts above against the unchanged game. Publish the matrix including failures, screenshots and unknowns. Compare the fish made through 3D with the plain object already in the world.
- **0B · Trace the first wrong turn.** Reproduce each failure using visible controls. Follow the selected drawing through workshop, movement, placement, save and reopen. Identify the first missing action, misleading promise or wrong result. Extend the [navigation evidence](../../apps/fjordfall/audit/way/effortless.md) with the shortest successful recovery and a failing check for the highest-risk case.

### Phase 1 · One creation workshop

- **1A · One subject.** Make the selected creation and world unmistakable on entry from paper, Play, Build and the library. Prove that identical names cannot redirect an edit.
- **1B · One layout.** Organise Shape, Paint, Parts and Powers around the largest practical model view. Check both orientations with a long name and larger text. Keep placement and Back reachable.
- **1C · One way back.** Preserve camera, selected tool, draft and caller through previews. Verify the direct paper route and advanced tools still work.

### Phase 2 · Powers that stay visible

- **2A · Find movement.** Present every existing movement choice consistently for new and placed creations. Always show Swim and Float separately. Show the reason and a useful next action for any restriction.
- **2B · See the result.** Try each choice on the actual model without leaving the workshop. Use a temporary water preview when necessary. Cancel restores the exact draft.
- **2C · Keep the depth.** Group extra effects, movement settings, animation and machines under the task they support. Account for each previous control before retiring redundant entry points.

### Phase 3 · Change powers safely

- **3A · Switch in place.** Move between Stay, travel and swimming from the same picker. Exercise Drive → Swim and Swim → Walk with and without existing motion settings.
- **3B · Preserve the creation.** Carry compatible effects, authored parts, appearance and relationships forward. Explain conflicts before replacing anything. Back and Undo restore the previous configuration.
- **3C · Change a placed object.** If a new home is needed, keep the original untouched while choosing it. Verify failed save, retry, cancellation and offline reopen with two residents.

### Phase 4 · Put it exactly there

- **4A · Choose a surface.** Offer Land, Water, Air and Free directly. Keep valid placement boundaries in Free. Preserve world choice when switching surfaces or visiting Powers.
- **4B · Point and adjust.** Preview motion, depth, contact and direction in context. Separate camera gestures from moving the object. Support precise nudges, rotation, height and size without requiring a drag.
- **4C · Water first.** Prove both orders, Swim then Water and Water then Swim. Test a plain squiggle, a fish, a boat and an existing car. Find water must leave the final point under player control.
- **4D · Recover locally.** Show why a point is invalid and offer a nearby safe alternative. Test dry worlds, obstacles, steep land and oversized art. No automatic move to another world.

### Phase 5 · Know when it is home

- **5A · One commitment.** Use Place here for first placement and Move here for relocation. Keep previews visibly distinct from residents. Repeated taps and interrupted saves must yield at most one change.
- **5B · Play immediately.** Confirm the named creation and offer Play, Edit, Move and Draw another together. Follow or control that exact resident, even beside lookalikes.
- **5C · Keep going.** Preserve home while roaming, retain [Keep here](../../docs/decisions/fjordfall/fj173.md#fj173) for deliberate changes and verify five consecutive creations without resetting the world.

### Phase 6 · Edit whatever I tap

- **6A · Select deliberately.** Distinguish tap, camera drag and steering. Give overlapping objects a clear choice and retain a keyboard and library alternative.
- **6B · Same powers everywhere.** Open Powers directly from the selection. Repaint, reshape or change movement with the same tools as a new draft. Apply to that one resident and return to the same view.
- **6C · Protect originals.** Keep Make a copy explicit. Exercise a private original, linked parts, visitors and restricted shared sessions. Show what is editable before changing context.

### Phase 7 · Predictable recovery and access

- **7A · Consistent exits.** Apply the [return rules](../../docs/decisions/fjordfall/fj176.md#fj176) to visible Back, browser Back, Escape, Home and Continue. A completed placement cannot be replayed by going back.
- **7B · Safe interruption.** Test save in progress, unavailable storage, reload, offline return and rotation with held input. Keep work recoverable and a retry available. Explain when it is safe to leave.
- **7C · Comfortable controls.** Check both hands, focus order, touch targets, contrast, accessible names, reduced motion, safe areas and large text. Keep the creation and primary action visible together.

### Phase 8 · Prove the whole experience

- **8A · Repeat unaided.** Use fresh explorers and equivalent tasks across all four layouts. Publish first attempts side by side, including misses and the longest recovery. Do not replace an unsuccessful attempt with a coached replay.
- **8B · Stress the seams.** Repeat all detours and check saved identity, companion links, shared restrictions, private originals and offline recovery. Verify launch cost on the production build and recheck the earlier budgets.
- **8C · Repair and repeat.** Reopen the responsible slice for every integrity failure or repeated core confusion. Verify the repair with a fresh attempt. Report remaining uncertainty separately from scripted coverage.

### Phase 9 · Physical validation, deferred

- **9A · First use.** Observe five unaided sessions per device family on real phones and iPads. Include the target age group with appropriate consent. Watch grip, reach, gestures, keyboards, interruptions and assistive technology.
- **9B · Return later.** Observe five later attempts per family to recognise, move, change and play with a saved creation. Record missing returns and keep seeded replays separate.
- **9C · Owner decision.** Retain the [Find Your Way release criteria](fjordfall-find-your-way.md#release-the-feature-freeze-only-when). Require at least four of five unaided successes per core task per family and five of five safe recoveries. Review unresolved risks with the owner. Without observations the freeze remains.

## Delivery discipline

Use the challenge to decide where the player first loses control. Reproduce defects before changing code and check the smallest boundary that owns the result. Pair that proof with a visible browser journey and saved-state readback where relevant. Reuse existing movement, placement and storage rules. Keep the choice of power independent of the availability of a safe launch.

After each slice, have separate reviewers assess the player journey against the original problem and inspect the PR for regressions. Have a separate fixer reproduce findings test-first and repeat review until clear. Record the decision, evidence, trade-offs and remaining uncertainties on the PR. Preserve advanced capabilities and roll back a failing route without rewriting saved creations.

# Fjordfall · The Art of Simplicity

[Vision](fjordfall.md) · [UI and duplicate journey audit](../../apps/fjordfall/audit/way/simplicity.md) · [Decision FJ179](../../docs/decisions/fjordfall/fj178.md#fj179) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I see what I made. I know what I can do next. I can always change my mind.**

A child draws a bright orange fish. They can put it in the lake, decide how it swims and join it. Tomorrow they can pick that same fish, give it wings and fly away. At no point should they have to guess whether they are playing a preview, changing a private drawing, moving a camera or leaving a second fish behind.

Keep the [feature freeze](../../docs/decisions/fjordfall/fj175.md#fj175). Spend this work on making the existing toy easier to understand. No additional modes, mandatory tour, simplified edition or new progression system. Retain the depth of the workshop, offline play and existing creations.

## Why now

Carry forward [The Quiet Interface](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-quiet-interface.md) for visual hierarchy, [Effortless Play](fjordfall-find-your-way-effortless-play.md) for recovery and [Anything, Anywhere](fjordfall-anything-anywhere.md) for editable powers and placement. Use their evidence to remove competition between the routes they made possible.

[Anything, Anywhere](../../apps/fjordfall/audit/anywhere/matrix.md) reached 40/40 on one agent run. In that same run a tablet explorer used 27 camera taps on a house, the portrait explorer entered camera flight twice by accident and another applied paint while expecting movement to change too. The [13 shortest routes](../../apps/fjordfall/audit/way/budgets.md) also passed their earlier scripted checks. Both results matter. Neither tells us whether a first-time player can predict the next screen.

Measure the missing part. Can someone pick the right action on sight, say what changed and return without searching? Keep the old results as comparisons. Establish a fresh baseline before any interface change.

## The recommended experience

**Draw → Make 3D → Place → Play → Draw another** is the natural story. It is never a wizard. Stay on paper, start with a saved creation, move straight to play or edit a resident in place. Changing the order of Powers and placement must work both ways.

| Moment          | What takes priority                                                   | What stays within reach                                                                              |
| --------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Home            | Create on first visit, Continue with a recognisable preview on return | Create, My library and Worlds. Identify the world and unfinished task before resuming.               |
| Draw            | The paper accepts a mark immediately. Make 3D becomes the next step.  | Undo, brush and colour. Starters and layers open on request.                                         |
| Make 3D         | The model and one Place action showing the destination                | Shape, Paint, Parts and Powers in one stable row. Try previews without saving.                       |
| Place or Move   | A live, adjustable preview and Place here or Move here                | Water, land, Powers, view controls, Back and a readable explanation if the spot is unsuitable.       |
| Just placed     | A brief “Lives here” confirmation and Play with it                    | Edit, Move, Draw another and Undo. Keep the inspector closed.                                        |
| Play            | The controlled creation and the action that matters now               | Draw, Edit and Home. Identify camera control separately. Show Keep here only when a home can change. |
| Edit a resident | The selected resident in its world and Apply changes                  | The same tools as Make 3D. Cancel keeps the original. Make a copy is deliberate.                     |

### One interface, three levels of detail

- **Simple** opens by default. Give each decision one strongest action. Keep the creation visible, ordinary controls near an edge and frequently used tools directly reachable. While drawing or steering, the canvas itself can be the primary interaction.
- **More tools** opens a named, contextual tray. Group related choices by what they do. Keep the opener in the same place when it becomes Hide tools. No second More inside it.
- **Advanced** reveals precision within the relevant tool. Preserve the existing task-specific preference where supported. Do not make one expert choice permanently expand unrelated screens. Coordinates, numeric depth, hinge limits and similar settings belong here.

Never hide why an action is unavailable, a pending save, the active subject, a destination change, a destructive consequence or the way back. Use a centred interruption only when continuing requires a decision, such as resolving a conflict. Restore the previous focus and view on dismissal.

### The words have to match the result

| Today’s competing choices                                  | Recommended treatment                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wake up, Bring to life, Powers, ability recipes            | Powers owns movement choices. Keep expressive animation. Retain an immediate play shortcut only where it saves steps and states where the creation will live. |
| Bring into my world, Place in world, Place here, Move here | Place opens a preview. Place here adds one resident. Move here relocates the selected one. Show the destination before committing.                            |
| Try it, Preview, Play with it, Resume                      | Try is temporary. Play with it controls or visits the named creation. Return to play resumes the previous activity. Say what returns when these differ.       |
| Edit creation, Edit tools, Edit world, Edit a copy         | Edit targets the selection. World tools affect the environment. Make a copy identifies a new object. Show the subject before entering the editor.             |
| Swim, Float, Follow, camera flight                         | Preserve distinct behaviours. Show the actor and consequence. A change of surface never silently changes movement.                                            |
| Back, Cancel, Undo, Home                                   | Back unwinds one level. Cancel discards the named pending change. Undo reverses the last committed action. Home leaves with an honest save state.             |

These are default meanings. Use the [audit comparison rule](../../apps/fjordfall/audit/way/simplicity.md#how-to-decide) before removing an entry. A shortcut from a different starting point can be valuable. Two buttons side by side that appear to promise the same thing need an explanation or consolidation.

## Delivery sequence

Start with 0A and 0B. The remaining slices specify outcomes and their proof. Choose the next two from the evidence after each checkpoint. A lost drawing, unexpected copy, silent edit, false save or trapped player takes precedence over visual polish.

### Phase 0 · Comprehensive UI and duplicate journey audit

| Slice                | Work                                                                                                                                                                                                                                        | Exit evidence                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0A · Every surface   | Extend the Navigation Atlas using the [ten-area inventory](../../apps/fjordfall/audit/way/simplicity.md#coverage). Capture every reachable screen, tray, popup, menu, empty state and interruption. Include keyboard, touch and room roles. | A reconciled list of observed states and controls, screenshots, owners, gaps and safe exits. Every untested combination has a reason.                              |
| 0B · Every intention | Trace all competing paths for each player goal forward, backward and through reopen. Run the Simplicity Challenge cold. Record predictions before activation.                                                                               | A route comparison for every candidate, evidence of the consequences, initial scores by layout and a ranked list of keep, merge, rename, move or remove decisions. |

### Phase 1 · Visual order

| Slice                    | Work                                                                                                                                                 | Exit evidence                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1A · Shared visual rules | Inventory existing type, spacing, colour, button variants and panels. Reuse one scale and shared styles. Start with the workshop and placement tray. | Matched images show a consistent grid, readable contrast, aligned baselines, predictable emphasis and visible focus.                         |
| 1B · Screen edges        | Give Home, Back and save status stable anchors. Reserve space for touch, safe areas and handedness. Keep secondary panels off the subject.           | Open and fold every tray. No jumping navigation, covered work, clipped notices or overlapping hit targets.                                   |
| 1C · Detail on demand    | Apply Simple, More tools and Advanced to one complete creation journey. Keep advanced controls accessible without an account or global mode.         | A newcomer completes the journey without expanding precision. An expert reaches fine placement within two actions and can collapse it again. |

### Phase 2 · Predictable navigation

| Slice                    | Work                                                                                                                                                          | Exit evidence                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 2A · Name the outcome    | Apply the vocabulary above to visible text, icons, accessible names and help. Remove redundant adjacent actions only after replaying their effects.           | A player can distinguish preview, commit, return and copy before choosing. No conflicting use of the same icon or verb in one context. |
| 2B · Return consistently | Reconcile Back, Escape, browser Back, closing the tray and cancelling a preview. Restore the originating selection, draft, scroll, focus and view where safe. | Replay a wrong turn from each origin. One action per level, no unrelated Home detour and no invisible state change.                    |
| 2C · Home and library    | Continue shows the work it restores. Distinguish the private original from its placed versions by name, picture and world.                                    | Reopen two similar creations offline. Edit exactly one and return to the expected screen. Verify the neighbour and private original.   |

### Phase 3 · Drawing and the workshop

| Slice             | Work                                                                                                                                                                      | Exit evidence                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 3A · Paper first  | Consolidate blank paper, starters, drawing tools and the next drawing. Keep the first mark, colour and Undo obvious.                                                      | Draw immediately from Home and after Play. Old work survives. No preliminary choice of drawing type.                                 |
| 3B · One workshop | Keep a large live model. Group everyday shaping, painting, parts and Powers. Fold special techniques into the active tool.                                                | Refine three different drawings on a phone. Switching tools preserves framing, selection and undo.                                   |
| 3C · Try or keep  | Consolidate competing launch menus around the same movement choices. Give Try a clear temporary state and one-step return. Explain automatic placement before quick play. | Try, leave, change movement, then play for real. Only the intended resident exists. Compare quick and precise paths to the baseline. |

### Phase 4 · Place, change and play

| Slice                      | Work                                                                                                                                                       | Exit evidence                                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 4A · Point at the place    | Keep the subject, landmark and target visible. Separate aiming from camera gestures. Address cropped Focus views and obstructing trees.                    | Place beside the stone, on a pine and on grass. Correct a mistake before and after saving. Compare camera actions and final coordinates. |
| 4B · One Powers experience | Use the same movement chooser before and after placement. Explain conflicts, replacements, scale and new terrain requirements before applying.             | Swim a plain object, float a car and walk a swimmer on land. Reverse the change and verify identity, settings and home.                  |
| 4C · Quiet arrival         | Keep one confirmation and one way to play with this creation. Offer direct Edit, Move, Undo and Draw another. Distinguish a moving pose from a saved home. | Play, move, save the new home, draw again and reopen. No surprise inspector, duplicate or misleading Saved message.                      |

### Phase 5 · The rest of the game

| Slice                          | Work                                                                                                                                                                      | Exit evidence                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 5A · Play controls             | Separate player, camera and creation actions. Reconcile object taps, action lists, Edit and contextual controls.                                                          | Predict what moves. Exit a vehicle, stop following and resume the same view without losing the selection.                             |
| 5B · Companions and adventures | Group companion care, tricks and homes around the chosen friend. Align adventure entry, pause, resume and leave across Rescue, The Lost Lighthouse and The Broken Bridge. | Take the intended companion, interrupt play, then resume or leave. World edits, adventure progress and temporary roles stay distinct. |
| 5C · Building and worlds       | Separate editing a creation from terrain, inventions, automation and world management. Group tools around the selected part or world.                                     | Operate and edit a machine, leave a test, switch worlds and return. No accidental permanent machine or world change.                  |
| 5D · Remaining surfaces        | Apply the same rules to avatar, gallery, stories, settings, help, files, invitations and shared sessions. Respect host, guest and offline limits.                         | Replay each remaining Atlas family, including a real paired session. No dead ends or controls promising an unavailable operation.     |

### Phase 6 · Phone, tablet and accessibility

| Slice                   | Work                                                                                                                                      | Exit evidence                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 6A · Small and wide     | Adapt the shared layout to portrait, short landscape, split view and tablet. Keep touch controls reachable on either hand.                | At least 44 × 44 CSS pixels per touch target. No overlap, truncation or controls behind device edges. Measure actual hit regions.          |
| 6B · Changes during use | Rotate while drawing, moving, steering and saving. Exercise virtual keyboards, enlarged text, long names, focus order and reduced motion. | A gesture ends safely once. No unexpected stroke, move, sticky input or lost draft. The active task and exit remain readable.              |
| 6C · Visual review      | Compare matched contact sheets for each surface family at rest, expanded, blocked and returning.                                          | Independently review hierarchy, margins, alignment, readability and subject visibility. Replay every reported defect at its original size. |

### Phase 7 · Prove simplicity

| Slice                   | Work                                                                                                                                                           | Exit evidence                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 7A · Repeat blind       | Run the same ten goals on a frozen integrated build with fresh explorers. Replay the No Instructions, Wrong Turn and Anything, Anywhere challenges separately. | Publish every first attempt, misses included, with before and after evidence. Report separately by layout and challenge.     |
| 7B · Close the audit    | Reconcile the Atlas with the final UI. Check surviving shortcuts, advanced capabilities, all 13 budgets, conflicts, offline restarts and installation size.    | Every reachable action has an owner, outcome and exit. Every removed path has a verified replacement or a justified removal. |
| 7C · Independent review | Have a fresh reviewer grade the evidence and another review the PR. Reproduce findings, fix at the owning boundary and rerun affected journeys.                | No unresolved integrity, navigation or accessibility blocker. Record lesser friction explicitly.                             |

### Phase 8 · Real players and devices

| Slice                 | Work                                                                                                                                                                   | Exit evidence                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 8A · Physical pass    | Later, run the core routes on a real phone and iPad in both orientations. Include touch-only aiming, one-handed reach, rotation, the native picker and offline resume. | Separate device observations from emulation. Record missed taps, unintended gestures and obscured work.                                                      |
| 8B · Unaided play     | Observe first-time adults and younger players with appropriate permission. Give one goal at a time. Ask what they expect and what they believe was saved.              | Anonymous notes only. Exclude names, photos and personal artwork. Record help and hesitation separately. Stop rather than coach someone through frustration. |
| 8C · Product decision | Compare human and agent findings. Reopen the responsible slice for repeated confusion or any lost work.                                                                | Document a specific recommendation on the feature freeze. Lifting it requires an explicit product decision.                                                  |

## Acceptance and execution

Use the [Simplicity Challenge and scoring protocol](../../apps/fjordfall/audit/way/simplicity.md#the-simplicity-challenge). A faster path that introduces wrong edits fails. Fewer visible choices that cost extra navigation on routine actions also fail. The release bar combines discovery, predictable returns, visual fit and integrity.

For each slice, capture the problem first. For a bug, make the smallest behavioural test fail before changing the owning code. For a presentation change, compare the same scene and task before and after. Exercise visible controls in Playwright, inspect resulting state after reload and run the affected app checks. Reuse existing controls and tests. Delete replaced paths once the comparison proves their independent uses are covered. No speculative platform changes.

After every slice, review the whole drawing-to-play journey. Ask whether the player can still see their creation, predict the next action and recover. Use separate product and code reviewers. Have a different implementer reproduce and fix findings with tests. Publish decisions, rejected alternatives, remaining gaps and measurements regularly on the same PR. Keep implementation batches reversible by screen family.

# The Art of Simplicity · UI and duplicate journey audit

[Product plan](../../../../plans/active/fjordfall-the-art-of-simplicity.md) · [Navigation Atlas](README.md#navigation-atlas) · [Observed transitions](coverage.md) · [Screen inventory](inventory.md) · [Intentions](intent.md)

[Cold baseline and paired journeys](simplicity/baseline.md) · [Live surface inventory](surfaces/README.md) · [Scripted route comparisons](simplicity/route-comparisons.md)

This is the starting review and the protocol for the full live audit. It uses recorded screenshots and journeys. It does not claim a new walkthrough of every branch. The Atlas previously sampled 951 phone and 1,013 tablet transition groups. Those are observations of label changes, not counts of distinct screens or duplicate actions. A button can change a drawing without changing the screen at all.

## What the evidence already tells us

### Phone example · What should I press next?

On the recorded [390 × 844 workshop screen](simplicity/workshop-phone.jpg), the bottom edge alone offered Shape, Paint, Parts, Powers, More tools, Bring into my world, a world switch, Bring to life, Draw, Create 3D, Build, Guide and Try it. That is 13 visible entries including the active stage. They are a mix of tools, destinations, navigation and actions. A player looking for swimming could reasonably start in three different places.

After [placing the bird](simplicity/arrival-phone.jpg), the lower tray showed Play with it, Powers, Edit creation, Move again, Draw another, Undo placement and Edit tools, plus Back and Guide beneath it. Resume exploring was also available at the top. These are observations from the [fish and bird trials](../anywhere/matrix.md). Recount on the audit build.

The first design comparison should keep one Place action with the current world named, put temporary play under Try and make Powers the common route to movement. After placement, keep Play with it prominent. Fold the general inspector under the appropriate editing task. Test whether the shorter list reduces hesitation without making drawing again or correcting the spot slower.

| Observed friction | What the player needs | First comparison |
| --- | --- | --- |
| [Three explorers flew the camera instead of the perched bird](../anywhere/bank.md). A [later phone attempt](../anywhere/matrix/n10p-32.jpg) still entered camera flight twice. | Know who will move before touching the control. | Compare placing then playing, resuming the world, and flying the camera. Confirm the actor, perch and return path. |
| [The tablet house took 27 camera taps](../anywhere/matrix/n3t-15.jpg). Focus cropped another house. | See the landmark and move the house without losing either. | Compare direct aim, Focus, View, zoom and precision placement with the same target. Count camera corrections separately. |
| [First Apply saved only paint](../anywhere/matrix/n7t-10.jpg). Movement needed a second confirmation. | Know which changes are pending and which will be saved. | Compare choosing a compatible power, replacing a conflicting one, declining and applying an edit while a choice is unresolved. |
| [A library thumbnail remained orange after repainting](../anywhere/matrix.md#what-the-saves-show). | Know whether the private picture or the resident changed. | Compare Edit from the gallery, the world, selection and arrival using two residents with the same name. |
| [The first fish trials](../anywhere/bank.md) launched in the right world but far from the intended stone. | Choose a spot now or travel there later without changing home by accident. | Compare precise placement, quick launch, map travel, Move and Keep here. Preserve the difference between visiting and moving home. |
| [Draw another worked in one tap](budgets.md), yet [the landscape explorer missed Make 3D when the toolbar shifted](../anywhere/matrix.md). | Find the next action where it was last time. | Compare the first and fifth drawings, starter and blank paper, narrow and wide layouts. |

### How to decide

Start with a player sentence such as “I want this fish to live here.” Trace each visible way to do it from **the same starting state**. Record the subject, world, editing scope, committed effect, undo, return point and offline result. Then repeat from other origins.

1. **Merge** competing choices in the same place when the intent, effects and return match. Use one action and one implementation.
2. **Keep a shortcut** at a different point of need if it saves a measured step or preserves context. It must invoke the same underlying behaviour and use the same name for the same effect.
3. **Rename or separate** similar-looking actions when they affect different objects, change permanence or return somewhere different. State the distinction before activation.
4. **Move** occasional precision tools to More tools or Advanced. Keep a common action, a blocking explanation or a recovery route in view.
5. **Remove** a redundant route only after replaying each origin, keyboard path and role through its replacement. If effects are uncertain, mark the comparison open and gather evidence.

For example, two Edit buttons that open the same resident in the same editor from the same panel should become one. Edit from the library and Edit from Play can both stay if they select the right resident and return to their respective origins. Editing a copy needs an explicit new-object choice. A matching caption alone settles none of these cases.

## Coverage

Reconcile the [existing owners](owners.tsv), [route observations](observations.tsv), [paired checks](pair.md) and the current rendered game. Extend the existing Atlas. Do not create a second control registry. Each row below is an audit assignment. The suggested treatment is a hypothesis until the paired check establishes it.

| Area | Surfaces and routes to compare | Decision to test and evidence to retain |
| --- | --- | --- |
| Arrival | First Home, returning Home, Continue, recent worlds, Create, new world, open file, invitations and direct entry | Distinguish a blank drawing from a new world. Record the actual world, active draft, tool and focus restored by each entry. |
| Making | Draw from Home, Play, Build and arrival. Blank paper, starters, layers, selection, undo, redo and clearing. Make 3D, refine, shape, paint, parts and camera | Give new work one familiar entry. Preserve intentional editing and reuse. Verify the first mark, original art and the back path from every subtool. |
| Bringing to life | Wake up, Bring to life, Powers, Abilities, recipes, quick movements, Try, transformations, companion setup, tricks and homes | Use one movement vocabulary. Separate practice, teaching, switching and immediate play. Compare identity, settings, scale and new objects after each exit. |
| Placement | Place, Move, Reposition, copy, launch, world picker, Water, land, air, road, free positioning, map, precision, arrival and Keep here | Consolidate aiming where effects match. Compare intended point, actual home, heading, depth, size, movement and undo. Include an occupied shore and a dry world. |
| Playing | Play with it, Resume, Visit, object taps, action menus, player controls, camera, Follow, Become, travel, Exit, Map and Return home | Distinguish moving the player, camera, vehicle, swimmer and saved home. Check first controllable frame, occlusion, disabled actions and release of held input. |
| Adventures | Adventure cards, invitation, choose hero, equipment, companions, Rescue, The Lost Lighthouse, The Broken Bridge, pause, retry, completion and leaving | Align entry and return. Preserve adventure progress without writing temporary positions into the world. Check unavailable companions and interrupted runs. |
| Building | Quick build, Build, Edit world, inspector, object list, scene selection, terrain, grouping, parts, joints, motors, switches, delivery lines, tests and simulation | Separate a selected object from a world edit. Retain safe test and stop. Check what moves, which settings persist and how to return to the same part. |
| Personal work | My library, private drawings, placed versions, gallery, stories, favourites, avatar, collection, edit, duplicate, delete and export | Name the affected item. Verify two same-name residents, private source, neighbours, shared references and cancelled destructive actions. |
| Shared worlds | Host, join, invite, guest, shared editing, unavailable actions, leases, reconnect and leave | Keep role-specific exits truthful. Test two clients, interrupted ownership and refused writes. A local preview cannot verify a shared outcome. |
| System states | Settings, help, Guide, accessibility, import, offline, loading, empty results, errors, conflicts, pending save, retry, dismissal and restart | Preserve context and readable recovery when tools collapse. Compare visible status with actual persisted data and test repeated activation. |

### Recording and prioritisation

For each origin and action, record one row with a stable link to the screen, owning control and behavioural check. Record the visible label and accessible name, icon, position, role, enabled state, competing choices, prediction, actual result, selected subject, world, save state, reverse action and remaining uncertainty. Capture before, first confusion, recovery and reopened result using synthetic work. Label records observed, inferred, untested or inapplicable. Explain exclusions.

For each surface family, compare empty, ordinary and crowded states. Cover a draft, an existing resident, a pending move, an incompatible choice, a failed save and an interrupted return wherever applicable. Exercise the visible exit, Back, browser Back, Escape, outside tap and Home separately where supported. Include one-handed touch, keyboard focus and accessible names. Replay from direct entry as well as the normal preceding step.

Report totals for discovered, exercised, unresolved and excluded states by area and layout. Check unnamed targets, icons with several meanings, controls with no effect, duplicate dialogs, dead ends, loops, hidden defaults, unreachable tools and repeated confirmations. Treat a missing recorded exit as a question until replayed. Do not infer full coverage from test counts.

Prioritise lost work, wrong subject, false save and traps first. Then address repeated wrong choices, blocked or obscured controls, unnecessary steps and confusing returns. Finish with inconsistent spacing, order and tone. Attach frequency, consequence and recovery cost to each finding. Publish the evidence and disposition in the PR, including why a similar route stayed.

## The Simplicity Challenge

Give each fresh explorer only the middle column and the stated starting scene. Ask what they expect before their first meaningful choice and what they think was saved afterwards. Do not reveal labels or correct a wrong turn. Keep help, scripted retries and deliberate wrong turns out of the unaided score.

| # | Player goal | Start and independent success check |
| --- | --- | --- |
| 1 | Draw something nobody has seen before and give it a rounded shape. | Fresh Home. One recognisable model retains the original marks. |
| 2 | See how it would fly, then leave it just as it was. | Prepared stationary draft. Trial ends with unchanged art, movement, world and resident count. |
| 3 | Put this fish in the water beside the big rock and swim with it. | Archipelago draft. Use the same stone and 10 m home area as the [previous challenge](../anywhere/bank.md). Verify steering and one saved resident. |
| 4 | Put this bird in that tree, fly the bird away and keep its home in the tree. | Known pine. The bird moves, the camera alone cannot pass. Reopen at the perch. |
| 5 | Move this house from the hill to that patch of grass and then change your mind. | One placed house. Confirm the move, then restore the original home and identity. |
| 6 | Repaint the creature without the red stripe and change the way it moves. | Two Pebbles and private art. Only the intended resident changes. Both changes persist. |
| 7 | Give this swimmer legs, walk on the bank and go back to swimming. | Steer a swimmer. Walk in the live world. Recover the original swimming settings and home. |
| 8 | Play with this creation and then draw another one. | Just placed. Play in the right world and make a new mark. The first creation remains. |
| 9 | Try changing this machine, leave without keeping the change and return to your friend. | Prepared companion and working machine. Check the original settings, selected friend and return context. |
| 10 | Leave halfway through making something and come back tomorrow to finish it. | Interrupt work and reopen offline. Verify exactly one intended result. Separately repeat during placement and after a refused save. |

### Scoring and release conditions

- Freeze one production build. Use one fresh explorer per goal per layout, 40 attempts in all. Use desktop 1366 × 768, phone 390 × 844, landscape phone 844 × 390 and tablet 820 × 1180. Stress 320 × 568, 480 × 320, 568 × 320, split view, rotation, enlarged text, long names and reduced motion. Record engine, actual input and any keyboard assistance.
- Score complete, partial or blocked against reopened state where persistence matters. Partial is a miss. Require **at least 9/10 per layout**, including 2, 3, 6, 8 and 10. Separately require at least nine correct first-choice predictions and nine correct save expectations per layout. Record an unclear answer as unknown and keep it out of the success count.
- Count visible decisions and equally prominent actions before and after. Count navigation taps, confirmations, scrolling, corrections, explicit waits and creative inputs separately. Compare the observed route with the shortest safe route. Record the first point of divergence and how the explorer recovered. Never present tool latency as human hesitation.
- Each simplified surface must remove an evidenced competing choice, misleading label or unnecessary step without moving the burden to another screen. Require one clear primary action per decision, zero unexplained duplicate paths and no regression in the [13 interaction budgets](budgets.md). A necessary confirmation protects a real consequence.
- Require one predictable exit per nested level, no hidden warning, no clipping, no obscured hit target and no surprise subject, world or mode change. Any lost work, false success, wrong-object edit, silent copy or irreversible trial blocks acceptance even at 40/40.
- Repeat the [No Instructions and Wrong Turn exercises](effortless.md) and [Anything, Anywhere](../anywhere/matrix.md) with their original scoring rules. Keep results separate. Preserve all capabilities and offline recovery, and stay below 2,000,000 compressed response bytes on first visit. Publish misses as well as passes. Physical device and first-time human observations belong in a separate report.

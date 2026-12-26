# Fjordfall · The Joy of Creating

[Original vision](fjordfall.md) · [The Living Playground](fjordfall-the-living-playground.md) ·
[Decision FJ169](../../docs/decisions/fjordfall/fj169.md#fj169) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**Anything I imagine, I can make. Anything I make, I can play with. And I can always change my mind.**

I draw a fish with a crooked smile. I puff out its cheeks and try swimming.
I can already see the tail moving. I touch the lake beside my favourite tree.
The fish follows my finger. In the shallows I can see its belly touch the
bottom. A little farther out, it dips under the surface. I lift my finger
and it waits. I choose **Let it swim!** It splashes, circles back and looks
at me. Now I want to make its tail bigger.

The last sentence matters. I should be able to change that tail and come
straight back to this fish, in this lake, beside this tree.

## Implementation and evidence · 20 December 2026

[Creation Experience Challenge](../../apps/fjordfall/audit/joy/README.md) ·
[Watch the swim round trip](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/fish.webm) ·
[Decision FJ170](../../docs/decisions/fjordfall/fj170.md#fj170)

The sections below preserve the starting problem and acceptance goals.
For the shipped controls and remaining limits, see the [fish and companion](../../apps/fjordfall/audit/joy/fish.md),
[sculpting](../../apps/fjordfall/audit/joy/clay.md) and
[placement](../../apps/fjordfall/audit/joy/build.md) replays.
The scripted challenge covers all fifteen intentions with selected stand-ins.
The physical phone and unaided discovery targets still require observation.

## What we are solving

A player reports that drawing in 2D works, shaping feels awkward, placement
feels static and Cancel can lead somewhere unexpected. They couldn't tell
whether choosing Swim prevented them from placing their fish in water.
The specific failed session is unresolved. Keep the familiar drawing tools
and investigate the transitions first.

Today the [workshop](../../apps/fjordfall/src/controls/workshop-panel.tsx)
offers general placement alongside movement choices. The [swimming preview](../../apps/fjordfall/src/swimming/swim-release.tsx) can enter
play or open Build. [Choose spot](../../apps/fjordfall/src/swimming/release-position.tsx)
reveals a separate map. The [previous challenge](../../apps/fjordfall/audit/playground/README.md)
shows what operators who know the controls can accomplish. This plan asks
whether a maker can predict what will happen, recover and try another idea.

Prioritise one continuous workshop and one placement experience. Carry
movement, role and destination as separate choices. Swim suggests water.
A swimming companion can still visit a friend. A fish can sit on a shelf
if its maker explicitly chooses a stationary display. Never silently shrink
it, switch worlds, forget a route or turn it into scenery.

## Phase 0 · The Creation Experience Challenge

Run before changing the interface. Repeat the affected rows after each
phase and the whole set at the end. The first two slices establish the
baseline. Later slices describe player outcomes and can change order as
evidence arrives.

### 0A · Follow the fish

Start with a fresh profile, an editable world with two recognisable bodies
of water and a hand-drawn fish. Mark the intended lake and a landmark on a
reference image before starting. Give the operator the goal without control
names. Try general placement first, then repeat from an equivalent draft
after selecting Swim. Compare with a swimming companion. Repeat with the
built-in trout to separate drawing geometry from navigation.

Capture the first point of uncertainty in each run. Record which world,
movement, role, size and depth are active, which controls are visible and
what feedback a rejected tap produces. Try shore, shallow water, a clear
spot, an obstruction and a dry world. Leave placement, change the tail and
return. Release, move again, undo and reload offline. Compare the saved
fish, its behaviour and location with the intended result. Report the first
divergence even when a later workaround succeeds.

**Exit** with a side-by-side account of the routes, a reproducible failure
or a clearly identified unknown, and the smallest failing example to
protect during implementation. Never infer the cause from a disabled button.

### 0B · Test the exits and the other creations

Use the same starting saves and camera angles for paired runs. Operate the
visible controls on desktop, 320 × 568 and 390 × 844 touch layouts. Include
WebKit and Chromium, rotate during placement and repeat recovery with
reduced motion. Keep physical device results separate from emulation.

| Journey              | What the maker wants                           | Evidence of success                                                      |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| 01 Fish              | Swim beside the chosen tree                    | The correct fish moves in the intended lake after release and reload.    |
| 02 Wrong choice      | Switch from Walk to Swim                       | The same drawing reaches water without rebuilding it.                    |
| 03 Dry world         | Find water or make a pond                      | The maker previews a solution and can decline without changing terrain.  |
| 04 Bird              | Fly above a particular tree                    | A side view confirms height and a clear flight path.                     |
| 05 Monster           | Make a recognisable asymmetric creature        | Front, side and rear views retain the chosen features and markings.      |
| 06 Car               | Face along a road                              | The first drive follows the intended heading.                            |
| 07 Treasure          | Hide a chest underwater                        | Depth survives reload without giving the chest swimming behaviour.       |
| 08 House             | Fit a home between two others                  | Both neighbours stay put and the entrance remains usable.                |
| 09 Change of mind    | Redraw the tail during placement               | Return to the same preview and viewpoint with the new tail.              |
| 10 Accidental exit   | Try Back, Close, Cancel and Home at each stage | Predict the destination first, then compare draft, selection and camera. |
| 11 Tomorrow          | Close midway and resume offline                | Continue the unfinished preview without a duplicate in the world.        |
| 12 Perfectionist     | Edit, move and undo repeatedly                 | One object retains its identity and unrelated edits survive.             |
| 13 Imaginative child | Try wings and wheels on a fish                 | Test both, remove one and recover the original swim.                     |
| 14 Companion         | Put a swimming friend in the lake              | It recognises the maker and retains its name, home and learned tricks.   |
| 15 Inventor          | Position connected moving parts                | The assembly keeps its pivots, links and working clearance.              |

Record the build, viewport, input, initial save, goal, expected next action,
actual transition, taps, gestures, elapsed time, wrong turns, help, recovery
and final saved state. Include a screenshot at each decision and a short
recording for movement or confusion. Measure unobscured interactive area.
Classify each attempt as direct success, recovered, assisted, abandoned or
blocked. Separate lost work, dead ends, unexplained restrictions and visual
friction. Fix lost work first, then blocked goals, then repeated hesitation.

**Exit** with a comparable journey table and a map of where each exit
actually goes. Keep failed attempts. Use team artwork for published media.
Record only anonymous observations from consenting playtest sessions.

## Phase 1 · Navigation you can trust

| Slice                    | Player outcome                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1A Predictable exits     | Back returns to the previous view and preserves work. Close hides a panel. Done keeps the current tool edit. Cancel names and reverts only that edit. Undo reverses the last committed action. |
| 1B Return in context     | Return from a tool to the same stage, selection, zoom, orientation, world and pending spot. Entering from Play returns to Play.                                                                |
| 1C Safe drafts           | Home offers a named Continue card with the last activity. Show Saving, Saved or a clear retry. An interrupted save keeps the last good version.                                                |
| 1D System navigation     | Browser Back, Android back gesture and Escape dismiss the innermost open surface first. Keep a visible, labelled Back in reach without trapping the browser.                                   |
| 1E Recovery              | Every unavailable action gives a reason and a usable next step. A missing world or deleted target offers a safe draft and a new choice.                                                        |
| 1F Leaving and returning | Resume after rotation, reload, offline restart or an accidental Home tap. Cancel placement removes the preview and preserves the drawing and any original object.                              |

**Exit** when the maker can predict and reverse every transition in rows
09–12. Include a nested edit where cancelling a fin adjustment keeps an
earlier colour change.

## Phase 2 · One continuous workshop

| Slice                | Player outcome                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2A Four stages       | Draw, Shape, Animate and Place stay visible. Jump directly from Draw to Place with a reversible suggested volume. Animate is optional.                                          |
| 2B One creation      | Change a drawing and see its updated shape, paint, parts and motion together. Preview incompatible attachments and offer repair or return before losing work.                   |
| 2C One destination   | General placement, library, Quick build and movement shortcuts converge on the same preview. Show current world, movement and role with a direct way to change each.            |
| 2D Phone layout      | Keep Back, title and save state above a large canvas. Put everyday tools and one primary action below. Collapse drawers on demand and respect safe areas.                       |
| 2E Progressive tools | Show contextual controls for the selected tool. Put exact dimensions, coordinates, materials, physics and animation settings under More. Retain labelled keyboard alternatives. |
| 2F Round trip        | From placement, change shape or movement and come back to the same location. Recheck fit and explain any new conflict in place.                                                 |

**Exit** when a rock takes the short path, a swimmer retains its intention
and an existing creation can be revised without an accidental second copy.
Make **Edit this one** and **Make a copy** explicit when identity matters.

## Phase 3 · Magical interactive placement

The world fills the view. A swimming preview wiggles above a contact shadow,
makes a ripple over water and settles to the proposed depth. While hovering,
it stays close enough to the finger to feel held and far enough away to see.
Lifting a finger parks the preview. Only the named confirmation changes the
world. **Try here** runs a reversible rehearsal. **Let it swim!** commits once
and continues into play. Offer **Stay in Build** as a secondary choice.

| Slice              | Player outcome                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3A First swim      | Place a finished swimmer at the chosen lake in three actions. Open Place in water, tap the spot, then Let it swim!                                                      |
| 3B Direct control  | Tap to move or drag the preview. Drag empty space to pan, pinch to zoom and use Turn, Size or Depth explicitly. Interrupting a gesture never drops the object.          |
| 3C Find a spot     | Highlight suitable water, ground, road, air, surface or supporting banks. Cycle through good spots on request. Preserve manual choices until the player asks for help.  |
| 3D Helpful camera  | Frame the toy and landmarks together. Pan gently at edges. Offer overhead, side, map and Find my creation. Restore the previous angle after inspection.                 |
| 3E Visible fit     | Show waterline, underwater cutaway, floor contact, flight height, direction and route or moving-part clearance. Pair colour with symbols and words.                     |
| 3F Repair in place | Explain the actual obstacle beside the preview and offer a reversible remedy. Keep the preferred location visible during comparison.                                    |
| 3G Precision       | Offer small nudges, rotation, depth, scale, snapping and exact values. Allow deliberate surface or display overrides while respecting collisions and world permissions. |
| 3H Pick up again   | Tap an existing object and choose Move. Keep its original pose until confirmed. Undo restores its pose, routes and connections without duplicating it.                  |
| 3I Arrival         | A fish splashes, a bird lifts off, a car settles or a machine demonstrates one safe cycle. Follow, Become, Move and Undo stay available where applicable.               |

| What the player sees         | Immediate choices                                          |
| ---------------------------- | ---------------------------------------------------------- |
| “Your fish needs water”      | Find water or change movement                              |
| “Too shallow here”           | Highlight deeper water or adjust depth within safe limits  |
| “Your fish needs more room”  | Find open water or preview a smaller size                  |
| “There’s no water here”      | Preview a pond in editable terrain or choose another world |
| “The rock blocks this route” | Adjust the route or try free swimming                      |
| “The branch is in the way”   | Lift above the tree or move nearby                         |
| “This world is read-only”    | Return to the draft or open an editable copy where allowed |

Use the same fit rules for preview and confirmation. Recheck on commit.
If something moved, keep the preview and explain the conflict. Declining
a pond or resize leaves the original untouched. Avoid moving a fish to a
different lake just because it fits there.

**Exit** when rows 01–04, 06–08 and 14–15 succeed by direct manipulation,
including recovery from an invalid spot. Confirm the actual object after
reload and verify cancellation leaves the world unchanged.

## Phase 4 · Sculpting and beautiful 3D creation

| Slice                        | Player outcome                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4A A dependable view         | View mode orbits without sculpting. A labelled orientation cube, Front, Side, Top and Fit recover a lost view. Show which gesture edits before contact.                              |
| 4B Modelling clay            | Pull an ear, Puff a cheek, Push a dent, Smooth an edge or Bend a tail with immediate local feedback. Demonstrate each tool on selection.                                             |
| 4C Beautiful starting points | Compare Soft toy, Clay, Wooden toy, Cartoon, Inflatable, Blocky and Natural on the maker's own drawing. Hold to compare and revert without losing detail.                            |
| 4D Parts                     | Drag drawn or suggested eyes, fins, legs, wings and wheels onto the surface. Preview attachment, resize, rotate, duplicate or remove. Offer a mirrored partner the maker can ignore. |
| 4E Surface painting          | Paint front, sides and back directly. Keep the original markings readable across seams and changes of view.                                                                          |
| 4F Convincing volume         | Compare thin fins, curled tails, intentional holes and joined limbs from multiple angles. Preserve silhouette and asymmetry while rounding the body and softening joins.             |
| 4G Fine control              | Adjust brush radius, strength, symmetry and dimensions. Undo one stroke at a time, compare the original and recover an earlier version.                                              |

**Exit** with matched views of the fish, asymmetric monster and working
invention before and after shaping. Verify the unedited side stays intact,
the painted eye follows its surface and the wheel still turns. Preserve
existing block editing for makers who want exact construction.

## Phase 5 · Living previews and safe experiments

| Slice                 | Player outcome                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5A A place to try     | Swim opens a rock pool, Fly opens sky, Drive opens a road and Walk opens a clearing. Show the actual creation at a readable scale before choosing a world.                   |
| 5B Instant movement   | Try Walk, Crawl, Fly, Swim, Drive, Float or Stay still with a single selection. Steer immediately and tune speed from gentle to fast.                                        |
| 5C Combined abilities | Let a fish fly and swim. Show which motion is active on each surface. Resolve ambiguous transitions with a visible choice and preserve inactive abilities.                   |
| 5D Independent roles  | Choose a resident, companion, playable body, ride, working invention or decoration independently of movement. Explain incompatible combinations and preserve existing bonds. |
| 5E Safe rehearsal     | Try a route, become the creature or test an invention. Stop restores the preview. Trials leave saves, shared rooms, adventure progress and other creations unchanged.        |
| 5F Seamless return    | Move between rehearsal, editing, placement and play with the same creation in view. Keep the last accepted settings when an experiment is cancelled.                         |

**Exit** when the imaginative fish can fly, land, roll and return to swimming.
Repeat as a companion and check its name, home, tricks and previous route.
Test a large swimmer in the pool even if the selected destination is too small.

## Phase 6 · Delight, consistency and final usability

| Slice                      | Player outcome                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6A Every entry             | Audit Home, library, Draw, Shape, Animate, Place, Edit, Play, companion and adventure entry points. Remove conflicting labels and duplicate decisions.                                   |
| 6B Consistent controls     | Align drawers, spacing, clear active states and icon labels. Keep a single obvious primary action and at least 44 × 44 CSS pixel touch targets.                                          |
| 6C Delight                 | Use brief movement, a glance, ripples and optional sound to show consequences. Respect mute. Never block the next edit behind a celebration.                                             |
| 6D Accessible use          | Check keyboard focus and return, screen reader names and status, contrast, enlarged text, reduced motion and single-pointer alternatives to pinch and drag.                              |
| 6E Offline and performance | Keep the cold visit including offline installation under 2 MB. Test fresh and older saves, missing storage space and offline resume. Compare frame pacing during sculpting and dragging. |
| 6F Repeat the challenge    | Replay the same drawings, scenes and intended destinations. Publish paired captures, counts, regressions, unresolved cases and recovery paths.                                           |
| 6G Watch real makers       | Observe unaided first attempts on physical phones. Record surprises, who wanted help, what they tried again and whether they chose to make something else.                               |

**Exit** when measured results meet the targets below. Identify any missing
field evidence separately. A successful scripted journey establishes that
the route works. Only a first attempt can tell us whether someone finds it.

## How we will judge the experience

These are proposed targets. Phase 0 establishes the starting values.

| Measure                  | Acceptance                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Place a finished swimmer | At most three primary actions from a ready swimmer in a suitable current world to release at a chosen valid spot. Report all extra gestures and any setup separately. |
| Go back or undo          | One action for the immediately previous view or the last placement.                                                                                                   |
| Reposition               | At most two actions to start moving an existing creation, followed by positioning and explicit confirmation.                                                          |
| Recovery                 | Every blocked action explains why and offers a way forward. Zero dead ends, unexplained disabled primary actions or unexpected losses in the challenge.               |
| Room to create           | At least 70% of the usable phone viewport remains interactive with compact controls. Subtract overlaid controls and report each stage and orientation separately.     |
| Download and offline     | Under 2,000,000 gzip response bytes including offline installation in both engines. Draw, shape, animate, place and resume offline in the installed profile.          |
| Unaided first swim       | At least 90% of first-time makers place their own swimming fish in the intended lake without prompting. Publish the sample size, counts and uncertainty.              |

Start with five first-time makers to find problems. For the later evaluation,
recruit a fresh group, set sample size and observation time before testing
and report phone models and input methods. Give only the first goal below.
Count help, abandonment, wrong lake and timeout as unsuccessful first
attempts. Record creative follow-ups separately. A small pilot cannot
establish the 90% target.

> Draw any fish you can imagine. Make it beautiful. Put it in that lake
> and watch it swim.

After the first attempt, invite the maker to give it wings, change their
mind and move it somewhere else. Then leave them free to play.

## Implementation and review

Keep the next two slices concrete. Start with 0A and 0B. For each subsequent
slice, reproduce the problem, write a failing behaviour test, implement the
smallest useful change, replay through visible controls and request an
independent sub-agent review. Recheck the earlier journey that could break.
Document decisions, screenshots and results with regular updates to the same
PR. Prioritise safety and recovery if the baseline changes the sequence.

Build on [lake selection](../../tests/playwright/fjordfall/launch-area.spec.ts),
[revising a swim route](../../tests/playwright/fjordfall/edit-swimming.spec.ts),
[Quick build](../../tests/playwright/fjordfall/quick-build.spec.ts) and
[first visit](../../tests/playwright/fjordfall/first-visit.spec.ts). Check
geometry and state changes in focused tests. In the browser, inspect the
saved result after reload as well as the visible preview. Compare old saves
and shared-world permissions before replacing any existing entry point.

Use the existing renderer and player artwork first. Introduce Blender scenery
only where a matched comparison improves direction, depth or contact on
small screens within budget. Preserve a lightweight offline experience.
Keep public sharing, new campaigns and unrelated game features outside
this effort.

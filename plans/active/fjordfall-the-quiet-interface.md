# Fjordfall · The Quiet Interface

[Implementation and evidence](../../apps/fjordfall/audit/quiet/README.md) · [Original vision](fjordfall.md) · [Draw. Play. Repeat.](fjordfall-draw-play-repeat.md) ·
[Decision FJ174](../../docs/decisions/fjordfall/fj174.md#fj174) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I see my fish. I can tell what to do next. I know where to find more when I want it.**

A creative toy can have powerful tools. The player should meet them through
the thing they are making. Carry the sense of space, landscape and simple
choices on the opening screen all the way through building and playing.

## What triggered this work

A maker described a cluttered interface, technical language and controls
appearing over the middle of the scene. A phone-sized walkthrough on the
Draw. Play. Repeat. build found multiple competing ways out of paper, seven
similar shape tools, and a trout on dry ground after choosing Water. Hiding
tools also hid the warning. Saving reopened a large inspector. In Play the
action wheel and its list alternative both covered the trout and player.

Reproduce these observations on the unmodified build. Capture where each
choice leads and compare saved results. A pretty screenshot of a fish over
water cannot establish whether it swims, or even whether it was saved.

## The design we will use

- Keep Home, Back, undo and save feedback in predictable places. Back closes
  one level, Cancel abandons only that operation, Done accepts it and Undo
  reverses a completed change. Preserve paper and the current world.
- Reserve the centre for the drawing, model, avatar and target. Move everyday
  actions to one bottom strip, opening a bottom drawer on portrait phones or
  a side panel with room. Reframe around the visible space. Use full views
  for maps and settings, and blocking confirmations only for real hazards.
- Give the current task one obvious primary action. Offer a labelled **More
  tools** route and an explicit **Advanced** section for exact values, rules
  and technical details. Remember deliberately chosen preferences by task
  on this device. Never require an account, age choice or global expertise
  setting. Closing tools must leave context, recovery and errors visible.
- Use midnight blue surfaces, warm white labels, mint emphasis, amber guidance
  and red for danger. Give related tools one surface, aligned icons and
  labels, consistent spacing and visible focus. Retain contrast themes,
  reduced motion, enlarged text and non-colour cues.
- Preserve every useful creative capability. Remove redundant routes and
  obsolete panels as their replacements prove themselves. Keep permission,
  identity, offline storage, history and simulation decisions with their
  existing owners. No new platform, model or migration is required.

## The Clarity Challenge

Give an unfamiliar maker the invitation below without demonstrating controls.

> Draw a fish, give it a beautiful shape and take it swimming. Make a bird
> fly above it and build a house on the bank. Change something you made.
> Find the precise tools, put them away and come back to your world later.

Use this observer sheet for both a fresh start and a returning maker.
Run a separate wrong-turn trial with the built-in trout in dry Fjordfall.

| Step | Player goal          | Evidence of success                                                                                                      |
| ---- | -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1    | Draw a fish          | First stroke works without setup. Original marks remain.                                                                 |
| 2    | Make it 3D           | A single clear route reveals a large, rotatable model. Try and reverse a different shape.                                |
| 3    | Give it Swim         | Movement is discoverable. A dry destination explains the next choice.                                                    |
| 4    | Put it in water      | Find water or visit a named suitable world explicitly. The pending fish survives. Keep cannot silently put it on a road. |
| 5    | Play with it         | Swim away and keep the chosen home. See the fish and the result together.                                                |
| 6    | Draw a bird          | One action to fresh paper in the same world.                                                                             |
| 7    | Fly above the fish   | Keep the chosen height and heading with the fish unchanged.                                                              |
| 8    | Build a house        | Turn it towards the water and keep it on the bank. Exactly three residents.                                              |
| 9    | Change one creation  | Edit, undo and redo. Compare the other two residents and world identity.                                                 |
| 10   | Find Advanced        | Reach precision from the relevant tool, change a value and verify the result.                                            |
| 11   | Hide it              | Return to a clear scene without losing selection, errors, work or a way back.                                            |
| 12   | Go Home and continue | Reopen offline, verify three homes and unfinished paper. Repeat on a later visit.                                        |

For each step count taps apart from strokes and steering. Record visible
actions, competing primary choices, unexplained terms, available canvas,
overlap, jumps, unexpected transitions, first hesitation, help and recovery.
Count controls visible in the viewport separately from those reached by
scrolling. Report the usable stage and any occluding overlays separately.
Compare like-for-like images and world exports. Use team artwork for publication.
Scripted runs establish behaviour. Report unaided human observations separately.

Aim for 90% of the display available to Play, 70–80% to Draw, 75–85% to 3D,
80–90% to placement and 55–65% or better with editing tools open. Measure
the working region between fixed bars, reporting actual paintable area
separately for square paper. At small sizes prioritise an unobstructed target,
legible errors and reachable 44 × 44 CSS pixel controls. Explain any shortfall.
No clipped primary actions, hidden blocking state, silent destination change,
lost drawing, unwanted copy or central menu over the subject is acceptable.

## Phases and implementation slices

The phase numbers group outcomes. Start with the challenge. Apply the common
design first to placement and the workshop, then carry it across the game.
Use findings to adjust the sequence while preserving all outcomes.

### 0 · The Clarity Challenge

| Slice                      | Work                                                                                                                                                                                | Exit evidence                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 0A · See what a maker sees | Freeze the previous build. Capture Home, paper, 3D, tools, destination, placement, confirmation and Play actions. Include phone and wide controls.                                  | Numbered screenshots, counts and the first failed decision.                  |
| 0B · Check intent          | Replay the existing [three creations](../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) and the dry Water route. Extend behavioural coverage only where a risk is missing. | Compare exports. Demonstrate the bad confirmation before changing its owner. |

### 1 · One visual language

| Slice         | Outcome                                                                                       | Exit evidence                                                                      |
| ------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1A · Surfaces | Shared spacing, typography, icon sizing, corners and colours for bars, groups and drawers.    | Compare adjacent screens and themes. No isolated border around every minor choice. |
| 1B · Emphasis | One primary action per task, distinct selection, secondary, disabled, focus and error states. | Identify the next action at a glance even without colour.                          |

### 2 · Give everything a home

| Slice             | Outcome                                                                                            | Exit evidence                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 2A · Navigation   | Stable Home and Back, history, status and menu across modes.                                       | Opening and hiding tools keeps navigation predictable. Browser Back and Escape return one level. |
| 2B · Edges        | Context controls at the edge, enough room for the subject, inline advice and recoverable failures. | Compare portrait, rotated and wide layouts with keyboard open and closed.                        |
| 2C · Destinations | Map, inventory, settings, help and library have clear entry and return.                            | Resume the same scene and focus without a stack of panels.                                       |

### 3 · Simple by default

| Slice          | Outcome                                                                                                              | Exit evidence                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 3A · Everyday  | Present common actions first. More tools reveals the relevant creative choices.                                      | A first drawing, shape change and placement need no technical panel.                          |
| 3B · Precision | Exact dimensions, coordinates, physics and rules live in Advanced. A deliberate per-task preference survives return. | Open, use, collapse and reopen. No leaked preference to another tool, player or shared world. |

### 4 · The creative experience

| Slice                | Outcome                                                                                                                                                     | Exit evidence                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 4A · Paper           | Pencil, colour, eraser, Undo and Make 3D take priority. Starters recede after a mark. Brushes, shapes, fill, symmetry, layers and tracing remain available. | Draw freehand and from inspiration. Switch drafts without confusing Place, Animate or Play with Make 3D. |
| 4B · Sculpture       | Enter a generous directly rotatable view. Group Shape, Paint, Parts and Movement. One route to the world.                                                   | Compare the same creation before and after opening each tool. No cut-off title or competing launch.      |
| 4C · Show the effect | Preview rounded, chunky and smooth treatments on the player's own artwork. Offer thickness, stretch and sculpt before numerical controls.                   | Try, cancel, commit and undo. Preserve colour, detail and advanced modelling access.                     |

### 5 · The world is the canvas

| Slice                    | Outcome                                                                                                                                                                        | Exit evidence                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 5A · Honest placement    | Honour Water even when the drawer closes. Offer nearby water, an explicit suitable destination or a deliberate change of intent. Keep static placement distinct from swimming. | Dry trout, swimmer, no valid spot, intentional sculpture, cancel, offline return and permission checks. |
| 5B · Direct manipulation | Default to a large world, visible target, direct drag, turn, resize and Keep here. Offer precision on demand.                                                                  | A bird, vehicle, group and house fit without losing access to fine adjustment.                          |
| 5C · Enjoy the result    | A quiet saved message with Keep playing, Draw another and Undo. Open detailed editing deliberately.                                                                            | One resident after double tap. Failure leaves a retry. No surprise inspector or duplicate move actions. |

### 6 · Immersive play

| Slice           | Outcome                                                                                                                   | Exit evidence                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 6A · Interact   | Show the best available action for a nearby creation. Further choices open at the edge.                                   | Fish, vehicle, companion and building actions match real capabilities and permissions. Subject stays visible. |
| 6B · Explore    | Optional minimal display with movement, interaction and a visible return. Gather camera, tips, build and flight controls. | Enter and leave exploration without losing position or essential controls.                                    |
| 6C · Adventures | Keep objectives collapsible, hints near relevant controls and world feedback visible.                                     | Play an adventure, recover from a wrong turn and return. Check steering, guest and companion controls.        |

### 7 · The organised toolbox

| Slice                  | Outcome                                                                                                | Exit evidence                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 7A · Find by intention | Group My creations, Nature, Build, Bring to life, Machines and Games. Show selection-specific choices. | Locate terrain, weather, decorations, movement, companion homes and game setup without irrelevant panels. |
| 7B · Deep work         | Group connected parts, hinges, motors, switches, automation and rules around the selected invention.   | Build and operate a machine, change one setting and return to clean Play.                                 |
| 7C · Personal spaces   | Apply the same organisation to explorer, companions, stories, saved work and sharing.                  | Find, edit and leave each surface. Preserve private work and guest restrictions.                          |

### 8 · Speak like a friend

| Slice       | Outcome                                                                                                                                              | Exit evidence                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 8A · Words  | Prefer Move, Done, Front, Thickness and What it can do. Keep exact language where precision matters. Use names or thumbnails and illustrate effects. | Compare visible and spoken labels, guide instructions and recovery text across the journey. |
| 8B · Access | Logical focus order and restoration, keyboard alternatives to gestures, large touch targets and text, safe areas and reduced motion.                 | Complete key tasks without a pointer, with enlarged text and with motion reduced.           |

### 9 · The final polish

| Slice                  | Outcome                                                                                                                                 | Exit evidence                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 9A · Visual comparison | Repeat the screen inventory at 320, 390 and 430 wide, landscape, tablet and desktop. Check empty, returning, error and expanded states. | Publish comparable images, measures and findings. Resolve clipping, obstructed targets and moving controls.                               |
| 9B · Whole game        | Replay the twelve steps, older creation and undo journeys, rooms, adventures and offline restart.                                       | Production build, app tests and browser results. Keep the first visit under 2,000,000 gzip response bytes including offline installation. |
| 9C · Real makers       | Observe first-time phone users and their later return without coaching.                                                                 | Report anonymous counts and first wrong turns separately from emulation. Never infer discovery or physical comfort from scripts.          |

## Delivery and review

Keep the next two slices concrete. For each, use independent testing, a
review against the original player problem and a review of the PR change.
For a defect, reproduce it first at the boundary that owns the outcome.
Have another agent fix review findings test-first and repeat review. Reuse
the existing studio, validation, shared libraries and tests. Remove obsolete
paths and controls. Keep private drafts private and protect offline play.
Publish decisions, evidence, remaining risks and any change of direction on
the same PR at each coherent milestone. Never claim an unobserved trial.

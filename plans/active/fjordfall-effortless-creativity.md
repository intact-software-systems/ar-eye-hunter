# Fjordfall · Effortless Creativity

**A creative toy with powerful tools.** Draw a fish. Give it wings. Fly it over the fjord.
Come back, change one wing and try again. A child should get to the flight before
needing to learn how a wing works. A curious builder should be able to open that
same wing, change its hinge and see the difference.

This is the interface plan for [Fjordfall](fjordfall.md). It builds on
[The Magic Workshop](../../apps/fjordfall/magic-workshop.md) and records the
direction in [FJ86](../../docs/decisions/fjordfall/fj86.md#fj86).
The examples below describe proposed behaviour unless explicitly marked as observed.

## What costs players time

The walkthrough covered 39 views, principally at 390 × 844 with a 1200 × 760
desktop comparison. These are observations from the browser. We still need to
watch first-time players use real phones and check shared sessions with two people.

| Journey                                     | Observed route                                                                                               | Target on the ordinary path                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Start drawing                               | Start drawing (1)                                                                                            | Create (1), directly on a usable canvas                                                                                       |
| Fly the starter                             | Start drawing → Try the trout → Make 3D → Bring to life → Fly → Choose world → Sky Islands → Take flight (8) | Create → Try the trout → Make 3D → Bring to life → Fly now (5). Offer a relevant one-tap suggestion when it saves a step (4). |
| Fly a finished model already open in Create | Bring to life through Take flight (5)                                                                        | Bring to life → Fly now (2)                                                                                                   |
| Start Rescue                                | Choose world → Adventures → Rescue → Use starter → Start adventure (5)                                       | Play → Rescue in a car (2), or choose a ride first (3 for a ready starter)                                                    |
| Open a recent project                       | Tap its portrait (1)                                                                                         | Keep one tap and restore the right draft                                                                                      |
| Teach a trick                               | My companion → Teach & play (2)                                                                              | One or two taps to the moves                                                                                                  |
| Return from the editor                      | Worlds → Home (2)                                                                                            | At most two, with progress intact                                                                                             |

Keep creative decisions. Remove the need to confirm a good default three times.
Count a tap whenever a visible control must be activated, including confirmations
and dismissals. Report drawing gestures, optional edits, scrolling, waits, wrong
turns and recovery separately. Count through **actual control of the creation**,
not a preview. A shorter path fails if it loses work, obscures a consequence or
leaves the player searching for the next step.

## How it should look and feel

Use **Nordic Studio** for structure, **Creative Toybox** for actions and **Living
World** during play. Keep the lagoon, dark blue surfaces, existing themes, mint
accents and pixel art. The companion house editor is the reference. The player
sees the result first, compares choices in matching columns and saves with one
clear button. Carry that order through every surface.

- Use a 4, 8, 12, 16 and 24 px spacing scale. Align panel titles, labels, content
  and footers to the same edges. Use consistent corners for like controls.
  Match heights across a row and allow long labels to wrap without clipping.
- Use three text levels for headings, actions and supporting detail. Pair familiar
  icons with short verbs. Use one solid mint primary action when a next action is
  available. Selection uses a tint, border and check. Focus remains distinct.
- Default to 48 px touch controls. Keep a 44 × 44 CSS pixel hit area for compact
  controls. Enlarge frequent play actions. Never overlap hit areas to reach a target.
  Keep keyboard focus visible and offer buttons for gestures such as dragging a tray.
- Anchor navigation and the primary action. Keep scrollable content clear of
  fixed footers, device insets and the on-screen keyboard. Back moves one step,
  Cancel abandons the proposal, Close dismisses a panel. Preserve the previous
  selection, scroll position and focus where applicable.
- Keep at least 65% of the viewport available to the model or world in compact
  Create and Build, and 75% clear in ordinary play. Measure the usable scene
  after subtracting the union of obstructing controls, panels and insets.
  Report expanded tools, dialogs and the square Draw canvas separately.
  Keep the subject visible as well as meeting the area target.

## Delivery order

Work through the numbered phases. Establish the visual rules on real Create
and Build screens first, then apply them across the game. Prioritise quick
flight and the cramped Build tray over decorative work. Each slice below has
a visible outcome and a check. Only 1A and 1B are specified as immediate work.
Choose the next pair using the evidence from the previous pair.

### Phase 1 · Understand the experience

**1A · Reproduce the journeys.** Start with the visible controls in
[Home](../../apps/fjordfall/src/home/home-screen.tsx) and the existing
[Home](../../tests/playwright/fjordfall/home.spec.ts) and
[adventure](../../tests/playwright/fjordfall/play-adventure.spec.ts) browser cases.
Walk each route above in a fresh solo profile and repeat with saved work.
Record the first screen, required choices, wrong turns, scrolls and end state.
Include an untitled original, a named creation and a cancelled launch.
Verify that the flight responds to steering, the rescue objective appears and
the original reopens unchanged. Explain any difference from the walkthrough
before setting the baseline. Keep the counts as comparison evidence so a
shorter valid route can pass.

**1B · Measure the space.** Extend the existing
[phone workspace](../../tests/playwright/fjordfall/phone-workspace.spec.ts) and
[touch layout](../../tests/playwright/fjordfall/touch-layout.spec.ts) coverage
where it leaves gaps. Compare Draw, Create, Build, the rule form, Terrain and
flight at 320 × 568, 390 × 844, landscape, tablet and desktop. Capture the same
selected trout with tools collapsed, working and expanded. Record clear area,
tap bounds, tab positions and the last reachable row. Reproduce the reported
Hide/Expand overlap and the footer crossing Then after scrolling. Verify with
a real click before calling either a defect. Publish the baseline and highest
impact failure in the PR. Keep captures local when they contain personal work.

### Phase 2 · Visual foundations

- **2A · A shared visual language.** Apply the spacing, colour, type and corner
  rules to the house editor and one dense Build panel. Compare both themes and
  enlarged text side by side. Labels and values share columns without clipping.
- **2B · Buttons that explain themselves.** Give actions consistent icons, text,
  pressed, selected, focused, unavailable and busy states. In a monochrome
  comparison a player can still find the selected wing and the next step.
- **2C · Clear groups.** Use matching rows for choices, aligned fields for
  values and a separate area for destructive actions. Verify short and long
  names, empty lists and errors without shifting the main action.

### Phase 3 · Consistent navigation

- **3A · One editor frame.** Keep the project, save state, undo and redo stable.
  Keep Draw, Create and Build in a consistent order, with a bottom dock on
  phones and a top row on wide screens. Switching preserves the draft and view.
- **3B · One panel pattern.** Give trays a compact header, scrollable body and
  reserved action area. Offer collapsed, working and expanded positions by
  tap, drag or keyboard. Reach the final field with the keyboard open.
- **3C · Predictable exits.** Replace stacked dialogs with steps in one panel.
  Check Back, Cancel, Escape and focus return. A tap on a panel must never
  paint, steer or move the camera underneath.

### Phase 4 · Home and discovery

- **4A · Create, Play, Continue.** Open a blank canvas or playable catalogue
  directly. Show Continue only with resumable work. Keep Draw new and recent
  portraits available on return. Keep the lagoon demo a separate, disposable visit.
- **4B · Adventures in sight.** Put illustrated missions first in Play, beside
  free exploration. Show the mission goal, starter and a route to personal
  creations. Start Rescue within three taps and verify the active quest.
- **4C · Help in the moment.** Offer a dismissible hint for the current tool
  and one highlighted action at a time. Keep search and illustrated challenges
  in the Field Guide. Skipping a tour leaves the player's work untouched.

### Phase 5 · Drawing and Create

- **5A · A steady drawing table.** Keep Pencil, Fill, Eraser, undo and colours
  reachable. Give palettes an obvious way to reach hidden colours. Make 3D
  stays put when Clear appears. An empty page offers drawing, tracing and a starter.
- **5B · A steady model.** Keep Shape, Paint, Parts and Actions fixed when a
  tray opens. Actions carries the behaviour tools currently labelled Life.
  Retain [FJ84](../../docs/decisions/fjordfall/fj84.md#fj84)'s direct placement
  and awakening choices. Fit the model on entry and preserve orbit on tool changes.
- **5C · Tools beside their effect.** Show brush size beside colour, wing
  choices beside wings and selection tools when defining a part. Reach sculpting,
  wrapping, additional views, drawing in space, animation and music from the
  relevant group. Reopen an advanced edit with its colours and locked layers intact.

### Phase 6 · Bring to life

- **6A · First flight.** Offer Fly now in Bring to life with removable default
  wings, a named suitable destination and an editable copy. Reuse a valid
  current world when possible. Show where the copy will go before launch.
  Verify five taps from Home and two from an open model, then return to edit.
- **6B · Every way to move.** Extend quick play to Swim, Drive, Walk and Crawl.
  Suggest from available abilities and terrain. Let a fish fly or a boot swim.
  If no safe start exists, offer a compatible landscape or manual placement
  with a reason. Never silently replace a project or invent a valid location.
- **6C · Customise and retry.** Keep colours, attachments, motion, physics,
  precise starting spot and direction under Customise. Distinguish **Keep for later**,
  **Place in world** and preview from playing. Cancel, failed storage
  and a second tap during launch must leave one intact original and no duplicates.

### Phase 7 · Build

- **7A · Give the world back.** Replace the four stacked rows above object
  editing with one compact tray header and contextual actions. Switching tray
  height keeps the selected object visible and the compact scene above target.
- **7B · Organise by intent.** Offer Objects, Landscape, Games, Machines and
  Rules. Selecting a model opens its tools. Deselecting returns to the same list.
  Verify multi-select, duplication, repeat placement, grouping and undo.
- **7C · Shape a landscape.** Keep brush and preview together. Put map,
  landmarks, weather and terrain controls in their groups. Keep seed and cycle
  under Details. Preview and cancel terrain changes without losing objects.
- **7D · Make a game.** Show the current course, objectives and Test game
  before scoring and spawn coordinates. Let a builder reorder a quest, test it
  and return to that step without changing the published world.

### Phase 8 · Playing

- **8A · A clear view.** Put the menu at upper left, objective near the top
  centre and map and companion at upper right. Use a second aligned row when
  narrow. Fold speed, shots and extra camera options away. Keep the subject,
  gate and next objective visible together.
- **8B · Controls under the thumbs.** Give steering and primary actions stable
  sides with a mirrored layout available. Put Gas and Brake ahead of Honk and
  Lights. Check flight, driving, walking, crawling, diving and cargo handling
  with simultaneous steering and action. Keep Exit within reach.
- **8C · Know where to go.** Show one next goal, a legible pin instruction and
  Guide me when a destination exists. Keep controls help near the relevant
  input. Close the map, retry a mission or leave results without losing progress.

### Phase 9 · Companions

- **9A · Meet in the right place.** Offer a compatible home for Ground, Fly or
  Swim. Explain a land choice for a swimmer before confirmation and offer
  Find water. Preserve the chosen home across world changes and reloads.
- **9B · Play first.** Open the same care panel from the companion or paw.
  Lead with Play, Tricks and Home. Keep personality visible, Send home
  secondary and Forget protected with a clear explanation of what is lost.
- **9C · Learn and decorate.** Preview move sequences as they grow and show
  decoration changes immediately. Check a saved trick and cabin after restart,
  including a failed save followed by retry.

### Phase 10 · Machines and logic

- **10A · See the machine.** Pick a switch, motor, hinge or gripper on the
  invention. Highlight its connections with direction marks and text as well
  as colour. Trace a real switch to a moving crane without reading coordinates.
- **10B · Build a rule.** Present When, optional If and Then in reading order.
  Keep the advanced form and logic blocks available. Show a missing target
  beside the affected step. Reach every action above the footer.
- **10C · Test machine.** Follow one parcel from sensor through conveyor to
  gripper. Highlight what activated and why something stopped. Return from
  the trial with the original cargo, connections and edit history intact.

### Phase 11 · Library and worlds

- **11A · A collection worth opening.** Show portraits of saved drawings,
  creatures, vehicles and inventions first. Offer save guidance when empty.
  Play, edit a copy, duplicate or place a selected item without changing its source.
- **11B · Find a world.** Show current, recent and favourite saves before new
  landscapes. Clearly distinguish two saves with the same name. Put Settings
  behind one entry. Verify a player can reopen the right world offline.
- **11C · Manage data deliberately.** Group backup, restore, transfer, import
  and export. Show scope, readable file names and recovery options. Test a
  round trip and a damaged file. Keep export reachable after a failed save.

### Phase 12 · Multiplayer and settings

- **12A · Host or Join.** Choose intent before credentials. Show room code
  for joining and capacity, permissions and copy behaviour for hosting.
  Verify a guest cannot gain editing rights through a shortcut.
- **12B · Know what is shared.** Distinguish private drafts, submitted work
  and accepted changes. Test reconnect, refusal, owner approval and leaving
  with two clients. Explain when export is needed before leaving.
- **12C · Settings that belong together.** Group graphics, sound, access,
  touch and workspace preferences. Put optional scenery downloads last with
  readable sizes and offline status. Check reset, persistence and left-handed
  play without changing someone else's world.

### Phase 13 · Polish and verification

- **13A · Make feedback consistent.** Give presses, saves, errors and launch
  distinct feedback. Respect muted audio and reduced motion. A player can
  distinguish saved, pending and failed work without sound or animation.
- **13B · Check the whole journey.** Repeat the baseline on compact phones,
  landscape, tablet and desktop with keyboard, touch, larger text and both
  themes. Check focus order, accessible names, contrast, offline reopening,
  lost graphics context and first-visit transfer through offline installation.
  Explain changes in bytes and responsiveness against the same build conditions.
- **13C · Watch first play.** On physical phones, ask someone to fly a drawing,
  help the trout, make a companion and find yesterday's work without hints.
  Record anonymous hesitations, wrong turns, recoveries and completion.
  Keep names, artwork and recordings private. Separate these findings from
  browser evidence and revisit any shortcut that made the task harder.

## How to judge each slice

1. Reproduce the existing experience. For a defect, capture a failing case
   before changing its owner. Reuse shared controls where they already fit.
2. Prove the intended result through visible controls, including cancellation
   or recovery. Compare equivalent screenshots and check touch and keyboard
   access. Keep advanced features, save formats, offline solo play and room
   permissions intact. A presentation change grants no new authority.
3. Have an independent tester exercise the journey. Ask one reviewer whether
   the player still recognises and controls their creation and another to
   review the implementation. Route findings to a separate fix author with a
   failing test, then repeat both reviews.
4. Record decisions and before-and-after evidence in the PR. If a shortcut
   fails its safety or usability check, keep the explicit route available and
   revise the shortcut before extending it to another activity.

The final demonstration begins with a blank page. Fly a ridiculous fish,
give it a home near water, teach it a trick, build a delivery machine and
return tomorrow to find the same fish and world. A builder can still adjust
the motor. A first-time player can get airborne without seeing one.

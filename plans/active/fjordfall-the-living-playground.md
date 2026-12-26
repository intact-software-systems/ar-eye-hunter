# Fjordfall · The Living Playground

[Original vision](fjordfall.md) · [The Magic of Playing](fjordfall-the-magic-of-playing.md) ·
[Village decision FJ167](../../docs/decisions/fjordfall/fj167.md#fj167) ·
[PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**Everything I create belongs in a world that notices it, plays with it and changes because of it.**

I pull one ear of my purple creature a little higher. It shakes its head.
By the stream a neighbour is waiting with a basket. I lay my drawing of
a long fish across the water. The neighbour walks over its back. I lift
the tail to let a boat pass and the next walker waits. When I come back
tomorrow, I recognise my crooked fish beneath the market stalls.

The milestone is the moment a player sees a consequence they understand
and decides what to make next. A player who spends the afternoon painting
one creature has also had a complete day.

## One place to test the whole idea

Build **Little Fjord Village** as an optional, editable solo project. Start
with a small stream in an existing landscape. Reuse the [crossing and Story Harbour](../../apps/fjordfall/audit/story/crossing.md) and [walk-in buildings](../../apps/fjordfall/audit/wonder/homes.md).
Put the workshop and landing on the near bank, a path to the market on
the far bank and the broken span between them. The waterfall leads uphill
to the forest and mountain path. Leave level ground for whatever the maker
adds. Start with one optional resident. Keep blank worlds and quiet building
one choice away. Opening the village never modifies an existing project.

Keep the same bend in the stream, path, camera marks and original drawings
throughout the work. Compare the approach, the view at hand height and the
far bank after each initiative. The [mill replay](../../apps/fjordfall/audit/playing/journeys.md)
showed why. A visitor could see the wheel and only one wing in portrait.
A useful view here must show both the maker's action and its consequence.

### Delivery order

Run the challenge first. Then deliver **1A** and **2A** together in sequence.
They answer the two biggest questions before expanding the tools or art.
Follow with the remaining hand tools, world responses, village art, creature
lives and adventures. The phase numbers group related work. Each row below
is a separately playable change with a way to judge it. Reorder later work
when a replay uncovers a more important obstacle.

## Phase 0 · The Fjordfall Playability Challenge

**Can someone make something personal, play with it, change a place and
find it again without being taught the menus?**

### 0A · Twenty drawings, one ordinary route

Use a fresh local profile and the visible controls on the current production
build. Keep the [previous twelve](../../apps/fjordfall/audit/playing/sculpture.md)
for comparison. Draw the other eight by hand. Record the intended feature
before seeing the result. Save the strokes and colours of these team-made
examples so a later comparison can use identical input.

| Set                   | Five drawings                                                                  | What to look for                                                             |
| --------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Familiar creatures    | Elephant, dragon, octopus, bird, crab                                          | A trunk stays free, a crooked ear survives and feet and wings meet the body. |
| Strange silhouettes   | Jellyfish, imaginary creature, six-legged pet, one-line scribble, spiral snail | Transparent edges, uneven legs, open curls and asymmetry stay recognisable.  |
| Things to ride or use | Bicycle, sports car, sailboat, chair, teapot                                   | Spokes, separated tyres, sail, seat gap and open handle survive a turn.      |
| Things to build with  | Fish bridge, tall thin tower, hinged gate, hollow cabin, flat painted sign     | A load can pass, a door can open and deliberate flatness survives.           |

For each drawing try to make it beautiful with the ordinary controls. Compare
the untouched result with one chosen edit, turn it through the weakest angle,
give it a familiar and a surprising use, play and reopen it offline. Count
decisions from the final stroke to the first deliberate response. Separate
drawing time, waiting, wrong turns and voluntary play. Record where the maker
wanted to touch and what happened there. Leave advanced tools closed on the
first pass. If stuck, record the exact obstacle before trying an expert rescue.
Keep failed attempts alongside successes.

### 0B · A day with no instructions

1. Build a working village with a home, landing, shop, path and crossing.
   On the baseline use the existing editable harbour. Deliver something,
   change the route and invite a visitor to see the result.
2. Try five ridiculous inventions. Make a walking chair taxi, a flying
   teapot crane, a jellyfish lift, a crab conveyor and a musical drawbridge.
   Each must do a job with a second creation. Record a failure, recovery
   and the first sign the game understood the idea.
3. Visit every destination available from Home and the in-world routes.
   Inventory the visible choices on the tested build. Include the mill,
   forest den, reef and dive, cloud garden, snowy waterfall, valley,
   Secret islands and the adventures. Try an unexpected solution at each,
   leave midway at least once and find the way home. Record when the game
   demands a preset, another project or a specific object.
4. Close the game, return offline and find the original, its variation,
   a friend and a change to the village. Repeat the [bird and car day and dragon journey](../../apps/fjordfall/audit/playing/journeys.md) as controls.

### 0C · Compare, publish and choose

Run the full route at 390 × 844 and repeat on a small 320 × 568 viewport.
Turn to 844 × 390 during an edit and a crossing. Repeat difficult actions
with keyboard, sound off, reduced motion and Low detail. Capture matched
screenshots of paper, default, best edit, play and return. Use short clips
for contact, hesitation, failure and recovery. Label the build, browser,
device, input, settings and recording overhead. Keep evidence outside the
installation.

Publish a twenty-row contact sheet, an invention and destination table
and a chronological account of delight, confusion and frustration. For each
event record intent, visible result, help, taps, elapsed time, recovery and
the next voluntary action. Label reviewer impressions separately from observed
player behaviour. Have two reviewers independently judge recognisability,
control and cause and effect. Preserve disagreements. Prioritise lost work,
blocked exits and unsafe movement, then repeated confusion, then polish.
Replay the affected rows after each fix. Repeat the whole challenge after
phases 4 and 10.

Run the [first-time player trial](../../apps/fjordfall/audit/worth-showing/field-trial.md)
separately with five willing makers on real phones and the agreed permissions.
Use its five-minute prompt and separate 30-second simple-mark trial. Observe
unaided responses, requests for help, spontaneous second uses and returns.
Report anonymous counts and uncertainty only. Keep personal art, photos,
names and recordings out of the repository. Until sessions exist, report
these outcomes as unknown. Scripted runs can continue independently.

## Initiative 1 · The Power of My Hands

### Phase 1 · Change a toy where it stands

**1A · Touch it and change it.** In solo Play, tap an editable drawing and
choose **Shape**. Offer the same action from the keyboard selection menu.
Pause the interaction, keep the toy in context and reuse [Shape by touch](../../apps/fjordfall/audit/playing/touch.md).
Drag a highlighted tip with an offset handle so the finger leaves the edge
visible. Show the change immediately. Offer step buttons, Keep and Cancel.
Keep gives a brief reaction and restores the playing view. Undo reverses
that edit in one action. Retain the full workshop for detailed work.

- First record the existing route through Edit and back. Add a failing
  visible-control replay for the shortcut and a test for an edit that
  would detach a working joint. Reuse the [shape checks](../../tests/playwright/fjordfall/shape-handle.spec.ts).
- Try dragon, elephant, car, octopus and scribble. Target one tap to select,
  one to Shape, one drag and one to Keep. Compare the original stroke,
  unaffected paint, pivots, role, camera and player position. A blocked
  edit explains why and leaves the last valid preview available.
- Cancel, rotate, interrupt, fail a save, retry, undo and reopen offline.
  Require no lost work and an unobscured handle at both phone widths.
  Offer a still response under reduced motion. Begin with stationary solo
  creations. Keep active rides and visitor edits on their existing safe paths.

| Slice                   | Player experience                                                            | Evidence to keep                                                             |
| ----------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1B · Squash and stretch | Pull a long nose, squash a body or curl a tail while holding its base still. | Compare the opposite edge, holes and joints before and after undo.           |
| 1C · Draw into space    | Start on the skin, sketch a horn or handle and turn the view to set depth.   | The handle is open from the side. A cancelled stroke leaves no stray blocks. |

### Phase 2 · Teach by doing

| Slice                  | Player experience                                                                           | Evidence to keep                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1D · Snap where I mean | Bring a wheel or wing near a body. Highlight a working pivot and let the maker override it. | Spin the wheel before attaching. Detach without damaging either drawing.                     |
| 1E · Show me the move  | Guide a tail through a wag, replay it and keep a short editable movement.                   | Compare one slow and one quick wag. Preserve earlier tracks unless replacement is confirmed. |
| 1F · Try it alive      | Walk, flap or steer during the preview and return to the same spot to refine the result.    | Switch between direct editing and precise tools. A rejected change never becomes live.       |

## Initiative 2 · A World That Responds

### Phase 3 · Let someone use what I made

**2A · Build a bridge and watch them cross.** A neighbour with a basket
wants to reach the far bank. Show the destination through a glance and a
recognisable stall. Let the player draw or reuse any suitable creation
from Quick build and place it across the stream. Offer **Use as crossing**
when intent is unclear. A name, colour or suggested role alone never grants
passage.

The current courier can already [find a nearby straight deck](../../apps/fjordfall/audit/story/crossing.md).
First replay that success. Then reproduce the gap with an ordinary player
drawing and an unassigned resident. Extend the existing walk and support
checks to discover a usable crossing locally. Keep the search bounded to
this stream and one walker. Start with a straight, level span.

- Prove the walker waits before placement, crosses on a broad fish or
  plain plank and delivers the basket. A painted shadow, narrow strip,
  raised tail, gap or blocked exit fails safely. Show where support ends
  on request. The player can ignore the invitation.
- Check support for the whole footprint and both approaches. Move, reshape
  or remove the span before and during use. Stop new entries immediately.
  Return a stranded walker to the last safe bank without a duplicate delivery.
- Save the chosen crossing and destination with the project. Recheck the
  route on return. A reopened world uses the surviving deck and forgets a
  removed one. Undo restores passage. Keep the basket, walker and span
  readable together in portrait. Repeat with residents disabled.

| Slice                    | Player experience                                                              | Evidence to keep                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 2B · Give it a purpose   | Offer simple, reversible uses such as seat, shelter, crossing and light.       | A chair works for a small friend. A giant needs a larger seat. Removing the role stops new visits. |
| 2C · Paths people choose | Link a doorstep, road, bridge and harbour. A traveller chooses a usable route. | Block the short way, reopen it and compare the next journey. A walker never cuts through a wall.   |

### Phase 4 · A village grows around the player

| Slice                  | Player experience                                                                                  | Evidence to keep                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 2D · A place to gather | A garden draws butterflies, a fountain attracts animals and a playground invites play.             | Move a garden and watch visits follow. Cap visitors and preserve quiet mode.                      |
| 2E · Open for business | Let a resident use a table at a café, a boat call at a landing and a vehicle follow a marked road. | The same boat waits at a closed span and reaches the dock when it opens.                          |
| 2F · My change stays   | Preview a market visit after a delivery. Let the player keep stalls, rearrange them or decline.    | Return offline and undo the kept change. A guest visit never silently changes the host's village. |

## Initiative 3 · Beautiful Little Worlds

### Phase 5 · Give the fjord a recognisable silhouette

| Slice                           | Player experience                                                                        | Evidence to keep                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 3A · The view from the workshop | Frame the player's drawing, broken span and destination from the near bank.              | A narrow screen reveals the relationship before a camera adjustment. Repeat the visitor mill view. |
| 3B · A handmade shoreline       | Combine rounded rocks, moss, grasses, flowers, pines and distant ridges around the path. | Compare the same bend on Low and High. Feet meet the path and scenery leaves exits visible.        |
| 3C · Follow the water           | Read the stream through ripples, foam, falling water and reflections.                    | A player can see a gap in the bridge at noon and dusk with sound and motion off.                   |

### Phase 6 · Make the drawing belong

| Slice                      | Player experience                                                                                    | Evidence to keep                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 3D · A light in the window | Warm cabins, lanterns, snow and aurora make the same village recognisable by night.                  | Compare daylight, rain and night. Keep fixed daylight for editing and one readable route home.                        |
| 3E · Toys with weight      | Improve generated edges, surface joins, contact shadows and the feel of sand, ice, grass and boards. | Replay the chair, car and flat sign. Preserve paint and holes. Show a footfall without moving the collision boundary. |
| 3F · The village moves     | Give a resident a readable wave, a bird a landing and working machinery a visible rhythm.            | A distant pose and close-up agree. Missing assets and reduced motion leave each signal understandable.                |

**Art direction.** Build a Nordic miniature around the player's colours.
Reuse the [selected scenery, wildlife, Pip and fitted parts](../../apps/fjordfall/game-assets.json)
first. Use Blender for a matched reference study of the shore, a modular
cabin and one resident's pose. Ship a new reusable rigid model or short clip
only where the comparison shows an improvement at play distance. Keep
personal geometry editable on device. Let game rules own pivots, routes,
collision and outcomes. Follow the [asset pipeline](../../scripts/prepare-game-assets/README.md)
and compare in Asset Studio and the live scene. Check affected games, rights,
source revisions, exports, missing downloads and detail changes. Defer new
rigging infrastructure and optional art packs until a measured need exists.

## Initiative 4 · My Creatures Have Lives

### Phase 7 · Friends with preferences

| Slice                   | Player experience                                                         | Evidence to keep                                                                        |
| ----------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 4A · My favourite toy   | A friend chooses a familiar toy and invites the player to join.           | Swap two toys, put one away and call the friend back. No choice blocks the player.      |
| 4B · Learn by watching  | A creature tries a demonstrated gesture and offers to remember it.        | Ignore, teach or forget it. Existing favourite tricks survive a rejected lesson.        |
| 4C · My kind of weather | A shy creature seeks cover while a playful one splashes or explores snow. | Compare two personalities in the same rain. Both can reach home and answer immediately. |

### Phase 8 · A little community

| Slice                   | Player experience                                                                         | Evidence to keep                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 4D · Neighbours at play | Friends visit porches, invent a chase, join a dance or watch from a roof.                 | Stop, recall or remove one participant. The others resume a safe activity.            |
| 4E · Remember our day   | A friend revisits a meaningful spot, repeats a trick or brings a keepsake from an outing. | Move the landmark, decline a gift and reopen offline. Respect forgotten associations. |
| 4F · Follow me          | A friend occasionally leads the player to something they can change or explore.           | A bird points out a blocked landing. Ignoring it ends the invitation quietly.         |

Build from [Little Lives](../../apps/fjordfall/audit/playing/lives.md).
Start with one active pair. Increase the crowd only when measured on a
busy village route. Give every activity an interruption, safe fallback
and quiet option. No hunger clocks, absence penalties, compulsory care,
offline chores or autonomous changes to a player's drawing.

## Initiative 5 · Adventures of My Own

### Phase 9 · Discover the problem first

| Slice                   | Player experience                                                                              | Evidence to keep                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 5A · A friend up a tree | Discover a stranded creature while walking. Make a ladder, crane, trampoline or flying rescue. | Two physically different rescues bring the friend to safety without choosing a solution in advance.  |
| 5B · Across the water   | Encounter a flooded street or stranded boat. Try a ferry, raised platform, bridge or pump.     | Judge safe arrival. Permit a strange invention, interruption and a dry escape.                       |
| 5C · Wake the village   | Restore power at the mill or wake a sleeping giant with music.                                 | A windmill and a hand-cranked drawing both drive the mechanism. A quiet visual signal shows success. |

### Phase 10 · Make a story worth sharing

| Slice                        | Player experience                                                                                  | Evidence to keep                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 5D · Beyond the falls        | Search for a lost animal or cross the mountain by cable car, tunnel or flight.                     | Follow tracks or scout from above. Return with the companion and the original creation.                    |
| 5E · The village celebration | Turn a restored crossing into a market, concert or parade using the player's inventions.           | Solo play works. A trusted visitor can contribute a reviewed copy. Leaving keeps private originals intact. |
| 5F · My challenge for you    | Use the story editor to choose a goal, rehearse it and invite another maker to solve it their way. | A visitor succeeds with an unexpected tool. Reset the rehearsal and reopen the host's untouched original.  |

Keep [Discovery trails](../../apps/fjordfall/audit/playing/trails.md) as
guided examples. In the village, test the outcome in the world. For a
rescue, check who arrived safely. For a mill, check whether power reached
the shaft. Offer a hint on request. Preserve the freedom to walk away,
draw something unrelated or finish an adventure alone.

## How to decide what ships

- **Ownership.** Keep a reversible local preview, explicit Keep, Cancel and
  Undo. Separate authored changes from temporary play. Respect [FJ166](../../docs/decisions/fjordfall/fj166.md#fj166)
  for independent copies and host review. Test old saves, export, interrupted
  saves, offline return, guest disconnect, decline and reconnect.
- **Performance.** The [last combined install](../../apps/fjordfall/audit/playing/journeys.md)
  measured 1,933,200 compressed response bytes. Keep the full first visit
  below 2,000,000 in Chromium and WebKit, including offline installation.
  Recover space before expanding the core. Compare frame intervals and input
  response on the same walk and camera turn on Low and High. Measure real
  phones separately. Never defer a required asset past installation.
- **Evidence per slice.** Reproduce the gap first, write a failing behaviour
  test and make the smallest playable change. Exercise the visible controls,
  validate the affected app and compare the same scene before and after.
  Ask one independent reviewer to judge the player experience and another
  to inspect correctness, ownership and reuse. Reproduce findings in tests,
  fix and repeat the review. Publish evidence, decisions and remaining
  uncertainty on the same PR as each coherent slice lands.
- **Final replay.** Take the crooked creature from paper to the stream.
  Shape the ear, build the fish crossing, lift it for the boat, welcome a
  visitor, keep the market and come home offline. Show what the maker chose,
  what the world did in response and what survived. Repeat with residents
  off. Publish where players needed help and what they chose to do next.

## Implementation and replay

The [Playability Challenge](../../apps/fjordfall/audit/playground/README.md)
records the starting build, failed attempts and repeated journeys. The
five initiatives now meet in **Choose world → Little Fjord Village**.
The village is an optional project. Existing saved villages retain their
own objects. Start a fresh village to see the complete set of landmarks.

| Phases | How to try them                                                                                                          | Evidence                                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | Compare the twenty drawings, ridiculous inventions and destination attempts at both widths.                              | [Drawing sheet](../../apps/fjordfall/audit/playground/drawings.md) and [routes](../../apps/fjordfall/audit/playground/destinations.md)                                                                                                                                                                           |
| 1–2    | Tap a stationary drawing in solo Play, choose Shape, then Keep or Cancel. Open the workshop for fitted parts and motion. | [Hand tools](../../apps/fjordfall/audit/playground/hands.md)                                                                                                                                                                                                                                                     |
| 3–4    | Open Quick build → Village. Fit a fish or lay a plank. Follow Pip, preview stalls and open the harbour.                  | [Village and boat](../../apps/fjordfall/audit/playground/village.md)                                                                                                                                                                                                                                             |
| 5–6    | Compare the banks, move the market, wait for night and follow a landing bird.                                            | [Framing](../../apps/fjordfall/audit/playground/workshop-view.md), [shore](../../apps/fjordfall/audit/playground/shore.md), [light](../../apps/fjordfall/audit/playground/windows.md), [surfaces](../../apps/fjordfall/audit/playground/weight.md) and [motion](../../apps/fjordfall/audit/playground/motion.md) |
| 7–8    | Wave with a companion, choose whether to teach it and set up a meeting by a favourite toy.                               | [Friends](../../apps/fjordfall/audit/playground/friends.md)                                                                                                                                                                                                                                                      |
| 9–10   | Find the owl, flooded street, giant and hare. Rehearse a village celebration and share a separate copy.                  | [Concert](../../apps/fjordfall/audit/playground/adventures.md) and [FJ168](../../docs/decisions/fjordfall/fj168.md#fj168)                                                                                                                                                                                        |

The independent field trial and sustained physical phone measurements
remain open. Automated replays cannot answer whether a first-time player
will find these choices unaided.

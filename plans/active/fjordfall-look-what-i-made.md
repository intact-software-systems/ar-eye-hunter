# Fjordfall · Look What I Made

**A creative toy with powerful tools.** Within five minutes, a new player
should have something they made, something it can do and someone they want
to show. A player who prefers to keep drawing should be able to do just that.

Imagine a child drawing a crooked yellow boot with a purple star. It takes
two wobbly steps. The child stretches one ear, adds a glass eye and names
it Pipkin. Later Pipkin brings a shell to a cave entrance. Behind the tide
gate is a flooded workshop. The child builds a springy cart to bring the
shells home, then turns the route into a game for a friend.

Use the boot throughout development to see whether the five initiatives
work together. Always try a second, very different drawing. A solution
that only works for the boot misses the point.

## Play the five initiatives in PR #1181

The [player guide](../../apps/fjordfall/look-what-i-made.md) walks through all
30 slices. The [Fjordfall decisions](../../docs/decisions/fjordfall.md)
record the choices behind them, from FJ118 through FJ147.

| Start here                                                                                      | Try this                                                                                                              | What to watch                                                                        |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [The first five minutes](../../apps/fjordfall/look-what-i-made.md#the-first-five-minutes)       | Draw a boot, wake it, step ashore, invite it along and return offline.                                                | Can a new player find the boot again and keep a private postcard?                    |
| [Extraordinary creations](../../apps/fjordfall/look-what-i-made.md#extraordinary-creations)     | Give a trout a sharp fin, textured side and an eye of its own.                                                        | Does it still look like the drawing when it turns?                                   |
| [Truly living companions](../../apps/fjordfall/look-what-i-made.md#truly-living-companions)     | Repeat a trick, revisit a shared discovery and play pass with two friends.                                            | Can the player recognise the memory and choose when to stop?                         |
| [A world worth exploring](../../apps/fjordfall/look-what-i-made.md#a-world-worth-exploring)     | In a spare world, try Sandbox. Use the boot as a switch and return to the open gate.                                  | Can the player find the cave, follow the island signals home and reverse the change? |
| [The ultimate building toy](../../apps/fjordfall/look-what-i-made.md#the-ultimate-building-toy) | Fit a hinge, tune a loaded cart, thread a pulley, run the factory, teach a route and turn the shell walk into a race. | Can a friend take a second turn without coaching?                                    |

The cart carries a miniature of its drawing. The factory is an editable
example with a size sensor and a returning pair of shells. Route teaching
uses a finger or pointer on the landscape. The race uses the existing five
shells and supports taking turns on one device. These are separate ways to
play. Players can go straight from the shell walk to making a race.

Automated checks establish that these paths work in the tested scenarios.
The five-minute target, independent discovery, drawing ownership and the
ease of passing the game to a friend still need observation. Sustained
phone performance and touch precision also need physical-device trials.

## Recommended order

| Initiative                   | What the player should feel       | Why it comes here                                                         |
| ---------------------------- | --------------------------------- | ------------------------------------------------------------------------- |
| 1. The First Five Minutes    | “I did that myself.”              | Find out where the first drawing loses momentum before adding more tools. |
| 2. Extraordinary Creations   | “Nobody else made one like mine.” | Make shape, material and movement reflect the player's choices.           |
| 3. Truly Living Companions   | “It knows what we did together.”  | Give those choices meaning through a relationship.                        |
| 4. A World Worth Exploring   | “I wonder what’s behind that.”    | Give player and companion places to discover and change.                  |
| 5. The Ultimate Building Toy | “I invented a game. Come try it.” | Turn the places and activities players love into things they can build.   |

The [previous five journeys](fjordfall-the-magic-of-making.md#play-the-five-ideas-in-pr-1181)
are the starting point. Each numbered slice below should leave something
playable. Only the first two have a fixed implementation brief. Before
starting another pair, compare the latest experience with the story above.
Keep, change or drop a proposal according to what players can already do.

## 1. The First Five Minutes

**Recommended path.** Open on a living lagoon with a place to draw in
reach. Keep the first stroke free of setup, login, compulsory tutorials
and decisions about worlds. Preserve the existing route straight to Play
and the returning player's Continue action. The five minutes are a design
target. Never put a countdown in the game.

### Phase 1A · From Home to a moving drawing

#### Slice 1.1 · One tap to my first mark

- **Baseline.** [Home](../../apps/fjordfall/src/home/home-screen.tsx)
  offers Start drawing. The [oval journey](../../tests/playwright/fjordfall/drawing-ideas.spec.ts)
  then chooses Draw mine. Record the taps, time to first mark, usable
  drawing area and wrong turns on a clean profile before changing it.
- **Build.** On first use, Start drawing opens the existing ready-to-draw
  paper with a visible pen and colour. Keep Try the trout, tracing and a
  blank start within reach without covering the paper. Let a tap make a
  dot. Keep a deliberate way back to the lagoon.
- **Prove.** From a fresh launch, one action before drawing is enough.
  Draw at the centre and near the edge, undo and redo, leave and return
  offline. Verify the pixels and active tool. Try a starter separately.
  With a saved draft, confirm Continue still restores it and beginning
  another drawing cannot silently replace it.
- **Reconsider if** the shorter route hides examples or makes accidental
  marks harder to undo. Try an inline example beside the paper before
  adding another choice screen.

#### Slice 1.2 · Watch my mark wake up

- **Baseline.** Compare [choosing an idea](../../apps/fjordfall/src/drawing/drawing-ideas.tsx)
  with [previewing a swim](../../tests/playwright/fjordfall/first-swim.spec.ts).
  Count the decisions between finishing an original mark and seeing that
  same mark move. Check the current 3D preview before adding a control.
- **Build.** After the first visible mark, offer one optional **Wake up**
  action beside the canvas. Use the existing model preview to show a
  temporary copy taking a tiny step or bobbing. Let the player tap to
  repeat, pick another movement or go straight back to drawing. Keep
  existing shape and behaviour choices available. A suggestion never
  paints over the drawing or places a copy on its own.
- **Prove.** One tap from the paper produces a recognisable response for
  a dot, an open line, a filled oval and the starred boot. Compare colours,
  gaps and silhouette before and after. A still pose and a visible response
  work without sound or motion. Cancel leaves layers, undo history and
  placed objects intact. Keep one movement, place once, reopen offline and
  find exactly one playable copy. An empty drawing offers a way to start.
- **Reconsider if** players mistake the preview for a save or prefer
  finishing their picture first. Move the invitation out of the way and
  make the distinction between preview and placement visible.

### Phase 1B · Play before reading instructions

| Slice                       | Player outcome                                                                | Evidence to look for                                                                       |
| --------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1.3 · Step ashore           | Release a copy beside the lagoon in a safe spot, or choose a different world. | The player can find the copy immediately and return to the same paper.                     |
| 1.4 · Show me what I can do | A nearby ripple, perch or ramp invites one action suited to the creation.     | A player discovers a movement through play. Ignoring the invitation leaves free play open. |

### Phase 1C · A reason to come back

| Slice                  | Player outcome                                                                                 | Evidence to look for                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1.5 · First friend     | A resident offers a greeting. Invite the drawing along, leave it here or keep the world quiet. | The player understands which character is theirs and can change their mind.                             |
| 1.6 · Look what I made | Return to the drawing in context and optionally take a private postcard.                       | After an offline restart the player can find, change and show the creation without publishing anything. |

**First play study.** Give a beginner a phone and say “Make something
you’d like to play with.” Let them choose the subject. Note first mark,
first movement, first self-directed action, requests for help and where
they stop. After five minutes ask “What did you make?” and later “Can you
find it again?” Record only anonymous counts and observations. Separate
unaided success from prompted success. Prioritise the earliest recurring
obstacle before expanding the next phase.

## 2. Extraordinary Creations

**Recommended path.** Start with the player's silhouette and preserve
its oddities. Extend [the workshop](../../apps/fjordfall/the-magic-of-making.md)
with reversible suggestions. Let a player compare two looks on their own
drawing before opening detailed controls. Keep the block style available.

### Phase 2A · Shape from every angle

| Slice                       | Player outcome                                                                      | Evidence to look for                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 2.1 · Soft where it matters | Round a belly while keeping ears thin, handles open and corners deliberately sharp. | A rotated mug, animal and machine keep their distinctive outlines and useful holes.                              |
| 2.2 · Shape by touch        | Pull a cheek or taper a tail directly from a side or top view.                      | One local edit leaves the opposite side, paint and attached details predictable. Undo restores the earlier form. |

### Phase 2B · Character in the details

| Slice                   | Player outcome                                                                                             | Evidence to look for                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 2.3 · Living surfaces   | Brush directional fur, overlapping feathers or scales across a seam. Try polished metal on the same shape. | The stripe still belongs to the player. Low graphics quality keeps the pattern readable.  |
| 2.4 · A look of its own | Set eye depth, gaze and highlights. Move one eye independently or give an object a single lens.            | Expressions read at play distance on pale and dark bodies, with reflections disabled too. |

### Phase 2C · Parts that fit and move

| Slice                        | Player outcome                                                                                          | Evidence to look for                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 2.5 · Find a place for wings | Preview likely joints for wings, feet, ears and accessories. Drag a suggestion elsewhere or decline it. | Asymmetric and tiny drawings get a usable fit or a clear way to place a part by hand. |
| 2.6 · Make it move my way    | Bend a neck, fold a wing or teach a tail to follow a turn. Reuse the idea on a vehicle or house.        | Contact, balance and joint limits remain convincing in motion and after reopening.    |

Use Blender for reusable parts and rigs that benefit from authored motion.
Fit them to player geometry locally. Try one small interchangeable family
before expanding the collection. Count useful combinations by asking
players to make a second visibly different result from the same mark.
Avoid a large up-front asset download just to increase the catalogue.

## 3. Truly Living Companions

**Recommended path.** Extend [existing friendships](fjordfall-a-world-that-remembers-me.md)
with small, explainable reactions. Let the player interrupt, redirect or
forget a preference. Keep personality independent of progress and rewards.

### Phase 3A · I can read my friend

| Slice                     | Player outcome                                                              | Evidence to look for                                                                                  |
| ------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 3.1 · Notice and respond  | A companion looks towards a nearby invention, pauses and invites attention. | A player can tell what caught its eye without reading a caption. A still cue works too.               |
| 3.2 · Believable movement | Feet settle on slopes, wings bank and fins turn through water.              | A change of terrain or travel mode keeps the companion close without snapping or blocking the player. |

### Phase 3B · Our shared history

| Slice                        | Player outcome                                                             | Evidence to look for                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 3.3 · A favourite game       | Repeated choices shape a gentle preference for a toy, trick or place.      | Two otherwise identical companions develop different habits. A new choice can replace a favourite.     |
| 3.4 · Remember the adventure | A companion recalls a specific shared event near its keepsake or landmark. | The correct friend recognises the event after reload. A friend who stayed home has no invented memory. |

### Phase 3C · Life between invitations

| Slice                    | Player outcome                                                              | Evidence to look for                                                                           |
| ------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 3.5 · Curious neighbours | Friends investigate a harmless creation and invite each other to play.      | A shy friend can decline. An unattended machine never starts because a companion looked at it. |
| 3.6 · Play together      | Join a spontaneous game, call a friend home or pause the activity to build. | Stopping is immediate, a quiet world stays quiet and absence carries no penalty.               |

## 4. A World Worth Exploring

**Recommended path.** Make one short loop worth revisiting before adding
more islands. Build on [the island playground](../../apps/fjordfall/player-guide.md#explore-the-island-playground).
Give every destination a landmark, a question and a change the player can
recognise from a distance.

### Phase 4A · Follow a clue

| Slice                  | Player outcome                                                                      | Evidence to look for                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 4.1 · The singing cove | Follow a visible trail of shells and a soft echo from the harbour to a hidden cave. | A first-time explorer can locate the entrance with sound muted and find the way out. |
| 4.2 · Beneath the tide | Swim, pilot a drawing or open a dry passage into an underwater kingdom.             | Each route offers a discovery and a safe way home, even without a companion.         |

### Phase 4B · A landscape that changes

| Slice                      | Player outcome                                                                   | Evidence to look for                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 4.3 · Weather opens a path | Rain fills a channel, frost bridges a pool or a seasonal bloom reveals a secret. | Players can revisit the conditions during play without waiting for a real date or losing access to home. |
| 4.4 · Follow the wildlife  | Animals shelter, migrate and leave clues that reflect local weather.             | Their behaviour leads to an optional place or puzzle and remains legible with fewer animals on screen.   |

### Phase 4C · Leave a mark

| Slice                  | Player outcome                                                                              | Evidence to look for                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 4.5 · The tide gate    | Solve an environmental puzzle by lifting, diverting water or signalling a friend.           | A player-made device leaves a visible, reversible change after saving and returning. A reset cannot erase unrelated builds. |
| 4.6 · A second horizon | Discover a contrasting island by its silhouette, wildlife and local building possibilities. | Players describe a reason to return to each island and can navigate between them without a quest list.                      |

## 5. The Ultimate Building Toy

**Recommended path.** Begin with a cart that can cross the cove. Build on
[working inventions](../../apps/fjordfall/player-guide.md#working-inventions)
and [signals](../../apps/fjordfall/player-guide.md#trace-a-signal). Keep the
simple action visible and reveal precise controls when someone asks for them.

### Phase 5A · Build by hand

| Slice                         | Player outcome                                                                           | Evidence to look for                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 5.1 · Snap and test           | Bring two drawings close, see the intended connection and choose a fixed joint or hinge. | A misplaced connection is reversible. Free placement remains available and neither original is damaged. |
| 5.2 · A cart for rough ground | Add steering and suspension, attach a trailer and try the cart on the same uneven route. | The player sees why the load tipped and can change one part to improve the next run.                    |

### Phase 5B · Machines that cooperate

| Slice                  | Player outcome                                                                    | Evidence to look for                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 5.3 · A working pulley | Run a rope through a pulley, raise a gate and release the load safely.            | Slack, tension and travel limits are visible. Detaching or resetting leaves no stranded cargo.       |
| 5.4 · A shell factory  | Link a feeder, sensor, sorter and delivery cart into a repeating production line. | A full destination pauses the line. Clearing a jam resumes it without duplicating or losing a shell. |

### Phase 5C · Invent a game

| Slice                  | Player outcome                                                                                                           | Evidence to look for                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| 5.5 · Teach by showing | Demonstrate a route or action to a creature or machine. Combine it with a visible condition and test one step at a time. | The player can explain what triggered an action, stop a loop and change one step without rebuilding.                               |
| 5.6 · Come try my game | Turn the shell run into a race, rescue or cooperative puzzle with a start, objective, finish and reset.                  | A friend can play twice without the author explaining the rules. Reset restores the course while preserving the original drawings. |

## Evidence and release choices

- **Follow one drawing all the way.** At each phase revisit the boot and
  a fresh example. Compare creation, play, save, offline return and undo.
  Before adding a feature, demonstrate the missing behaviour in the current
  game. If the existing route works, improve discovery or move on.
- **Keep the phone central.** Compare portrait and landscape at 320 × 568
  and 390 × 844 and their rotations, plus desktop. Check touch targets,
  drawing area, keyboard access, contrast, muted audio and reduced motion.
  On physical phones measure input delay, frame times and heat during a
  sustained visit. Browser emulation and human observations answer different questions.
- **Protect offline play.** Compare a fresh production install with the
  [previous measurement](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7839637551)
  of 2,184,403 compressed response bytes. Explain growth per asset. Keep
  2 MB as an aspiration. Reopen offline and use every installed creation.
  Additional collections should show download size and offline availability.
- **Keep control with the player.** Preserve [the explorer](../../apps/fjordfall/the-magic-of-making.md#my-explorer)
  and personal work across journeys. Preview exactly what a visitor can see,
  save or edit. Keep room roles separate from [giving an editable drawing](../../apps/fjordfall/player-guide.md#give-one-drawing-to-a-friend).
  Test a second browser, a spectator and a disconnected guest before widening shared play.
- **Review each slice.** Demonstrate the result with visible controls.
  Check simulation and saved state at their existing owners. Have separate
  reviewers examine the player goal and the PR. Reproduce defects before
  fixing them and repeat review. Record tradeoffs and results in the PR.
  If a slice makes the earlier journey harder, keep the earlier route usable
  while revising the new interaction.

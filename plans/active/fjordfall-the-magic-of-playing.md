# Fjordfall · The Magic of Playing

[Original vision](fjordfall.md) · [The Wonder of Creation](fjordfall-the-wonder-of-creation.md) ·
[Creation Challenge replay](../../apps/fjordfall/audit/challenge/replay/README.md) ·
[Product decision FJ165](../../docs/decisions/fjordfall/fj165.md#fj165) ·
[PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**Everything I create feels wonderful to look at, wonderful to touch and wonderful to play with.**

The [implementation report](../../apps/fjordfall/audit/playing/README.md)
links each phase to its comparisons, playable controls and checks.
The [two return journeys](../../apps/fjordfall/audit/playing/journeys.md)
cover a dragon at the mill and the original bird and car route.
Physical phone measurements and the first-time player trial remain open.

I draw a purple dragon with ears as long as its legs. I turn it sideways,
pull its nose forward and leave one ear crooked. When it lands, its feet
touch first. The ears bob once more. My dragon hears splashing and walks
over to the stream. I wonder if those ears would make good paddles.

I try it. My first dragon is still waiting on the bank.

That last experiment is the ambition of [Anything I draw comes alive](fjordfall-living-drawings.md).
A maker recognises a personal choice in motion and invents a second use for
the same drawing. A player who stops after making one beautiful object has
also had a complete experience.

## Where to start

The [original audit](../../apps/fjordfall/audit/challenge/README.md) brought
24 drawings into Play. Its editorial assessment of 10 strong, 10 mixed and
four weak results predates the fixes. The [repeat drive](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rolling.jpg)
shows a car moving on painted wheels. From behind, the body still reads
like a thin panel. One view cannot tell us whether the culprit is geometry,
lighting, pose or camera. Start by separating those effects.

Take the **Sculpture Challenge** and **Animation Challenge** together, in
that order, before expanding the workshop. Both use the same twelve drawings.
Then improve form, movement, companion behaviour, creative reuse and finally
exploration. This puts The Endless Toybox ahead of new destinations so each
new place can reward an invention. The first two slices below are ready to
run. Later slices describe playable outcomes and acceptance examples.
Reorder them when a comparison reveals a more important obstacle.

## Phase 0 · See what the player sees

### 0A · The Sculpture Challenge

Use [the original twelve](../../tests/playwright/fjordfall/drawings/sketches.ts) and
[the second set](../../tests/playwright/fjordfall/drawings/subjects.ts)
for elephant, dragon, octopus, chair, sailboat, crab, bird, jellyfish,
bicycle and the imaginary creature. Draw a low sports car with an off-centre
stripe and a teapot with an open handle to complete the set. Keep the exact
paper and colours for the next slice. Record one feature to protect before
looking at the generated shape, such as the gap under the chair seat.

1. Use visible controls on a fresh project. Save paper, untouched Make 3D,
   one voluntary refinement and the placed version. Count decisions after
   the last stroke separately from drawing time.
2. Compare front, side, rear and top at matched scale under fixed daylight.
   Turn the model slowly through the awkward angles. Repeat the weakest
   view with Plain and the chosen surface, then at actual play distance.
3. Identify which mark survives, what disappears and the first angle where
   it happens. Describe silhouette, depth, openings and legibility separately.
   Check whether the existing tools can repair it, then undo and reopen.
4. Use 390 × 844 for the set and repeat the hardest cases at 320 × 568 and
   844 × 390. Include keyboard and reduced-motion paths. Record hardware
   observations separately from browser emulation.

**Result to publish.** A twelve-row contact sheet with the default, best
single edit, weakest angle, cost and verdict for each. Two reviewers judge
the pictures independently and retain disagreements. Identify the most
common visible failure and at least one drawing that would be harmed by a
blanket fix. A deliberately flat sign is a useful extra control.

### 0B · The Animation Challenge

Reopen those same twelve creations. Use one familiar role and one surprising
role per drawing, such as a walking chair and a swimming chair. Keep the
same scale, speed, route and camera for each before and after comparison.

1. Record short clips of rest, start, turn, interaction, stop and recovery.
   Include a slope, a bank, a tight corner and a landing where applicable.
   Pair each clip with stills at contact and maximum bend.
2. Follow the painted point that leads the motion. Check foot sliding,
   wheel travel, unwanted body penetration, floating riders, joint gaps,
   delayed responses and movement after stop. Check reversals and interruptions.
3. Compare the workshop, Play and a reopened save. Repeat a difficult move
   with fitted parts disabled and with reduced motion. Record frame times
   on the actual device used. Keep recordings outside the game bundle.

**Decision.** If the problem is visible at rest, fix form or framing first.
If the still reads well and the moving part slips, fix its pivot or timing.
If only one fitted part fails, isolate that asset. Publish paired evidence
and select the smallest correction with a repeatable failing case. Repeat
the affected clips after the correction and keep a successful counterexample.

## Initiative 1 · Beautiful from Every Angle

**Question.** Can I turn my drawing around and still recognise the thing I imagined?

### Phase 1 · Give the drawing volume

| Slice                  | Player experience                                                                                                     | Evidence to keep                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1A · A body with depth | Compare the original with one suggested volume in Try shapes. Let a broad body round out while narrow tips stay slim. | The sports car has a cabin from behind. The stripe survives. A flat sign can stay flat.          |
| 1B · Open spaces       | Preserve deliberate holes and separation as neighbouring parts gain depth. Let the maker correct an ambiguous gap.    | See through the teapot handle, between chair legs and under an arm after reopening.              |
| 1C · My other outline  | Optionally draw a side or top guide using the existing view tools. Show where it changes the shape before applying.   | A long boat tapers towards its bow. An incompatible outline leaves the last good preview intact. |

### Phase 2 · Make one unmistakably personal edit

| Slice                    | Player experience                                                                                                                               | Evidence to keep                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1D · Tug and bend        | Extend Shape by touch to pull out a trunk or curl a tail with the opposite side held still.                                                     | The selected tip remains visible under a finger. Keyboard, cancel and undo reach the same result.      |
| 1E · A pair or a one-off | Mirror a chosen ear, paw or wheel across a visible axis. Break the link to make one different.                                                  | The crooked ear stays crooked. Moving a wheel preserves its working centre.                            |
| 1F · Edges and materials | Compare softer joins and crisp edges in the same view. Start with clay, plush and painted wood, then test enamel, glass and metal where useful. | Eyes and small marks remain legible in daylight and dusk on Low. Keep and reopen reproduce the choice. |

Use the [existing shaping comparisons](../../apps/fjordfall/audit/wonder/shapes.md)
as controls. Keep suggestions local and optional. No drawing has to resemble
a known animal. Preserve paint, holes, scale, handmade animation and the
editable paper. Show any destructive conflict before accepting an edit.

## Initiative 2 · The Joy of Movement

**Question.** Can I tell how heavy or lively my creation is just by seeing it move?

### Phase 3 · Make contact believable

| Slice                   | Player experience                                                                                          | Evidence to keep                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 2A · Weight and balance | A chosen light or heavy feel changes anticipation, lean and settling. Steering still responds immediately. | Matched starts and abrupt stops finish at the same gameplay position.                      |
| 2B · Feet and wheels    | Select contact points for steps, crawling, steering and wheel spin. Let an unmarked object glide.          | A crab crosses a slope and a car reverses without skating, double wheels or inverted spin. |
| 2C · Ride with me       | Adjust seat and grip on a drawing. Let the rider lean with turns and settle after a bump.                  | A tall and a tiny rider board, transform, land and exit clear of the body.                 |

### Phase 4 · Give each movement character

| Slice                       | Player experience                                                                                             | Evidence to keep                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 2D · Air and water          | A bird gathers itself, banks and folds its wings. A fish bends through a turn. A jellyfish pulses and coasts. | Reverse mid-turn, meet the shore and land early without a snap. A flying teapot works too. |
| 2E · The last little wobble | Let the maker pick floppy ears, a trailing scarf or a springy antenna. Offer stiffness and a still option.    | The tip settles after the body and rests without jitter. Hand-keyed tracks keep priority.  |
| 2F · My way of moving       | Play a favourite movement on a second creation and adjust it there. Show missing joints before copying.       | A robot borrows a bird’s hop without acquiring wings or changing the bird.                 |

Use movement already produced by the game to drive presentation. Preserve
collision, steering, scoring, interaction reach and multiplayer outcomes.
A missing visual attachment must never strand a rider.

## Initiative 3 · Little Lives

**Question.** Can I see what my friends like without opening a status panel?

### Phase 5 · Notice the world

| Slice                  | Player experience                                                                            | Evidence to keep                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 3A · A favourite place | A friend chooses a reachable familiar spot and plays in a way that fits its personality.     | Two different friends approach the same stream differently. Calling either back works immediately.   |
| 3B · Something new     | A curious companion investigates a newly placed invention from a safe distance.              | It finds a route around the car, leaves switches alone and gives up gracefully behind a closed gate. |
| 3C · Show me           | A glance, posture or sound invites the player to follow. Provide a quiet visual alternative. | The invitation makes sense muted. Ignoring it ends the moment without nagging.                       |

### Phase 6 · Do things together

| Slice                | Player experience                                                                                            | Evidence to keep                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| 3D · Friends at play | Two introduced friends improvise a short chase, dance or turn-taking game. The player can join or interrupt. | Stop, recall and departure unwind both roles. A lone friend still has something to do.         |
| 3E · A little gift   | A friend brings a harmless keepsake from a shared outing and offers a place for it at home.                  | Accept, decline or put it away without losing an item or duplicating rewards on reload.        |
| 3F · Remember when   | On a later visit, a companion repeats a shared trick near a familiar landmark.                               | Moving the landmark, forgetting the spot or removing the friend ends that association cleanly. |

Build on [introductions, remembered places and rides](../../apps/fjordfall/audit/wonder/friends.md).
Start in solo play. Bound how many friends act at once. Keep quiet building
and an empty world available. No hunger timers, streaks, absence penalties,
offline chores or autonomous edits to the player's work.

## Initiative 4 · The Endless Toybox

**Question.** Does playing with one idea lead me to invent another?

### Phase 7 · Try another life for a drawing

| Slice           | Player experience                                                                                                | Evidence to keep                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 4A · What if?   | Offer a dismissible illustrated experiment on the selected creation, such as using the dragon's ears as paddles. | Preview the surprise immediately. Dismiss it and continue exactly where play stopped.                       |
| 4B · Keep both  | Try a variation privately and choose to keep it beside the original.                                             | A flying whale and a swimming whale can take different names, homes and edits. Cancel leaves no extra copy. |
| 4C · Pick it up | Grab, roll, toss and stack suitable loose objects with a visible landing preview and an accessible place action. | A tower tumbles predictably. Undo restores it. A failed drop never buries a drawing.                        |

### Phase 8 · Turn an experiment into a new toy

| Slice                   | Player experience                                                                                       | Evidence to keep                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 4D · Fit these together | Show compatible attachment points while bringing two drawings together. Test a hinge or motor in place. | Turn a whale and crane into a rescue vessel, then detach them with both originals intact.                        |
| 4E · Make together      | Invite a trusted visitor to contribute a copy to an experiment. The host decides what stays.            | Reconnect or decline midway without leaking private originals, duplicating parts or changing the visitor's save. |
| 4F · Look how it grew   | Show related kept variations in My library. Replay or pick up an earlier idea from a picture.           | Find the first whale after three variations. Removing one branch leaves the others usable offline.               |

Reuse private trials, existing invention physics, trusted rooms and the
library. Keep advanced wiring available. Share only deliberately chosen
copies. Never require a second player to finish a creative challenge.

## Initiative 5 · A World Worth Exploring

**Question.** Can I spot something in the distance that makes me want to draw?

### Phase 9 · A place that invites an invention

| Slice                      | Player experience                                                                                                                    | Evidence to keep                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| 5A · The Mountain Workshop | Follow a silent waterwheel to a broken mill. Restore it by carrying water, connecting a motor or inventing another source of motion. | Two unlike drawings can start the mill. Its sound and turning wheel remain readable from the trail.             |
| 5B · The Enchanted Forest  | Follow fireflies through moving grass to a den under roots. Make a lantern or a tiny traveller to explore inside.                    | A quiet daylight route works on Low. The entrance and way back are visible from inside.                         |
| 5C · The Coral Kingdom     | Follow ripples into a reef passage. Help a shoal across with a swimmer, a submarine or a movable shelter.                            | Shallow water and underwater light reveal the route without hiding the drawing. A dry exit is always available. |

### Phase 10 · Places that connect

| Slice                        | Player experience                                                                                                            | Evidence to keep                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 5D · The Cloud Islands       | Read wind from plants and streamers. Reach a floating garden by wing, lift or a bridge of your own.                          | Moving and still cues agree. A missed landing offers safe recovery with the creation.                         |
| 5E · The Northern Wilderness | Follow snow tracks under the aurora to a frozen waterfall. Make a sled or shelter to help a traveller.                       | Tracks survive a camera change and remain legible without animation or colour alone.                          |
| 5F · The Forgotten Valley    | Bring an invention from another place to wake ancient machinery. Leave a working shortcut or an optional clue for a visitor. | Return offline to the kept change. A visitor can discover a different solution without changing the original. |

Start with one walkable encounter inside an existing landscape. Extend it
only if the landmark is easy to spot, the journey rewards curiosity and
players can solve it in genuinely different ways. Reuse the existing clock,
weather, portals and adventure rehearsal. Offer a way to leave each place
alone. Develop each setting within the shared offline budget.

## Where Blender earns its place

[FJ34](../../docs/decisions/fjordfall/fj34.md#fj34) already gives Rallar
a shared Three.js route. Fjordfall's [selection](../../apps/fjordfall/game-assets.json)
includes feather-wing, striped-fin, spoke-wheel, pebble-eye, Pip, wildlife,
vegetation, landmarks and an animated beacon. The [scene](../../apps/fjordfall/src/scene/model-source.ts)
uses [rigid models](../../packages/game-assets/three/three-rigid-models.ts).
The wider pipeline supports skinned exports. That capability alone does
not establish skinned playback in Fjordfall.

| Need                    | Recommended path                                                                                                                                           | First comparison                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Volume and edge quality | Sculpt a reference car and teapot in Blender only if 0A needs a target. Generate the player's editable volume locally in the workshop.                     | Match scale and viewing angle. Keep the reference out of the shipping bundle.                                   |
| Pivots and motion       | Test the existing wing, wheel and fin first. Use Blender to study a fold or a landing and author a short named rigid clip only for a reusable fitted part. | Compare painted motion, fitted motion and a missing model at the same turn or landing.                          |
| Expressive characters   | Try a pose study on one resident if rigid parts visibly fail. Consider a shared Three.js skinning extension only after a measured comparison justifies it. | Check hands, feet, frame cost and bytes. No automatic skeleton fitting for a child's drawing.                   |
| Places                  | Recombine existing scenery. Author one recognisable mill or moving mechanism if the silhouette needs it.                                                   | Check recognition from the trail and up close in Low and High. Game rules own the working wheel and safe route. |

Use the [asset pipeline](../../scripts/prepare-game-assets/README.md) and
Asset Studio. For a changed export inspect its consumers, keep source,
rights, revision and checked GLB together, validate the game selection and
compare the same pose across detail levels. Verify a late, missing or bad
download during play. Reuse the shared loader. Keep Blender on the artist's
machine and all personal drawings on the player's device unless explicitly
shared. A reference study can deliver the entire benefit without shipping a model.

## How to decide whether a slice is better

- **Evidence first.** Establish the failure or opportunity on the current
  build. For a bug, first make the smallest independent behaviour test fail.
  For a new interaction, compare against the best existing route. Keep before
  and after views, effort, tradeoffs and one failed experiment where useful.
- **Protect the player.** Use existing workshop and Play controls. Keep one
  obvious action on a small screen, a keyboard equivalent, reduced motion,
  original, preview, cancel and undo. Test a saved project after reopening
  offline. Confirm an old creation still looks and moves as its maker chose.
- **Protect performance.** The [latest replay](../../apps/fjordfall/audit/challenge/replay/README.md)
  measured 1,979,060 gzip response bytes, leaving 20,940 below 2,000,000.
  Remeasure the [complete first visit](../../tests/playwright/fjordfall/first-visit.spec.ts)
  in WebKit and Chromium including offline installation. Recover space before
  adding weight. Never hide a required download after installation. Compare
  frame times on the same route and device at both quality settings.
- **Review each slice.** Ask one reviewer to judge the result against the
  original promise and another to inspect the PR for correctness and reuse.
  Have a separate implementer reproduce and fix findings test-first. Repeat
  the affected checks and reviews. Record the decision, evidence and next
  question on the PR. Change shared Rallar behaviour only for a reproduced need.
- **Check the whole day.** Take the crooked dragon from paper to play,
  make the ears into paddles, help at the mill, show a trusted visitor and
  come home to the original. Repeat the [bird and car journey](../../apps/fjordfall/audit/challenge/day/day.md)
  to check what existing players might lose.

Use the [first-time player trial](../../apps/fjordfall/audit/worth-showing/field-trial.md)
in parallel. Observe five willing first-time makers on real phones with the
agreed permissions. Let them create freely for five minutes. Record when
they recognise a deliberate response, ask for help, choose a second use or
return to a familiar creation. Keep the separate 30-second simple-mark trial.
Report anonymous counts and uncertainty. A scripted replay cannot tell us
whether a child felt proud of a drawing or wanted to come back.

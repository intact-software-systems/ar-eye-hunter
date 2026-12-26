# Fjordfall · The Magic Is Mine

[Original vision](fjordfall.md) · [The Joy of Creating](fjordfall-the-joy-of-creating.md) ·
[Decision FJ171](../../docs/decisions/fjordfall/fj171.md#fj171) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I made it. It feels alive. It belongs to me. And together we can do anything.**

I draw a rainbow fish with one enormous yellow fin. When it turns, the
stripe curls around its belly. It slows down to look at a butterfly.
I draw two ridiculous feet. It waddles up the beach. I give it wings
and fly over the hill to find out where the stream goes.

Tomorrow the same fish is waiting by my jetty. I show a friend the
first drawing. We both laugh at the feet. We keep them.

## Implementation and evidence · PR #1181

Start with [The Imagination Challenge](../../apps/fjordfall/audit/mine/README.md).
It records the frozen build, twelve original drawings, clips, failed attempts
and the repeat runs. [FJ172](../../docs/decisions/fjordfall/fj172.md#fj172)
records what belongs to the original, an excursion and a visitor.

| Initiative                                | Where to try it                                                  | Evidence and remaining limits                                                                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beautiful Without Trying · 1–2            | Make 3D → Try shapes, then Shape by touch                        | [Side views, expression, finish and joins](../../apps/fjordfall/audit/mine/shape.md)                                                               |
| Truly Alive · 3–4                         | Bring to life → Swim → Rippling or choose a ride feel            | [Wing comparison, contact, attention and twelve movement trials](../../apps/fjordfall/audit/mine/movement.md)                                      |
| One Creation, Endless Possibilities · 5–6 | Actions → Move or Make another. Give one swimmer feet and wings. | [Interruptions, shore travel and adventure visits](../../apps/fjordfall/audit/mine/identity.md)                                                    |
| A World of Invitations · 7–8              | Little Fjord Village → Quick build → Village                     | [Picnic, trail, practice wheel, wildlife and quiet play](../../apps/fjordfall/audit/mine/village.md)                                               |
| Look What We Made · 9–10                  | My library → Living gallery, then Together for a trusted visit   | [Gallery and album](../../apps/fjordfall/audit/mine/gallery.md) and [private stories and contributions](../../apps/fjordfall/audit/mine/visits.md) |

The slices below remain the acceptance criteria. Operator runs cover the
software paths. The physical-phone study and independent recognition
checks at the end remain open. Use the reports to distinguish a measured
result from an example still to try.

## What should change

The [Creation Challenge](../../apps/fjordfall/audit/challenge/README.md)
got all 24 drawings into Play. Stars still hid a smile. The
[latest workshop replay](../../apps/fjordfall/audit/joy/README.md)
preserved an exact water spot after editing, but required explicit parking.
Flight over water and driving the original drawing are separate experiences.
These are useful starting points. We have no unaided success rate.

Prioritise recognisable artwork, expressive movement and continuity in that
order. Then put them to work in Little Fjord Village and let makers tell
someone what happened. Keep free drawing, exact block construction, quiet
worlds and offline solo play available throughout. Defer new campaigns,
competitive play and a larger programming system.

## Phase 0 · The Imagination Challenge

Run this before product edits. Start with two independently repeatable slices.
Use the same drawings for later comparisons. The tests below are goals,
including things the current build may be unable to do.

### 0A · From paper to a favourite shape

Draw all twelve through ordinary controls. Use original team artwork,
including deliberately uneven strokes. Before conversion, record the intended
silhouette, one distinctive mark and one aspect the maker wants to improve.
Save each starting drawing. Capture the untouched first 3D result. Then give
the operator two minutes from that first result to make their favourite
version. Include thinking, mistakes and recovery in the clock. Keep the best
attempt even when unfinished. Do not repair it off camera.

| Drawing        | What must remain recognisable                   | Motion or play test                              |
| -------------- | ----------------------------------------------- | ------------------------------------------------ |
| Baby dragon    | Crooked horn and tiny wings                     | Walk, take off, land and look pleased            |
| Octopus        | Unequal arms with painted dots                  | Curl round a rock and let go                     |
| Butterfly      | Thin wings with different markings              | Flap, glide and perch on a flower                |
| Dinosaur       | Heavy belly and long striped tail               | Stop with weight and turn without sliding        |
| Rainbow fish   | One enormous yellow fin and a continuous stripe | Bank, dive, walk ashore, fly and return to water |
| Fluffy cat     | Bent ear and mismatched socks                   | Pounce, settle and greet the maker at home       |
| Monster truck  | Huge wheels and a hand-lettered door            | Cross a bump with tyre contact and suspension    |
| Walking castle | Open archway and leaning tower                  | Step over a stream while the gate still works    |
| Spaceship      | Asymmetric engines and an open window           | Accelerate, coast and touch down on a chosen pad |
| Jellyfish      | Translucent bell with a drawn smile             | Pulse and rise without hiding the smile          |
| Helpful robot  | Uneven claws and a painted switch               | Pick up, carry and release a second drawing      |
| Flying whale   | Small fins and a spotted back                   | Float above the trees and dive into the fjord    |

**Exit** with paper, automatic and two-minute front, side and rear views
at matched scale and lighting. Include missing views as failures. Record
time to the first usable result, taps, drags, tool changes, undo, help
and the first surprise. Separate operator preference from visible defects.
Compare silhouette, holes, colour boundaries and the preselected mark.

### 0B · From first movement to tomorrow

Start from each saved attempt. Film the first movement, stop, turn and
environmental contact. Place it beside a chosen landmark, change one
feature from Play, cancel once, accept once and reopen offline. Compare
the world and creation before and after, including pose, name, markings,
attachments, behaviour and unrelated neighbours. Count extra copies.
For the fish, try the whole journey even if the first transition fails.
Record each workaround and where identity was lost.

Use desktop and 390 × 844 touch for the full set. Repeat the fish, dragon,
robot and jellyfish at 320 × 568 and rotated, in WebKit and Chromium,
including reduced motion and Low detail. Record build, device, engine,
controls, camera and quality settings. Separate emulator results from
physical phones and recording overhead from performance measurements.

**Exit** with a comparison sheet, short clips, exact outcomes for all
twelve, blocked steps and the smallest failing example for each recurring
defect. Publish alongside the [previous motion studies](../../apps/fjordfall/audit/playing/README.md).
Rank lost work and blocked play first, then lost likeness, misleading
movement and unnecessary actions. Use that order to adjust later slices.

## Initiative 1 · Beautiful Without Trying

**A drawing should look good the first time I turn it sideways.**

### Phase 1 · A trustworthy first shape

| Slice           | Player outcome                                                                                                    | Proof                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1A Volume       | Round broad regions and taper narrow ends. Retain thin features, islands and deliberate holes.                    | Turn the fish, butterfly and castle. The fin stays thin, both wings survive and the arch is open. |
| 1B Alternatives | Offer the original plus two materially different shape suggestions on the actual drawing. Hold or tap to compare. | Reject both without altering a pixel. Reopen the same choices offline.                            |
| 1C Character    | Pull a handle to enlarge a head, belly, foot or tail. Offer symmetry only on request.                             | Enlarge one horn and undo it without disturbing its partner.                                      |

### Phase 2 · Character in the details

| Slice       | Player outcome                                                                                        | Proof                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 2A Faces    | Keep drawn expressions. Offer optional eyes that blink and look towards a touch.                      | A smile stays visible through turns, effects and reduced motion. A truck gains no unwanted face. |
| 2B Surfaces | Try fur, feathers, scales, glass, jelly and metal while preserving painted colour.                    | Compare the same stripe in shade, sunlight and underwater on Low.                                |
| 2C Joins    | Blend soft limbs into bodies and keep mechanical joints crisp. Move, resize, mirror or detach a part. | A cat keeps its socks and a robot claw still opens after revision.                               |

**Exit** when the paired captures show the intended marks and openings,
a maker can return to the exact original, and a second reviewer can match
each result to its paper drawing among similar alternatives. Record wrong
matches. A maker's preference for the original is a valid creative choice.

## Initiative 2 · Truly Alive

**I can tell how my creation feels by watching it move.**

### Phase 3 · Give movement weight

| Slice       | Player outcome                                                                                | Proof                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 3A Water    | Propel the fish from its tail, the jellyfish from a pulse and the octopus from flexible arms. | Film starts, banks, stops and depth changes beside a fixed rock.                                 |
| 3B Ground   | Plant feet, shift weight and let tails counterbalance. Offer a low crawl for long bodies.     | Compare a cat, dinosaur and castle on a slope. Look for skating, clipping and floating.          |
| 3C Air      | Anticipate takeoff, flap, glide, brake, perch and land.                                       | A butterfly settles on a flower and a whale clears the canopy without needing bird anatomy.      |
| 3D Machines | Show steering, wheel travel, suspension, thrust and the weight of a load.                     | Compare the same bump or turn loaded and empty. A released object stays where simulation put it. |

### Phase 4 · Give movement character

| Slice        | Player outcome                                                                                         | Proof                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 4A Style     | Audition Gentle, Bouncy, Heavy, Sneaky, Silly and Graceful on one route.                               | Compare silent clips. Changing style preserves travel controls, stopping distance and the saved route.         |
| 4B Attention | Let a companion notice a butterfly, glance back, hesitate or invite play according to its personality. | Repeating a greeting produces a recognisable response. A command interrupts it immediately.                    |
| 4C Restraint | Let makers lower motion and sound or keep a sculpture completely still.                                | Repeat the contact checks with motion reduced and audio muted. Meaning remains visible without a camera shake. |

**Exit** with side-by-side movement clips for all twelve. Have a second
observer identify start, stop, contact and intended difference without
labels. Compare the actual simulation and visible contact frame by frame
where they disagree. Protect steering responsiveness before adding detail.

## Initiative 3 · One Creation, Endless Possibilities

**When I change my fish, I know which fish will change.**

### Phase 5 · Edit this one

| Slice               | Player outcome                                                                                                                       | Proof                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 5A Direct actions   | Tap a creation for Play, Change, Teach, Move or Make another. Explain unavailable actions beside them.                               | Reach Change or Move in at most two actions. Back returns to the same view.                                          |
| 5B Safe revision    | Preview edits on this instance. Make another explicitly creates an independent copy. Keep library-wide changes in Review placements. | Make two similar fish. Change one tail, undo and reload. The other fish and linked rules remain unchanged.           |
| 5C Automatic return | Remember unfinished placement, camera, heading, movement and selection without a special parking action.                             | Interrupt before, during and after confirmation. Resume one preview or one committed object. Cancel stays cancelled. |

### Phase 6 · Cross boundaries

| Slice              | Player outcome                                                                                 | Proof                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 6A Mixed abilities | Keep compatible abilities together. At the shore offer Walk or Fly, then Dive over safe water. | Complete the rainbow fish journey in one editable world with a single resident. Remove wings without losing its swim route.            |
| 6B Roles           | Choose resident, companion, playable body, ride, machine or display independently where safe.  | Change a friend's role and restore it with name, personality, home and tricks intact. Explain conflicts and offer a reversible remedy. |
| 6C Visits          | Travel with the same recognised friend. Show what can return before entering another project.  | Visit Rescue and return to the jetty. Leave local switches, unrelated edits and adventure progress in the correct projects.            |

**Exit** by repeating the fish story after an offline restart. Keep one
identity within a world. Preserve existing isolated adventure projects
and trusted-room permissions. A visit carries only permitted data. Ask
before bringing an appearance change home. An incompatible destination
offers a safe alternative or a return to the last valid spot. Never
silently relocate, shrink, overwrite a newer revision or add a duplicate.

## Initiative 4 · A World of Invitations

**I discover a reason to invent something. I can also walk right past.**

### Phase 7 · Leave clues in the landscape

| Slice                 | Player outcome                                                        | Proof                                                                                            |
| --------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 7A Village            | Discover a basket stranded across the stream in Little Fjord Village. | Carry it, build a crossing or use a crane. The neighbour reacts to the delivered basket.         |
| 7B Heights and depths | Notice a glint on a cliff and a pulsing garden below the surface.     | Reach each with a creature, machine or improvised route. Neither requires a named template.      |
| 7C Workshop           | Inspect a half-built contraption and borrow an idea.                  | Finish it, take it apart or leave it untouched. Reset the example without undoing personal work. |

### Phase 8 · Let the world answer

| Slice           | Player outcome                                                                                    | Proof                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 8A Wildlife     | Animals investigate, perch or take shelter around new creations.                                  | Remove the perch while occupied. The visitor leaves safely and never blocks editing.         |
| 8B Consequences | A delivered basket becomes part of a village picnic. A new crossing changes where residents walk. | Return tomorrow, move the crossing and observe a sensible change without replaying a reward. |
| 8C Quiet play   | Hide invitations, pause activity or start empty.                                                  | Build uninterrupted, reopen offline and restore invitations without penalties or chores.     |

**Exit** when an operator can solve the same need three ways, including
an unexpected drawing, or spend the session painting without interruption.
Build on [The Living Playground](fjordfall-the-living-playground.md).
Keep the first experiments in one optional village before expanding.

## Initiative 5 · Look What We Made

**I can show someone how my drawing became part of my world.**

### Phase 9 · A personal history

| Slice             | Player outcome                                                                                       | Proof                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 9A Living gallery | Visit a small gallery of creations and working inventions. Pause, inspect or return to the original. | Gallery playback cannot operate a real switch or move an object at home.                                 |
| 9B Then and now   | Compare first drawing, favourite versions and today's creation.                                      | Restore an earlier look as a new revision and keep later work recoverable.                               |
| 9C Memories       | Choose a photo or a short replay and arrange favourites in an album.                                 | Preview, delete and reopen offline. Explain storage limits and keep the creation when a recording fails. |

### Phase 10 · Invite someone in

| Slice             | Player outcome                                                                                    | Proof                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 10A Show          | Offer a private visit or an editable copy with a preview of what leaves the device.               | A visitor sees only selected artwork. A declined invitation changes nothing.                                        |
| 10B Make together | Offer a part to a friend building a shared invention. Let the host inspect, accept or decline it. | Two players reconnect during acceptance. One approved part appears and both private originals survive.              |
| 10C Tell a story  | Arrange a drawing, a place and a playable moment into a short story for a trusted visitor.        | The visitor plays the fish's first flight, tries a different ending and returns without changing the maker's world. |

**Exit** when the maker can show the journey from paper to play and tell
which changes are private. Reuse trusted rooms and [contribution review](../../docs/decisions/fjordfall/fj166.md#fj166).
Keep sharing opt-in. No public feed, automatic recording or private draft
history in shared copies. Test a cancelled transfer and a disconnected guest.

## How to build and judge it

- **Art direction.** Use local geometry and player paint first. Let the maker
  correct suggested anatomy or leave it abstract. Always offer the existing
  block model. Keep edits reversible and avoid requiring online generation.
- **Blender and Three.js.** Compare a reusable Blender-authored joint, motion
  clip or material with the procedural version on identical drawings. Start
  with a wing and a landing. Three.js adapts the result to the maker's chosen
  attachment points. Keep authored art only where it improves legibility or
  movement at phone size. Preserve a procedural fallback for unusual shapes.
  Rallar and the game simulation retain control of world state, permissions,
  collision and saves. Visual motion must never decide a quest or a pickup.
- **Budget.** Keep the first visit including offline installation below
  2,000,000 gzip response bytes in both engines. The previous run measured
  1,953,130. Measure optional downloads separately, make them explicit and
  check offline reuse and removal. All five core solo experiences must work
  with the base install. Compare frame pacing and input delay on the same
  phone before and after, especially with a crowded gallery.
- **Delivery.** For each slice, reproduce the gap, write a failing behaviour
  test, implement the smallest useful change and replay it through visible
  controls. Request independent sub-agent review, resolve findings and
  publish decisions, paired captures, failures and remaining limits on the
  same PR. Recheck the previous successful journey. Start with the existing
  [creation journeys](../../tests/playwright/fjordfall/creation-journey.spec.ts),
  [shaping checks](../../tests/playwright/fjordfall/clay.spec.ts) and
  [first visit](../../tests/playwright/fjordfall/first-visit.spec.ts).
- **Recovery.** Test older saves, missing storage, deleted destinations,
  conflicting edits and interrupted writes. Preserve the last good save.
  A failed optional effect must leave the drawing editable. Keep previous
  versions readable and review any necessary migration separately.

## The final test belongs to the maker

Start with five first-time makers on physical phones. Give one invitation.

> Draw something you wish were alive. Put it somewhere it belongs and show me what it can do.

Watch without naming controls. Then invite one change and a return visit.
Record the first hesitation, help requested, recognition of their own marks,
whether they found the same creation again and what they chose to do next.
Keep observations anonymous. Use team artwork for published captures.

For a later fresh group, fix the sample size, devices and time limit before
testing. Aim for at least 90% independently placing, playing with and revising
their own creation. Report counts, timeouts, help, abandonment and uncertainty.
Retain the earlier first-swim measure separately. Track spontaneous second
ideas as evidence of delight. Quiet satisfaction with a single drawing counts.
No scripted result or five-person pilot establishes the population target.

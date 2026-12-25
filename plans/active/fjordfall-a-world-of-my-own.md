# Fjordfall · A World of My Own

[PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) · [Product decision FJ159](../../docs/decisions/fjordfall/fj159.md#fj159) · [Original vision](fjordfall.md)

[Play the five initiatives and inspect the evidence](../../apps/fjordfall/audit/own/README.md) · [Implementation decision FJ160](../../docs/decisions/fjordfall/fj160.md#fj160)

**Everything I create belongs in a world that grows with my imagination.**

I drew a dragon with one enormous ear. While I paint a roof, she shows my
walking teapot the hop I taught her. The pot tries it. They both look at
the bare patch between their houses. I draw a stage there. Tomorrow I find
them at the stage and decide that what this show really needs is a submarine.

The stage could just as easily be a flower, a bench or a scribble. The
player decides what it means. They can also finish the roof in peace.

## What changes for the player

[The Art of Coming Alive](../../apps/fjordfall/audit/art/README.md) helped a
maker recognise a drawing from every angle. Now ask whether the drawing
can surprise its maker, inspire another creation and give them a reason to
return. Follow the same pair and the same stage through all five initiatives.
Repeat with a quiet fish and an abstract mark to expose assumptions about
faces, feet, speech and life on land.

| Order | Initiative                 | Question that earns the next step                                     |
| ----- | -------------------------- | --------------------------------------------------------------------- |
| 1     | A Life of Their Own        | Can I tell who started a game and what my friend learned from me?     |
| 2     | The Creative Spark         | Does something I see make me want to draw again?                      |
| 3     | My Living Island           | Can I find that creation another day and change what happens there?   |
| 4     | The Festival of Inventions | Can two makers invent different ways to put on a show?                |
| 5     | The Art of Wonder          | Can I see the personality and recognise the artwork on a small phone? |

Start with **1A and 2A** as one short story in solo play. Then deepen
the first two initiatives in order before expanding the island, festival
and visual detail. The later slices describe independent player outcomes.
Revisit their order after each pair. Apply legibility, access and performance
checks from the first experiment.

## First two playable slices

### 1A · They're playing without me

**Today.** [Introduced friends](../../apps/fjordfall/player-guide.md#introduce-two-friends)
can recognise each other. [Pass the star and favourite tricks](../../apps/fjordfall/look-what-i-made.md#pass-the-star)
already let a player join in or repeat a lesson. Capture what happens when
the player simply stands nearby after a reunion. Look for the taught trick
and a recognisable answer from the other friend.

**Build.** On a solo return, let a familiar travelling friend and a friend
at home notice each other on clear ground. Once the greeting finishes, the
one with a favourite can perform it once. The other answers in character.
A shy teapot might peek around its lid. A playful one might attempt the hop.
Use the existing introduction and favourite. Watching never teaches a trick.
Start with one exchange per pair per visit. Keep the invitation to join
available afterwards. No new friendship score, timer on screen or setup step.

**Prove it.** First write a failing case for a known pair and a favourite
with no player command. Contrast strangers, identical names, a blocked
sightline and a cleared favourite. In the browser, introduce, teach, leave,
return offline and observe. Interrupt midway by calling a friend or entering
Build. Verify control returns immediately, the pair stays introduced and
neither lesson book changed. Quiet suppresses the exchange. With reduced
motion and muted sound, two distinct still poses must tell the same story.

**Decision.** Ask who did what. If the response looks like two unrelated
idle animations, improve gaze, spacing and turn-taking before adding acts.

### 2A · I know what to draw next

**Today.** [A curious glance](../../apps/fjordfall/look-what-i-made.md#follow-a-glance)
can point to an invention. Trace the steps it takes to notice an empty
spot, draw for it and find the same spot again. Include a player with
unfinished paper.

**Build.** After the exchange, let one friend glance at a clear spot and
offer one small picture of a stage. Tap for **Draw here** or **No thanks**.
Walking away also dismisses it for the visit. Offer the same action through
the accessible companion menu. Open a fresh drawing with an optional
footprint guide. Preserve the previous paper and undo history. If a draft
cannot be kept safely, stay in the world and explain how to save it first.

Use the existing 3D preview and placement confirmation to return to that
spot. A player can move the preview or cancel. After a successful placement
the friends face the new work and repeat their little act beside it. Accept
any safe shape. Standing on it requires actual support. A drawing remains
an ordinary object unless its maker gives it a role.

**Prove it.** First reproduce losing the intended spot in a manual round
trip. Test cancellation at paper and placement, a spot occupied meanwhile,
a world change, full storage and repeated confirmation. Keep the drawing
recoverable and offer another position if needed. One confirmation produces
one object. Undo removes it and ends the reaction. Reopen offline and verify
the kept object, both friends and the earlier draft. Try a stage and a
single wavy line. Dismissal and quiet play must leave no nagging badge.

**Decision.** Compare free play with and without the invitation. Watch for
a voluntary second drawing, including an unexpected interpretation. If
players copy the icon because they think it is required, try a glance and
a blank patch instead. A player who happily keeps painting is also succeeding.

## Initiative 1 · A Life of Their Own

Build on [walks, gardens and deliveries](../../apps/fjordfall/player-guide.md#a-favourite-place-to-play).
Start with short, readable actions around the player. Direct commands always
win. No activity accrues while the game is closed.

| Phase           | Implementation slice            | What a player can verify                                                                                                                                                  |
| --------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encounters      | 1A · They're playing without me | Recognise a taught trick and another friend's answer on a return visit.                                                                                                   |
| Encounters      | 1B · Come and look              | One curious friend draws another to a new invention. Both stop safely and leave every switch untouched.                                                                   |
| Everyday life   | 1C · Favourite corners          | A flyer visits a safe perch, a swimmer prefers water and a walker rests near home. Removing the destination gives each a safe way back.                                   |
| Everyday life   | 1D · A change in the weather    | Friends seek shelter or watch the sunset according to personality. Fixed daylight and an empty landscape work too.                                                        |
| Shared routines | 1E · Our little ritual          | A familiar pair reuses a chosen meeting spot and greeting. Moving the spot changes the meeting. Forgetting it leaves their friendship intact.                             |
| Shared routines | 1F · Let me build               | Allow nearby background play while decorating, away from the active tool. Pause it immediately during precise edits. Quiet keeps manual greetings and commands available. |

**Advance when** the maker can recognise two different personalities without
sound, interrupt either one and resume building without losing a stroke.
If a route is blocked, rest or turn back. Never teleport through a wall,
move the maker's belongings or interrupt a delivery to stage a scene.

## Initiative 2 · The Creative Spark

Let a situation suggest a possibility. Choose from the role the player gave
a creation, nearby usable space and recent actions. Keep interpretation
local. A flying boot is as welcome at a perch as a bird.

| Phase    | Implementation slice          | What a player can verify                                                                                                                         |
| -------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Notice   | 2A · I know what to draw next | A shared moment leads back to the same patch with one creation the player chose.                                                                 |
| Notice   | 2B · A place for me           | Offer a perch near a tree or a hiding place by water only when placement is possible. A different idea or dismissal works equally well.          |
| Make     | 2C · My way to help           | At a crossing, try a vehicle, a bridge or an existing drawing from My library. The world responds to what actually crosses.                      |
| Make     | 2D · Make it work             | A waiting parcel can inspire a belt or grabber. Preview the landing and trace the signal before deliberately starting the machine.               |
| Discover | 2E · What happens next?       | A planted flower might attract a visitor, a boat might invite a passenger. Let the player discover the result before another suggestion appears. |
| Discover | 2F · My own idea              | Let the player mark a spot for later, revisit it and clear it. Turning suggestions off leaves their own marks accessible.                        |

**Advance when** different responses to the same situation work, and a
maker can ignore every suggestion. Keep one invitation in view at most.
Avoid rewards for obedience, automatic construction and prompts during
drawing, danger, modal dialogs or active adventures.

## Initiative 3 · My Living Island

Start with [My island](../../apps/fjordfall/player-guide.md#my-island), where
displays are snapshots and destinations stay on the device. Expand an
existing harbour by choice. Keep Home, Continue and the world list as direct
routes. A player never has to walk across an island to reach a tool.

| Phase                 | Implementation slice              | What a player can verify                                                                                                                                     |
| --------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Find my way           | 3A · Welcome home                 | Return beside the last chosen landmark, recognise the explorer's house and see where to find a friend. Fall back to the pier if the spot is gone.            |
| Find my way           | 3B · Through the gallery          | Travel through a display and back. Identify a snapshot, its editable original and a missing destination before making a change.                              |
| Give places a purpose | 3C · Village square               | Arrange homes around the stage. A visiting friend can attend and go home without changing residence. Leave an empty square if preferred.                     |
| Give places a purpose | 3D · Workshop, harbour and hangar | Display a machine, launch a boat or fly a copy directly from its berth. Returning leaves the original safe and avoids duplicate copies.                      |
| Remember              | 3E · My first exhibition          | Put an early drawing beside a later version in a sculpture garden. Change a display without deleting either source.                                          |
| Remember              | 3F · A place with a past          | Choose a postcard, a rescue marker or a tree for a remembered event. Follow a courier over a kept bridge. Removing the keepsake leaves the event replayable. |

**Advance when** a returning player can locate a favourite from the world
and from a menu, revise it and explain which copy changed. Preview names
and artwork included in a shared island. Keep private routes, memories,
drafts and unselected album entries on the owner's device.

## Initiative 4 · The Festival of Inventions

Offer a reusable festival clearing from the island or the existing world
chooser. Begin with a solo rehearsal. Let the player keep an exhibit,
restart the event or leave with their original drawings intact. Reuse
[working builds and races](../../apps/fjordfall/look-what-i-made.md#the-ultimate-building-toy).

| Phase             | Implementation slice     | What a player can verify                                                                                                                                    |
| ----------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Put on a show     | 4A · Creature Show       | Use the stage from 2A or any clear space. Choose performers, order tricks and stop midway without changing favourites.                                      |
| Put on a show     | 4B · Great Flying Parade | Fly a bird, teapot or impossible machine through a route the maker adjusts. Watch from the ground with a still-camera option.                               |
| Solve it your way | 4C · Impossible Race     | Lay checkpoints and demonstrate two different ways through. Offer a practice run without a clock and a reset that restores the course.                      |
| Solve it your way | 4D · Delivery Challenge  | Carry, fly or automate the same parcel to a chosen destination. Trace a failed handoff and retry without duplicating cargo.                                 |
| Solve it your way | 4E · Wonderful Machine   | Arrange a chain reaction, step through each signal and stop a loop safely. Reset the demonstration without altering the invention.                          |
| Celebrate         | 4F · Night of Lights     | Link painted lights and musical drawings into a show. Keep a steady, silent alternative and restore the earlier sky on exit.                                |
| Celebrate         | 4G · Grand Exhibition    | Curate exhibits for a private visit. Preview the invitation, distinguish watching from permitted building and end the visit without changing the originals. |

**Advance when** two different inventions can solve one challenge and a
solo maker can enjoy the whole festival offline. Add guests only after
the rehearsal survives reset and re-entry. Use existing trusted rooms for
live visits. Keep gifts explicit. Leave public feeds, voting and rankings out.

## Initiative 5 · The Art of Wonder

Use the same dragon, teapot, fish and scribble before and after each visual
change. Include the [whale, mug and square robot](../../apps/fjordfall/audit/art/angles.md)
as counterexamples. A flat panel, crooked ear or hole can be intentional.

| Phase                  | Implementation slice           | What a player can verify                                                                                                                                |
| ---------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Believable bodies      | 5A · Look before you leap      | Gaze, anticipation and a pause make the initiator of a trick obvious. Preserve hand-placed eyes and let a faceless drawing communicate through pose.    |
| Believable bodies      | 5B · Weight and balance        | Feet settle on slopes, a heavy pot lands differently from a bird and fins follow turns. Visual movement leaves controls, hits and clearance unchanged.  |
| Believable bodies      | 5C · Still my drawing          | Preview softer joins, a crisp silhouette or hints of feather, scale and fur on selected regions. Compare with the original and undo in one step.        |
| A place to inhabit     | 5D · Leave a trace             | Footprints, ripples and bent grass follow actual contact. Traces fade within a fixed budget and do not become saved terrain edits.                      |
| A place to inhabit     | 5E · Come inside               | Frame a small room with warm windows and soft contact light. Keep dark eyes, white paint, the doorway and the way out clear on Low.                     |
| A moment worth keeping | 5F · From paper to performance | Follow a creation from sketch to first greeting to stage. Preserve framing across transitions, allow immediate interruption and offer a still postcard. |

**Advance when** independent viewers recognise the same drawing and read
the action more easily in matched, unlabelled comparisons. Use Blender
for reference lighting and reusable authored details. Keep player geometry
local in Three.js. Preserve editable faces, collision bounds and movement.
Keep Fine curves optional until sustained device measurements support a change.

## How we decide what ships

- **Evidence first.** Record the current journey and one awkward case.
  Write a failing behavioural test, make the smallest playable change,
  then ask a sub-agent to review it against the original artwork and the
  intended outcome. Repeat the affected comparison after corrections.
  Document decisions, disagreements, limits and results with each PR push.
- **Protect the maker.** Check old saves, offline reopen, failed writes,
  switching worlds, interrupted placement, Undo and recovery. A preview
  never mutates a host's world. Any durable memory beyond existing records
  needs its own save, import, deletion and privacy review before writing it.
  No background simulation, streaks, needs that decay or penalties for absence.
- **Test the controls.** Exercise visible routes in Chromium and WebKit,
  keyboard, touch, muted sound and reduced motion. At 320 × 568 and 568 × 320
  keep the drawing, exit and primary actions reachable with 44 CSS pixel
  targets. Check occlusion before automatic scrolling. Run focused tests,
  the Fjordfall suite and production build for gameplay changes.
- **Keep offline play affordable.** The [measured baseline](../../apps/fjordfall/audit/art/README.md)
  is 1,983,415 gzip response bytes. Keep the complete cold installation
  below 2,000,000 with no duplicate asset bodies. Measure each addition.
  Prefer reusing drawings, materials and scenes. Reduce optional effects
  first on slower devices. Test missing assets and graphics recovery.
- **Observe real play alongside development.** Use the [first visit and return study](../../apps/fjordfall/audit/worth-showing/field-trial.md)
  on physical phones in both orientations. Observe five first-time makers
  with permission and assent. Ask them to make something and show what
  it can do. Record help, first deliberate response, voluntary second
  creation and whether they find it again another day. Compare frame
  pacing, heat and touch comfort separately. Keep only anonymous counts
  and short observations. No personal artwork, names or recordings.
  Browser evidence cannot settle these questions.

If players love the exchange but ignore the picture, keep the exchange.
If they build a remarkable stage and never find it again, prioritise the
return journey. The strongest signal is a maker who comes back with an
idea of their own.

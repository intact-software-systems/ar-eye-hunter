# Fjordfall · The Wonder of Creation

[Play guide and slice evidence](../../apps/fjordfall/audit/wonder/README.md) · [Implementation decisions](../../docs/decisions/fjordfall/fj164.md#fj164)

[Original vision](fjordfall.md) · [The Living Storybook in play](../../apps/fjordfall/audit/story/README.md) · [Product decision FJ163](../../docs/decisions/fjordfall/fj163.md#fj163) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I can draw something nobody has ever seen, watch it discover the world, and build a place where it belongs.**

I draw a purple owl with one enormous wing. I turn it sideways and pull
its beak out a little. It looks exactly like the owl I meant. A mouse
comes out from behind a rock and waits for the wing to lift.

I draw them a house shaped like a teapot. The mouse fits through the
door. The owl gets stuck. I stretch the door and the owl walks through.
Later, I use the same idea to get a whole village home.

That first sideways glance is the most important moment in this plan.
The player should recognise their own decision in the result. Finishing
the owl and leaving the rest of the page blank is a complete way to play.

## Recommended path

Start with **1A and 1B** in the existing solo workshop. Make a better
first result easy to find, then make one personal change easy to keep.
Use the same drawings for both. If a player cannot recognise their
drawing, improve the interpretation before offering more finishes.

Then give two creations a reason to meet, let the maker build a place
for them, turn that place into a challenge and finally connect it to
somewhere worth exploring. Each phase below pairs two independently
playable changes. Treat later slices as proposed outcomes. Revisit them
after observing what players actually do with the preceding pair.

## 1 · Everything I Make Is Amazing

[Polish 3D](../../apps/fjordfall/audit/navigation/sculpt.md) rounds a body
and raises painted details. [Shape family](../../tests/playwright/fjordfall/shape-family.spec.ts)
already compares bodies. [Six views](../../tests/playwright/fjordfall/shape-by-touch.spec.ts)
lets a maker pull a cheek or taper a crown. Today the maker has to know
which tool to open and which view to edit. Bring the useful choices to
the drawing, with room to turn it on a small phone.

### Phase 1 · Recognise it and make it mine

#### 1A · One drawing, many possibilities

**Establish the baseline.** Draw a dragon, elephant, octopus, bird, fish,
flower, submarine, car, castle, chair, mushroom and an imaginary creature
through the normal controls. Keep these team-made sketches for comparison.
Capture the current default, Polish and best manual result from the front,
side and three-quarter view under identical light. Record actions, time
and defects. Include a crooked wing, a gap between legs, a floating dot
and a painted eye that must stay flat.

**Build the smallest useful choice.** On Make 3D, keep the current
result ready to place. Offer **Try shapes** beside it. Show **My original**
and up to two distinct, safe interpretations of this sketch. Start with
a rounded whole body and a body with thinner extensions. Use local shape,
connected paint and the maker's decisions about openings. A colour change
alone cannot tell a cheek from a painted spot. Keep uncertain paint on
the surface. Skip duplicate or unsafe suggestions. Never require a species.

Show one large model with a strip of small pictures. Turn it once and
compare at that angle. Generate alternatives locally on demand. Cancel
restores the previous edit. **Use shape** creates one undoable change.
Keep detailed tools available and protect hand-shaped or rigged work.

**Prove it.** First reproduce a case where the body and wing are equally
thick or where a suggestion fills a deliberate gap. Test those properties
directly. Compare all twelve drawings in the same views, including a
square castle where the original may win. Reject lost marks, closed holes,
detached limbs and silent repainting. Place, reopen offline, undo in the
editor and check the exported drawing against its source. Record which
results people prefer separately from geometric checks.

#### 1B · Beautiful shapes by touch

**Establish the baseline.** Count the actions to pull the owl's beak
using six views. Repeat on a tiny phone in landscape. Record when a finger
hides the tip or turns the camera instead of changing the shape.

**Build the first gesture.** In **Shape** tap the beak directly on the
rotatable model. Highlight the affected patch and show a handle clear of
the finger. Pull to extend it, push to shorten it. Show the side profile
while moving. Drag empty space to orbit. Offer step buttons and keyboard
control for the same edit. Keep precision views one action away.

**Prove it.** Begin with a failing interaction that moves the camera
instead of the selected patch. Exercise touch, mouse and keyboard. Compare
the beak, eye, locked layer and far wing before and after. One drag makes
one undo step. Interrupted input, cancellation and a second finger leave
no partial edit. Reopen and play with the saved result. Require fewer
actions than the baseline and no loss of precision before widening the tool.

### Phase 2 · Give every part a shape

| Slice                 | Player experience                                                                                  | Evidence to advance                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1C · Join and soften  | Round a belly, inflate a cheek and smooth the seam between head and neck. Tap to keep a hard edge. | Rotate the owl and chair. The neck stays joined, the chair stays angular and the space under its seat stays open.  |
| 1D · Stretch and bend | Pinch a beak, bend a horn and stretch a tail. Mirror a chosen pair of limbs if wanted.             | Keep the crooked wing asymmetric. A moving tail stays attached through a turn. Undo restores shape and attachment. |

### Phase 3 · Give it character

| Slice                    | Player experience                                                                                                                                                                 | Evidence to advance                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1E · Try a finish        | Try Soft, Wild, Wooden, Magical and Mechanical treatments on the chosen shape. Start with painted grain and feathers. Add fur, scales, glow and joints as lightweight variations. | Compare the same owl on Low and High. Preserve colour, silhouette and the option to remove the finish independently.           |
| 1F · The finishing touch | Wrap a painted scarf around the body. Place eyes and a mouth, then watch the result blink and turn. Leave a chair faceless.                                                       | Inspect the back and moving joints. The scarf follows the neck, painted eyes stay visible and no face appears without consent. |

## 2 · A Life of Their Own

[Little Wonders](../../apps/fjordfall/audit/story/wonders.md) gave friends
a favourite game and a reason to inspect an invention. Let one creature's
choice change another's next move. Start with one visible pair, short
predictable actions and room to walk away. Use local simulation and the
existing Quiet controls. No external service or background care cycle.

### Phase 1 · A first friendship

| Slice                   | Player experience                                                                                              | Evidence to advance                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 2A · May I come closer? | A curious mouse approaches a shy dragon. The dragon backs away, then lowers its head when the mouse waits.     | Reverse the personalities. Check that movement changes, both respect obstacles and either can leave immediately.                                |
| 2B · Our favourite spot | After repeated friendly encounters, the pair choose a familiar meeting place. The maker can move or forget it. | Reunite offline among identical-looking creatures. Removing the spot gives them a safe alternative. Forgetting dissolves only that association. |

### Phase 2 · Something to do together

| Slice                  | Player experience                                                                                            | Evidence to advance                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 2C · Look what I found | A bird likes shiny things. A sleepy animal seeks a warm window. Offer a drawing as a toy or nest decoration. | Observe different choices in the same room. A favourite cannot take a working lever, a parcel or a drawing without permission. |
| 2D · Follow my lead    | Friends invent a dance from gestures they know. Invite a watcher to learn one step or let it simply watch.   | Stop mid-dance. Only a deliberately taught step survives. Silent, still poses communicate whose turn it is.                    |

### Phase 3 · A small community

| Slice               | Player experience                                                                                                 | Evidence to advance                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 2E · A helping wing | A flyer offers a tired walker a ride. A family group waits for its smallest member at a crossing.                 | Decline, interrupt or remove the landing place. Nobody is stranded and the player keeps control.                                     |
| 2F · Welcome home   | A pair notices a decorated house and invites neighbours to a brief welcome. A shy friend watches from a distance. | Return after a long absence. No missed duties, accumulated demands or forced performance. Quiet leaves manual invitations available. |

## 3 · Build Anything, Live Anywhere

Start with a hand-drawn house on one plot in the existing world. Make the
outside and inside agree before expanding the village. Keep the original
sculpture usable at any scale. Let **Make enterable** be an explicit choice.

### Phase 1 · Step inside a drawing

| Slice                    | Player experience                                                                                       | Evidence to advance                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 3A · My first front door | Mark a doorway on a teapot house. Preview a walkable floor and headroom, then step inside and back out. | A small mouse fits. A large owl needs a wider door. Show the obstruction and let the maker fix it. Preserve the handle and a safe exit. |
| 3B · A room with a view  | Paint working windows, draw a bed and let a companion choose a resting place.                           | See the same window from both sides. Save furniture positions offline. Moving a bed across the exit cannot trap a visitor.              |

### Phase 2 · Build at any scale

| Slice                         | Player experience                                                                                                       | Evidence to advance                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 3C · A stair for a giant      | Scale a room for a tiny creature or giant. Join floors with stairs and ramps.                                           | Preview clearance with the intended occupant. Check camera comfort, door reach and walking in both directions. |
| 3D · From treehouse to castle | Save a balcony, turret or painted arch as a reusable part. Combine copies into a treehouse, underground home or castle. | Repaint one copy and undo its placement without changing the source or neighbouring rooms.                     |

### Phase 3 · Join up a settlement

| Slice             | Player experience                                                                                                                                | Evidence to advance                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 3E · The way home | Connect homes to [Story Harbour](../../apps/fjordfall/audit/story/crossing.md) with roads, tunnels and bridges. Let residents use marked routes. | Follow one resident around a bend beyond the current straight crossing search. Break and repair a link without losing cargo. |
| 3F · All aboard   | Use a drawn carriage on rails, then a cable car to a floating home. Give a working invention a station.                                          | Carry a passenger and a parcel between stops. Delete a station mid-trip and recover both safely.                             |

## 4 · A Thousand Ways to Adventure

Build on [picture stories and private rehearsals](../../apps/fjordfall/audit/story/adventures.md).
Let the author choose who or what must reach a place. Keep the means open
unless the maker explicitly wants a particular challenge.

### Phase 1 · One problem, several answers

| Slice                     | Player experience                                                                 | Evidence to advance                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 4A · The Floating Village | Bring a stranded villager home on a dragon, up a staircase or in a homemade lift. | All three solutions reach the same ending. An empty vehicle, a dropped passenger or the player's arrival alone cannot win. |
| 4B · The Great Migration  | Guide a group over changing ground. Offer a detour, a repair or transport.        | Count distinct arrivals. A returning animal cannot stand in for another. A broken route leaves a playable recovery.        |

### Phase 2 · Write the consequences

| Slice                      | Player experience                                                                                                 | Evidence to advance                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 4C · The Sleeping Mountain | Add a picture choice to wake a gentle giant with a song or a sunrise. Let a character remember the chosen ending. | Rehearse both branches, expose unreachable cards and replay from a clean start. Keep the ending in a world only by choice. |
| 4D · The Last Firefly      | Draw light sources to guide the last firefly home. Keep the path glowing for future visits.                       | Verify the destination under fixed daylight and reduced motion. A temporary rehearsal never changes the village.           |

### Phase 3 · Invent it together

| Slice                        | Player experience                                                                                     | Evidence to advance                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 4E · The Impossible Railway  | One player builds track while another operates a crane. A solo maker can alternate jobs.              | Two clients see the same delivery once after a reconnect. A spectator cannot edit. The solo route remains playable offline.     |
| 4F · The Festival of Dragons | Turn a homemade challenge into an invitation. Let a guest remix the goal, cast and endings on a copy. | Preview what travels. Decline the copy, accept it and change the ending in separate runs. Compare both originals after leaving. |

## 5 · A World Worth Getting Lost In

Begin at the [woodland stream](../../apps/fjordfall/audit/story/places.md).
Give each destination a landmark, a reason to use a drawing and an obvious
way back. Spend the art budget on things a player can discover or change.

### Phase 1 · Follow a clue

| Slice                     | Player experience                                                                               | Evidence to advance                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 5A · Where the river goes | Follow foam, birds and the sound of falling water from the mountain village to a hidden valley. | Find the entrance with sound off and return on Low after graphics recovery. A stationary visual cue survives reduced motion. |
| 5B · Beneath the ice      | Draw a light or use reflected daylight to find a glacial cave. Discover a dormant invention.    | Navigate in winter and summer without timed access. Check the exit, white paint and dark eyes against bright ice.            |

### Phase 2 · Change the way you travel

| Slice                       | Player experience                                                                                                          | Evidence to advance                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 5C · The Sunken Kingdom     | Take a submarine through an underwater forest. Repair a mechanical whale with drawings and turn it into a travelling home. | Surface, disembark, reopen offline and revisit the interior. A player who leaves the submarine behind still has a way home. |
| 5D · The Upside-Down Forest | Fly to floating gardens and walk on the underside of an island within a marked area.                                       | Show orientation before entry. Offer a steady camera and an ordinary route. Leaving restores normal movement and cargo.     |

### Phase 3 · Make the journey yours

| Slice                     | Player experience                                                                                                                     | Evidence to advance                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 5E · Seasons on my island | Return to a connected island chain in fog, blossom or snow. Reuse small Blender-made buildings, shared materials and painted details. | Compare the same walk on Low and High. Weather preserves authored surfaces and paths. A fixed season remains available.                 |
| 5F · My secret route      | Connect favourite places with handmade signs. Leave a clue for a trusted visitor to find a hidden workshop.                           | A visitor can follow the clues and leave safely. Guest copies contain only chosen places and creations. Private discoveries stay local. |

## How to decide what deserves to stay

**Treat the following as design targets.** Start timing when Home is
usable. Record download time separately. Never put a timer on the player.

| First visit                               | Target     |
| ----------------------------------------- | ---------- |
| Make a first mark                         | 5 seconds  |
| Finish a simple drawing                   | 30 seconds |
| See a convincing 3D interpretation        | 45 seconds |
| Bring it to life                          | 60 seconds |
| Cause a deliberate response               | 90 seconds |
| Voluntarily begin another drawing         | 5 minutes  |
| Find the saved creation on a return visit | 10 seconds |

Use the [five-player study](../../apps/fjordfall/audit/worth-showing/field-trial.md)
with permission and assent. Allow longer drawings. Separate time spent
happily drawing from time spent looking for controls. Ask what changed,
what still feels like theirs and what they want to make next. A child
who wants to keep painting has given useful evidence too. Keep only
anonymous observations. These targets have no measured player results yet.

**For each implementation slice**, reproduce the gap first, write a
failing behavioural test, make the smallest playable change and use the
real controls. Compare before and after, request an independent sub-agent
review and record decisions, contrary evidence and remaining limits.
Push reviewed batches to the same PR while it remains open.

- Exercise phone portrait and landscape at 320 × 568 and 568 × 320,
  touch Chromium and WebKit, keyboard, 44 CSS pixel actions, sound off,
  Quiet and reduced motion. Check heat, frame pacing and touch comfort
  separately on physical devices.
- Across drawing, placement, play, export and offline reopen, protect
  the source and deliberate edits. Test cancellation, interrupted saves,
  old worlds and deletion. Before persisting anything new, decide who
  owns it, how to forget it and what a guest can see.
- Keep solo play available offline without login. Test shared outcomes
  with two clients and the existing room roles. Defer public discovery,
  unrestricted sharing, external generation, competition and daily chores.
- Measure the complete cold installation on each change. The
  [last measurement](../../apps/fjordfall/audit/story/installation.md)
  used 1,956,544 gzip response bytes. Keep below 2,000,000 including the
  offline worker. Reuse assets and generate variation locally. If a new
  region exceeds the remaining 43,456 bytes, simplify or defer its detail
  before sacrificing offline access or the player's visual choices.

If makers keep the original owl, find out why. If they spend the whole
session widening the teapot door for a friend, follow that idea next.

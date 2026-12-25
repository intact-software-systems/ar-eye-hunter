# Fjordfall · Worth Showing

**Would a child run across the room to show somebody what they made?**

## Implementation evidence on PR #1181

| Initiative           | Evidence and open questions                                                                                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beautiful by Default | [Twelve comparisons](../../apps/fjordfall/audit/worth-showing/README.md#twelve-drawings-without-repairs) include the weakest side views.                                                                                                                                                          |
| The Magic Moment     | [Wake and release](../../apps/fjordfall/audit/worth-showing/README.md#the-first-reply) cover directional replies, replay, postcards and a single editable placement.                                                                                                                              |
| A Living World       | [The shore and ridge](../../apps/fjordfall/audit/worth-showing/README.md#a-shore-that-notices) respond in solo play. Unaided discovery remains open.                                                                                                                                              |
| My Little Universe   | [A shared visit](../../apps/fjordfall/audit/worth-showing/README.md#4a--take-the-shell-home) can leave a souvenir, welcome and story. Offline recovery is tested. Recall after a break is unknown.                                                                                                |
| Playtest and Polish  | [Automated findings](../../apps/fjordfall/audit/worth-showing/README.md#5b--what-broke-in-the-automated-walks) include the measured cold install. The [field trial](../../apps/fjordfall/audit/worth-showing/field-trial.md) needs first visits, returns, new-player retests and physical phones. |

## The experience we want

A player draws a crooked whale with a fountain on its head. On the first turn
the belly has weight, the flipper still stands out and the fountain stays
delicate. The player taps the water. The whale dips, rises and blows a tiny
rainbow through the player's own spray. A seal follows the ripples to a cove.
On a later visit the whale recognises the cove. The player adds a yellow star
to its tail and takes a picture of the two of them there.

That is the experience to aim for. A key that rattles, opens a gate and
returns to its hook should feel just as personal. A drawing can stay still.

## Where we start

[Look What I Made](fjordfall-look-what-i-made.md) established the journey from
paper into play. The [twelve drawings](../../apps/fjordfall/audit/creations.md)
exposed the cost of losing a recognisable feature during a turn. The
[follow-up captures](../../apps/fjordfall/audit/changes/README.md) show the
repairs already available, including two-angle comparison, local thickness,
painted joints and improved steering views. Players can also [wake a drawing, meet it and return offline](../../apps/fjordfall/look-what-i-made.md).

The next question is how much of that quality a beginner gets **before
finding the advanced tools**. The audit used scripted input. It cannot tell us
what a child notices, enjoys or chooses to revisit.

| Order | Initiative           | Question that earns the next investment          |
| ----- | -------------------- | ------------------------------------------------ |
| 1     | Beautiful by Default | Is it mine from the first turn, without repair?  |
| 2     | The Magic Moment     | Does it respond to something I did?              |
| 3     | A Living World       | Can I see a consequence and follow it somewhere? |
| 4     | My Little Universe   | When I return, can I tell what we did together?  |
| 5     | Playtest and Polish  | Can a newcomer do this unaided on a real phone?  |

[Product direction FJ148](../../docs/decisions/fjordfall/fj148.md#fj148)
sets the order. Each phase below has two playable slices. The first two
are ready to investigate. Choose the detailed approach for each later pair
from the preceding evidence. Run small play observations throughout when
available. The final initiative brings them together.

## 1 · Beautiful by Default

**Recommendation.** Start with a reversible first shape derived locally from
the marks. Give it a pleasing side profile while preserving the painted face.
Use the same result in Make 3D and Wake up. Keep manual Blocky, Round and
region tools within reach. No species guess, automatic eyes or extra setup.

### Phase 1A · A first shape worth turning

**1A.1 · Give broad shapes weight and keep fine marks light.** Start with
Blueberry and Relay. Replay both on the current build through Make 3D with
no adjustments. Capture the paper, painted side, quarter turn and true side
at equal scale. Compare the same drawings through Wake up. Record how many
repairs are needed and which features disappear. Keep the current result as
the control even if it already wins.

- In the [drawing conversion](../../apps/fjordfall/src/drawing/forms/outline-options.ts)
  and [regional profiles](../../apps/fjordfall/src/drawing/forms/round-sections.ts),
  trace how ink becomes depth. First test a broad oval with an asymmetric
  thin stroke and a stepped rectangle. Use the existing profiles where they
  suffice. Try smoothly graduated depth inside broad ink, shallow tips and
  straight faces at deliberate corners. Keep ambiguous marks as drawn.
- Pass when the whale has a fuller centre than its spray, the robot keeps
  square steps, and the front projection preserves the original coloured
  footprint. A dot, disconnected accent and open line must survive. Translate
  and recolour the fixtures to rule out a hidden dependency on the examples.
- Exercise [shape choices](../../tests/playwright/fjordfall/shape-choices.spec.ts)
  and [waking](../../tests/playwright/fjordfall/wake-drawing.spec.ts) through
  visible controls at 320 × 568 and desktop size. Compare saved, reopened and
  cancelled results with the source. No new prompt, no extra tap, no change
  to a previously sculpted draft. If the side already passes, investigate
  lighting or framing before changing geometry.

**1A.2 · Keep the space inside the drawing.** Turn Warm heart and Sun key.
Compare a deliberately clear handle, a coloured centre, an enclosed window,
a near-closed contour and two touching loops. Check empty space along the
viewing direction as well as the visible outline. A dark patch can look like
a hole in a still.

- Start from the current opening preview. Preserve genuine through-holes by
  default and protect coloured centres. For an ambiguous pocket, let one
  tap preview a local opening with immediate reversal. Leave other regions
  and protected layers alone. Preserve the source for Reset.
- Pass when the background is visible through both intentional holes on the
  first turn, the coloured centre stays solid and the player can reverse
  one loop independently. Verify undo, cancellation, placement and offline
  reopen. Repeat the whale and robot checks. Reject a change that makes a
  common drawing worse to rescue a single outline.

### Phase 1B · Finish the first impression

**1B.1 · Let paint read in different light.** Keep the maker's palette. Use
soft edge light and contact shadows to separate Cherry racer's dark wheels
from the road and Luma's strands from the water. Compare bright, dusk and low
graphics views. A printed detail must stay legible without a colour edit.

**1B.2 · Make one personal change easy.** Offer a direct way to exaggerate
one chosen part, such as Mossback's ridge. Show the change on the object
and let the player undo it or keep both versions. Pass when the two versions
are recognisably different after reopening and all other marks survive.

**Exit exercise.** Run all twelve without manual repair. Compare front,
turned and play views at matching scale. Record the strongest and weakest
result for each and show the failures. Ask a second viewer to match each
turned creation to its paper among similar silhouettes. Any lost mark,
sealed intentional hole or damaged draft blocks adopting the new default.

## 2 · The Magic Moment

**Recommendation.** Extend Wake up into a short exchange with the maker.
Give control immediately. Keep the existing path back to paper.

### Phase 2A · My mark responds

**2A.1 · A first breath.** Let the paper lift into the same shape the player
just saw. A moth flexes its painted wings, a racer settles on its wheels, a
scribble gently rocks. Follow explicit joints and movement choices. A still
object can catch the light. Pass when a tap during the reveal works immediately
and reduced motion offers a readable pose without camera travel.

**2A.2 · A reply to my gesture.** Tap beside the creation to invite a turn,
dip or roll towards that spot. Offer the same exchange by keyboard. Try
opposite sides, repeat and stop. A player should be able to predict the next
response. Silence, low graphics and unavailable sound must preserve the cue.

### Phase 2B · Take it with me

**2B.1 · One continuous arrival.** Carry pose, scale cues and painted side
from preview into a suitable patch of land, air or water. Try a fish on a
dry island. Offer a safe alternative and a return to paper. A cancelled or
interrupted arrival must leave no stray copy.

**2B.2 · My favourite instant.** Let the player replay the exchange or keep
one frame as a private postcard. Keep sharing optional. Pass when the player
can change the drawing, wake it again and still find the original picture
offline. Replaying must never multiply companions or placements.

**Exit exercise.** Time first mark to first intentional reply. Aim for
30 seconds with a simple drawing, excluding download. Record drawing time
separately so taking pleasure in drawing never counts as getting stuck.
Observe whether anyone deliberately repeats the exchange.

## 3 · A Living World

**Recommendation.** Make one familiar shore respond richly before spreading
the idea to other landscapes. Build on the rain garden, shell trail and
existing residents. Leave quiet worlds quiet.

### Phase 3A · Follow a consequence

**3A.1 · The shore notices.** A swimming drawing leaves ripples that bend
reeds and interest a nearby animal. A rolling invention scatters pebbles
along the bank. Pass when direction and timing explain what caused the
change, and stopping lets the shore settle. Keep targets and controls clear.

**3A.2 · A discovery without a quest panel.** Let a curious resident follow
the ripples towards a sheltered cove. A distinctive rock and a moving patch
of foam give the same clue with residents off. Players can ignore it, arrive
on foot or turn back. Check that the route is still readable without audio.

### Phase 3B · Change the place through play

**3B.1 · Another way through.** Let a player use a drawing to lift a fallen
branch or fly over it. A walker can take the longer bank route. Test all
three with an empty library. No required costume, companion or machine.

**3B.2 · A second landscape with different behaviour.** In the highlands,
let wind carry seeds towards a ridge and a sail catch the gust. Follow the
same cause, clue and discovery pattern with different movement. Preserve
sandbox freedom and keep adventure objectives clear of ambient distractions.

**Exit exercise.** Ask a newcomer what changed and where they want to go.
Observe a detour and a deliberate return. Compare a busy shore with a quiet
one on the same phone. Reduce simultaneous effects before sacrificing
steering, legibility or offline play.

## 4 · My Little Universe

**Recommendation.** Make a few shared moments visible in places the player
already visits. Use the companion's home, Continue and private postcards.

### Phase 4A · Remember who was there

**4A.1 · A souvenir with a story.** Offer a shell from the cove to place
at home. The friend who was there can recognise it. A second friend has its
own history. Passing the same landmark repeatedly creates no clutter.

**4A.2 · A familiar welcome.** On returning, the explorer and companion
can repeat their shared gesture beside the souvenir. Keep the explorer's
chosen appearance and the friend's taught movement. Pass when a player can
recognise the pair, skip the welcome and move immediately after offline reload.

### Phase 4B · A world I can curate

**4B.1 · My view of home.** Let a player choose the landmark and portrait
used for Continue. Two worlds with the same name should be distinguishable.
Moving the home or deleting the picture leaves a useful fallback.

**4B.2 · Tell it my way.** Let a player arrange a few private moments into
a short visit or postcard sequence. They choose what a guest sees. Test
removal, a guest copy and returning offline. Private history stays private,
and removing a souvenir leaves the drawing and learned tricks intact.

**Exit exercise.** Revisit after a break with two similar drawings and two
worlds. Ask the player to find one friend and tell what happened. Check that
editing a copy never changes the original's story. No streaks, guilt prompts
or penalties for time away.

## 5 · Playtest and Polish

**Recommendation.** Use observation to decide what to simplify. Keep
automated proofs, device measurements and player reactions separate.

### Phase 5A · Watch the first visit and the return

**5A.1 · A blank page on a real phone.** Start with five first-time players
in the existing eight-and-up trial. With appropriate adult permission and
the child's agreement, include younger beginners in a separate round before
claiming the experience works for six-year-olds. Offer a simple invitation,
“Make something of your own and show me what it can do.” Allow free drawing.
Record time to first mark, first reply, requests for help, wrong turns and
voluntary replay. End whenever the player wishes.

**5A.2 · Come back another day.** Invite the same players to find a creation
and change something together. Observe recall, discovery, attachment and
whether they choose to show anything. Keep only anonymous counts and brief
observations. No names, photos, recordings or artwork. Record unavailable
sessions as unknown. A small pilot guides design and cannot establish a
population success rate.

### Phase 5B · Remove friction and prove the result

**5B.1 · Fix the biggest observed pause.** Rank by lost work, blocked play,
then repeated confusion. Reproduce the leading problem, test it before a
change and repeat with new players. Aim for at least four of five per round
reaching an intentional reply unaided within the first five minutes and
four of five returning players finding their creation unaided. Report raw
counts, elapsed times and help separately. Treat the 30-second exercise as
a separate measure of the short path.

**5B.2 · Keep the magic on modest devices.** Compare a small Android phone
and an iPhone in portrait and landscape, cold and offline. Measure input
delay, slow frames during wake and a busy shore, memory after repeated world
switches and interrupted save recovery. Target responsive taps within 100 ms
and at least 30 fps during ordinary play. Report slow frames and the device
used. Verify reduced motion, sound off, keyboard access and low graphics.

The [last measured installation](../../apps/fjordfall/audit/changes/README.md)
was 2,230,546 gzip response bytes. Recover the earlier **under 2,000,000
bytes** target for the complete cold visit. Measure by asset, remove duplicate
cost and compare matched pictures before reducing detail. Reopen offline,
draw, wake, play and return home with networking disabled. Moving essential
downloads to the next screen does not meet the target.

**Exit exercise.** Publish the anonymous observations, device results and
remaining misses alongside the automated evidence. An untested device or
unobserved player outcome stays open even if every browser check passes.

## How to implement each pair

1. Start with the current build and a second, contrasting creation. Capture
   the shortest player route, visible failure or missing capability and its
   owner. Extend existing checks where they already exercise that route.
2. Reproduce bugs in a failing test first. For new work, compare a small
   playable experiment against the original. Preserve the undo path, local
   saves, quiet mode and offline use. Require direct evidence before changing
   a shared Rallar capability.
3. Have one independent reviewer judge the experience against the original
   drawing and another inspect the change and tests. Give confirmed findings
   to a separate fixer with a failing regression case. Repeat review.
4. Show the result and the weakest counterexample on the PR. Ask whether the
   maker gained control, recognition or a reason to return. Keep, simplify
   or discard the experiment accordingly. Publish each coherent improvement
   and choose the next pair from that evidence.

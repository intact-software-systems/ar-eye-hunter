# Fjordfall · Draw. Play. Repeat.

[Implementation and evidence](../../apps/fjordfall/audit/repeat/README.md) · [Original vision](fjordfall.md) · [The Magic Is Mine](fjordfall-the-magic-is-mine.md) ·
[Decision FJ173](../../docs/decisions/fjordfall/fj173.md#fj173) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

**I swim my fish to a little cove. I want it to live right here. I tap Keep here, then draw a bird. I can still see my fish.**

Prioritise this loop over new features. A player should always be able to answer
three questions. Is this creation in my world? Where will it be tomorrow?
How do I draw the next one?

## What went wrong

A maker reported reaching exactly the right spot in play, losing that spot
and struggling to begin another drawing. We have no recording of their exact
route. Several current paths can look like success.

- [Rehearsal](../../tests/playwright/fjordfall/creation-journey.spec.ts) lets the player steer before committing. [Build](../../apps/fjordfall/src/world/placement/confirm-placement.ts) needs a separate confirmation.
- [Launch](../../apps/fjordfall/src/world/release-creation.ts) can save a copy before play begins. Its starting point and the place the player eventually reaches can differ.
- [Quick build](../../tests/playwright/fjordfall/quick-build.spec.ts) offers drawing in the current world. The returning player's [Home screen](../../apps/fjordfall/src/home/home-screen.tsx) can start a different blank world.

The [previous challenge](../../apps/fjordfall/audit/mine/README.md) checked
one creation at a time. This time the test continues through three original
drawings, two changes of medium and a cold return to one world.

## The experience to ship

Use three visible actions in the world. **Draw** opens fresh paper here.
**Play** gives control back to the player. **Edit** changes a selected creation
or the landscape. Keep Home reachable. Shape, movement, materials and precision
tools stay available when wanted. A still house needs no animation lesson.

After drawing, **Bring into my world** shows the real creation in the current
world, near the player. Keep the camera on it. Let the player tap, drag or
take control immediately. Swim suggests water, Fly allows height and a still
building rests on ground. A player can change their mind without redrawing.

| What the player sees      | What it means                                                  | What happens next                                                                                  |
| ------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Finding a home · Preview  | No resident yet. Show draft save status separately.            | Steer or drag. Keep here confirms the visible spot.                                                |
| Lives here                | The creation already has a saved home.                         | Play freely. Move home offers Keep here at the current pose.                                       |
| Away from home            | Play has moved a resident away from home. Mark the saved spot. | Keep here changes its home. Keep playing dismisses the offer. Return home restores the saved pose. |
| Saving…                   | The position is captured.                                      | Prevent a duplicate tap. Preserve the draft until storage confirms.                                |
| Fish lives here · Saved   | The world contains the creation once.                          | Show Undo, Keep playing and Draw another without a blocking dialog.                                |
| Couldn't save · Try again | The last good world is intact.                                 | Keep the drawing and intended spot available. Never show Saved for a failed write.                 |

Use the drawing's own name or thumbnail. Show the actual world name on the
placement bar. A short ripple, landing shadow or footprint reinforces the
result. Text and a stationary marker convey the same meaning without sound,
colour or motion. Keep a visible way to check home after the celebration fades.

## The fish, bird and house acceptance test

Give a first-time maker one invitation, without demonstrating any controls.

> Draw a fish and swim it to a place you like. Make a bird fly above it.
> Build a house beside the lake. Tomorrow, show me where they all live.

Use a blank editable lakeside world with a recognisable rock, open sky and
a clear bank. Start without a saved drawing. Use original marks, such as
a striped fin, one long wing and a red door. Keep the following script for
the observer and automated tests only.

1. **Fish.** Draw it, choose Swim and enter the lake. Steer past the first
   suggested spot to the rock. Keep here while facing the shore. Verify one
   resident at the chosen position, depth and heading. Swim away for fun.
   The original home stays visible and unchanged.
2. **Bird.** Tap Draw another once. Fresh paper appears in the same world.
   Draw a bird and fly above the rock. Keep here at a chosen height. Verify
   two distinct residents, the bird's altitude and the unchanged fish.
3. **House.** Draw again. Drag the house onto the bank, turn its door toward
   the lake and keep it still. Verify three residents. Undo removes just the
   house. Redo restores the same house once, with its orientation intact.
4. **Tomorrow.** Close the app after Saved. Reopen offline and continue the
   same world. Find the three marks and homes without using the library.
   Compare the saved world identifier, object identifiers, positions, facing,
   movement settings and artwork with each accepted result. Start a fourth
   drawing, leave it unfinished and return. Recover that draft separately
   with exactly three residents.

Compare the accepted home before autonomous movement resumes. A roaming fish
starts at its cove and a flying bird starts at its air position. Neither has
to freeze there forever. Show any necessary grid adjustment **before** Keep
here. A silent move to the nearest valid spot fails the test.

## Delivery order

### Phase 0 · Reproduce the frustration

| Slice                  | Change or experiment                                                                                                       | Evidence required                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0A · Where did it go?  | Run the full invitation on the previous build through rehearsal, direct placement and launch. Include an existing swimmer. | Capture the first wrong turn, visible buttons, intended spot, exported objects and reopened result. Keep failed attempts.                       |
| 0B · Can I draw again? | Try from Play, Edit, a pending placement and Home. Interrupt before and after confirmation.                                | Count taps, unwanted copies, changed world IDs, lost drafts and help requests. Add failing browser checks for the smallest reproducible breaks. |

### Phase 1 · Make placement unmistakable

| Slice                 | Implementation                                                                                                                                             | Exit check                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1A · One entrance     | Default Bring into my world to the current editable world. Put destination changes behind the world name. Offer practice separately with a visible return. | A still drawing reaches the real bank without a destination picker or movement wizard. Practice never claims placement. |
| 1B · One confirmation | Use the same Keep here action and saved feedback for new, moved and launched creations. Check for an existing resident before adding one.                  | Double tap, slow storage and an existing launch each leave exactly one object. An error offers retry.                   |
| 1C · First repeat     | Put Draw another beside Keep playing immediately after confirmation.                                                                                       | Place two simple drawings consecutively without opening Home, the library or Quick build.                               |

### Phase 2 · Let play choose the spot

| Slice                   | Implementation                                                                                                                 | Exit check                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2A · Fish first         | Take the steered swimmer's actual position, depth and facing on Keep here. Check clearance and the existing swim route.        | Swim away from the suggestion and keep the cove without repeating placement. If too shallow, highlight safe water and offer a visible adjustment. |
| 2B · Bird               | Preserve height and heading. Show a ground shadow and simple Up, Down and Land controls.                                       | Keep the bird over the fish. A blocked flight position remains adjustable. Landing is optional.                                                   |
| 2C · House and machines | Support direct drag, tap to move, turn and optional fine adjustment. Keep vehicles where stopped. Move linked parts as a unit. | Place the house facing the lake. Driving a crane home preserves its joints. Explain unsafe loads before committing.                               |
| 2D · Change home        | Offer Keep here when an existing resident stops away from home. Keep ordinary play temporary until chosen.                     | Move the same fish twice, undo once and return. Identity, abilities, memories and unrelated objects survive.                                      |

### Phase 3 · Make another drawing effortless

| Slice                        | Implementation                                                                                                                                 | Exit check                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3A · Always reachable        | Keep Draw visible in Play and Edit. Separate New world from Draw on Home. Return to the same camera and nearby landmark.                       | One tap from the world to paper on a narrow phone. No clearing the old canvas by hand.                                                                                        |
| 3B · Protect unfinished work | Preserve the previous draft, selection and intended pose before opening fresh paper. Offer Resume with a thumbnail.                            | Start another while positioning. Resume either drawing without overwriting the other or planting an extra resident. If preservation fails, stay with the drawing and explain. |
| 3C · Predictable exits       | Back returns one step. Cancel reverts just the open tool. Done accepts that tool. Home preserves work. Undo reverses a committed world change. | Browser Back, touch Back, Escape and Home followed by Continue agree. No tool silently commits a placement.                                                                   |

### Phase 4 · Make the world trustworthy

| Slice                  | Implementation                                                                                                                                                 | Exit check                                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4A · Interrupted saves | Recheck the destination and permissions on return. Reconcile a pending draft with any completed placement before retrying.                                     | Interrupt before, during and after saving. Reopen to one recoverable draft or one resident. A deleted destination never redirects silently.           |
| 4B · Safe boundaries   | Start with editable solo worlds. Keep adventures, guest visits, shared editing and explicit copies subject to their current permissions.                       | Explain where changes can be kept. A visitor cannot change the host's home or expose private drafts. Older worlds reopen without a forced conversion. |
| 4C · Phone layout      | Keep the model and target visible above one stable action row. Use labelled targets at least 44 CSS pixels high and wide, safe areas and keyboard equivalents. | Rotate during flight, open a drawer and return. Keep here, Back and Draw stay reachable without overlapping steering.                                 |

### Phase 5 · Prove the whole loop

| Slice                   | Implementation                                                                                                                                                                     | Exit check                                                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5A · Repeatable journey | Automate the complete invitation through visible controls on desktop Chromium and phone WebKit and Chromium. Repeat at 320 × 568 and 390 × 844, landscape, Low and reduced motion. | All runs preserve the three homes, marks and fourth draft offline. One confirmation per home, one action to fresh paper, zero duplicates or surprise worlds.  |
| 5B · Real makers        | Observe five first-time makers on physical phones, including a next-day return. Record anonymous counts and the first hesitation.                                                  | Each maker can tell what was placed and start another drawing unaided. Investigate every loss, rescue prompt or wrong-world return before expanding features. |
| 5C · Release checks     | Compare first visit, offline restart, steering response and frame pacing against the frozen build. Replay the older creation, undo, room and adventure journeys.                   | Stay below 2,000,000 gzip response bytes including offline installation in both engines. Publish failures and remaining uncertainty separately from passes.   |

## Implementation discipline

Begin with 0A and 0B. Use the evidence to order fixes within each later
phase. For each slice write a failing behaviour test, implement the smallest
useful change, request independent review and replay the previous journey.
Pair screenshots of controls with saved-world comparisons. A screenshot
alone cannot prove placement. Use team artwork for published captures.
Keep physical-device observations separate from emulation and report the
five-person pilot as counts. Publish decisions and results on PR #1181.

Preserve [private swim recovery](../../docs/decisions/fjordfall/fj170.md#fj170)
and [the maker's ownership](../../docs/decisions/fjordfall/fj172.md#fj172).
Reuse existing world validation, undo and offline storage. Check older
saves before deciding whether any format change is necessary. Leave new
content and unrelated visual upgrades until this journey works.

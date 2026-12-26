# A World of My Own

[Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-a-world-of-my-own.md) · [Decision FJ160](../../../../docs/decisions/fjordfall/fj160.md#fj160)

## Try it in one sitting

1. Teach a companion a hop. Show it twice and introduce a second friend.
   Travel with the first one again and wait near the second. Watch who
   starts and who answers. Decline, play along or choose **Draw here**.
2. Draw a crooked stage, a wavy line or one dot. **Preview here** keeps an
   editable copy in My library. Place it, resume and make it hop. Cancel
   instead to keep just the library version. **Quick build → Ideas here**
   also works without a companion.
3. From **Home → Choose world → My island**, pick the drawings you want
   to exhibit. Add a village square or a berth. Return beside a landmark.
   Move a copy in Build and compare it with the original.
4. Choose **Festival of Inventions → Creature Show** and pick a saved
   drawing. Interrupt the greeting, arrange a performance and keep a
   postcard. Reopen the album offline.

## What changed and what we tested

| Slices | Playable outcome                                                                          | Evidence and review                                                                                        |
| ------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1A–B   | Friends trade a favourite trick and point out a shared interest.                          | [Timing, interruption and stationary gestures](friends.md)                                                 |
| 1C–F   | Choose a resting place, watch weather responses, move a meeting and decorate undisturbed. | [Outings, collision checks and Quiet](friends.md#favourite-corners-and-weather--1cd)                       |
| 2A–B   | Start on separate paper with an optional guide.                                           | [Drawing and placement](spark.md)                                                                          |
| 2C–F   | Try a crossing, inspect a parcel, greet the result or pin the idea for later.             | [First hop, Undo and phone controls](spark.md#returning-with-an-idea)                                      |
| 3A–B   | Return to a landmark and distinguish a snapshot from its source.                          | [Offline return and private links](island.md)                                                              |
| 3C–F   | Set up a square, launch a copy, display two versions and add a keepsake.                  | [Berths and expansion](island.md#a-stage-and-working-berths)                                               |
| 4A–B   | Rehearse a show or fly a parade.                                                          | [Cast, interruption and route width](festival.md)                                                          |
| 4C–E   | Race, deliver or step through a machine.                                                  | [Course simulations and factory](festival.md#impossible-race-delivery-challenge-and-wonderful-machine)     |
| 4F–G   | Conduct the lights and prepare an invitation.                                             | [Silent rehearsal and sharing boundary](festival.md#night-of-lights-and-grand-exhibition)                  |
| 5A–C   | Follow a gaze, see weight and compare finishes with the source.                           | [Poses and matched trout views](wonder.md)                                                                 |
| 5D–F   | Bend grass, see inside a cabin and keep a performance.                                    | [Contact and light](wonder.md#5de--ground-and-shelter) · [Postcard](festival.md#from-paper-to-performance) |

## Limits worth trying in play

- Friends point from safe positions. A route can turn back. A planted
  shape remains the maker's interpretation. Friends can look at it and
  the maker can offer a hop. No species or purpose is inferred.
- An island stage is editable scenery. Festival rehearsal uses copies in
  its own space. The factory uses its working kit. The player can change
  it in Build. A keepsake is a drawing the maker places deliberately.
- Existing walking, swimming, water, snow and house controls still apply.
  A roof cutaway shows the visit without moving the camera. Fine curves
  remain optional. All new visual work runs locally with the existing
  models and materials.
- Test worlds used artificial drawings. The private exhibition test ends
  before sharing. No live guest was invited. The [field study](../worth-showing/field-trial.md)
  still needs consent, real devices and first-time players. Compare the
  dragon, pot, fish and scribble against the original drawings without
  labels. Record voluntary drawing, return, heat and touch comfort separately.

## Checks on this branch

The tests preceded the behaviour in each group. The linked notes capture
the failures, fixes and sub-agent review findings. The combined suite
first picked up two tests while their implementations were in progress.
A later run mixed two versions of the reaction arguments. After the
edits settled, the full Fjordfall suite passed. The additional stage
regression brought the final count to **2,356 passing tests in 297 files**.

The production build, test typecheck and repository structure check passed.
The build still reports the large game chunk. The scoped style scan
reported 94 non-blocking findings across Fjordfall. The ten matching
changed files were in the warning tier for cognitive load. Review kept
related play and rendering decisions together and grouped the new timing
and greeting arguments. Unrelated files were left alone.

A combined WebKit run passed 27 journeys across all five initiatives
before the final invitation artwork. The focused comparisons include
touch Chromium. The factory waits for actual cart readiness. A parallel
Chromium run was still displaying the first greeting at the 25-second
limit. Browser timing with software rendering is not a device benchmark.

The final combined invitation, drawing and first-visit rerun passed
**14 of 14** across touch Chromium and phone WebKit, including the
previously slow greeting. Both servers counted **1,992,475 gzip response
bytes** on a complete cold install without repeated asset bodies.
That is 9,060 bytes above the earlier 1,983,415 baseline and leaves
7,525 bytes below the 2,000,000 target. The count excludes headers,
browser storage overhead and the documentation screenshots.

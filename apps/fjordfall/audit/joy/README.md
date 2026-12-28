# The Creation Experience Challenge

[The Joy of Creating](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-joy-of-creating.md) · Baseline 7ed1f40e75

## 10–11 · Can I find my way back?

| Make 3D                                                                                                                                                             | Swim                                                                                                                                                                                | Place in world after Escape                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Trout in Shape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/phone320shape.jpg) | [Swim options scrolled past Back](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/phone320swim.jpg) | [Fish above dry ground](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/phone320place.jpg) |

Six runs on the unchanged production bundle used WebKit and touch Chromium
at 320 × 568, 390 × 844 and 1366 × 768. Each used reduced motion and a
fresh profile. The wide viewport still used touch emulation.

1. Try the trout → Make 3D → Bring to life → Swim. At 320 the visible
   preview was 250 × 166. The dialog had scrolled past Back and Cancel.
   **Blocked visually** until scrolling. Escape closed the whole workshop.
2. One tap on Place in world then showed the trout upright above grass.
   The shape canvas was 320 × 388 and placement just 320 × 196, or 34.5%
   of the viewport even before subtracting overlays. No swim intent was
   visible. This is a reproducible route to confusion, not a reconstruction
   of the player's exact session.
3. Cancel returned to Create. Place in world → Home → offline reload kept
   the Continue card labelled Place in world in all six runs. This checks
   the cue only. Check the saved position and identity separately.

All six scripts finished in 24.1 seconds combined with two workers.
Completion includes the failed intent above. No unaided player observations
or physical device measurements are inferred from these scripts.

## Other starting points

- [Fish and companion journeys](fish.md) compare a hand-drawn fish and the starter.
- [Shaping, redraw and changing movement](clay.md) include the misleading Move command.
- [Building](build.md) records the road, underwater chest, bird, house and machine attempts.

## First recovery checks

The 320 × 568 WebKit assertion for a fully visible Back failed on the
unchanged dialog. Keeping the exit row in view and routing browser Back
through it restored the movement choices. A second failing journey exposed
the missing shortcut from paper. Both now pass. Place drawing uses the
existing volume and placement checks. Back returns to Draw, Build reopens
the parked preview, and Continue restores it offline. Cancel still discards
placement. The existing workspace stores the draft and preview. Browser
history only handles navigation.

## Shape, rehearsal and return

| Depth after reopening Shape                                                                                                                                                   | Steering a winged trout                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Depth above the longer tool list](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/depth.jpg) | [Manual flight on the practice course](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/climb.jpg) |

At 320 and 390 the longer tool list pushed Depth out of reach. Putting
the slider first restored both checks. The swimming preview and its
controls now occupy separate rows in portrait so scrolling the controls
leaves the fish visible. The old and new Back buttons initially had the
same accessible name. Back one stage distinguishes the underlying editor
from the dialog. Both affected return journeys passed on rerun.

The practice course already runs a private simulation. The steering test
first measured zero difference between left and right. Take control now
feeds the selected movement into that simulation. Watch demo and Restart
preview both clear the controls. An independent review found that the
automatic 3.5 second loop also reset a manual trip. Manual steering now
runs until the maker stops it.

### 02 and 13 · Change movement

Previously a drawing with travel enabled could reach “Remove other movement
before swimming”. The new swimming copy keeps its painted parts. Its
original retains the driving, flying or floating controls. Try Fly →
Keep for later → Bring to life → Swim. Release the winged copy and choose
Become fish. Hold Rise to fly over water and Dive to return. The flight
stays over a valid landing area, up to four metres above the surface.
Leaving control returns the swimmer to the water before its rest schedule
takes over. Dry land travel uses the original. A dive never rewrites a
saved route.

The first steering and flight tests failed before implementation. Eight
framing and five swimming tests passed after the first corrections.
Six WebKit journeys passed together including the flying copy, the
steering controls, the offline return and the rotated play controls.

## Keep my spot

The first change held a spot while the workshop stayed mounted. A trip to
Draw then Make 3D lost it. Back to Shape now stores the world reference,
spot, heading, swim settings, suggested details and path on this device.
Reopening resolves the destination from the current library and checks
geometry again. It cannot restore a deleted world or grant permission to
edit it. Cancel clears the saved choice. A separate Playwright run
verified Stay nearby and the turned heading through Draw, Home and an
offline reload. Reloading the editor directly after Cancel opens the
editor, so the final assertion checks that screen.

Draw offers Make 3D, Animate and Place without going through Build. Animate
opens the movement choices and Cancel returns to paper. A 320 px check
initially found no Animate control. All six WebKit navigation, rotation
and compact workshop cases passed after implementation. Top and Side now
keep the previous 3D angle, pan and zoom for the session.

## Release candidate · 20 December 2026

[Watch a trout return to the chosen water cell](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/joy/fish.webm) ·
[Why the spot is private](../../../../docs/decisions/fjordfall/fj170.md#fj170)

On the recording, watch the position before Back to Shape and after
Place in water. Both reads show X = 14.5. The recorded WebKit run used
the included trout and a 390 × 844 viewport. The movie lives with these
notes and stays out of the download.

| Phase           | Change the maker can try                                                                                                                 | How to check it                                                                                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 · Challenge   | Compare the two routes from paper with a hand-drawn fish and the trout.                                                                  | The baseline above and the three linked reports cover journeys 01–15. Some use simplified drawings or seeded worlds.                                                                          |
| 1 · Navigation  | Browser Back on paper returns Home. Escape from Swim returns to movement choices. Cancel from a resumed swim forgets that water preview. | Continue the same drawing. Reload offline immediately after the dialog closes. Check for Bring to life instead of a discarded spot.                                                           |
| 2 · Workshop    | Choose Make 3D, Animate or Place from paper. Back to Shape parks a swimming preview.                                                     | Change the tail, then resume. A changed lake or a larger drawing must pass the current fit check.                                                                                             |
| 3 · Placement   | Tap or drag, try a dive and confirm. Use Move again or Undo on arrival.                                                                  | For a ready swimmer in suitable water, Place in water → tap → Let it swim! takes three actions. The distant lake still needs area selection. See the exported coordinates in [fish](fish.md). |
| 4 · Shape       | Choose Puff, adjust the brush, lift a cheek and inspect it in View. Try a paired wing or a new finish.                                   | Check the opposite face and Undo. See [clay](clay.md) for the block, paint and attachment comparisons.                                                                                        |
| 5 · Rehearsal   | Take control of a practice flight. Try Float or Stay still directly in Animate.                                                          | Back restores keyboard focus to the chosen motion. Stay still anchors the copy while existing part animations play. Boat and Building placement still handle confirmation.                    |
| 6 · Consistency | Hide tools, rotate the phone, return from an inspection angle, then open offline.                                                        | At 320 × 568 compact sculpting and general placement each leave about 74% for interaction. This measurement does not extend to every open drawer or orientation. See [building](build.md).    |

### What changed after review

A moving neighbour could enter the new machine's path even if the two
rest poses were clear. Placement now compares both swept volumes. It
warns and lets the maker choose. A storage race also let a rapid Chromium
reload restore a cancelled preview. Closing a parked dialog now waits
for deletion. Animate from paper also waits for the saved preview. The
first test of this shortcut opened fresh movement choices and lost sight
of the lake. Both engines now resume it. Browser Back respects a pending
placement save.

The broader workshop run passed 97 of 98 checks before the Cancel fix.
The affected case passed again in both engines in the final 54-case
navigation, sculpting, Home and placement run. All six first-visit checks
passed. Both engines transferred **1,953,130 gzip response bytes** each,
including offline installation. This leaves 46,870 bytes under the cap.
The production build retains a large chunk warning.

### Frame timing and remaining evidence

One local run sampled browser animation callbacks during five centre
selections and Pull actions with Puff, then separately during three
24 px out-and-back drags over water. An initial sculpting probe only
dragged the model and failed to enable Keep edit, so those timings were
discarded. The repeat checked that the edit could be kept. These are
callback intervals on the host, including automation overhead. They do
not establish displayed frame rates or physical device responsiveness.

| Engine at 390 × 844 | Puff samples / median / p95 | Water samples / median / p95 |
| ------------------- | --------------------------- | ---------------------------- |
| Chromium touch      | 31 / 16.4 ms / 22.6 ms      | 107 / 16.7 ms / 18.3 ms      |
| WebKit              | 56 / 6 ms / 14 ms           | 21 / 6 ms / 8 ms             |

### Limits to preserve in the next playtest

- **Discovery.** No first-time makers observed. The 90% target remains unknown. Start with the five-person pilot in the plan. Check finger occlusion, enlarged text, screen reader use and actual Android Back on hardware.
- **Continuity.** Back to Shape explicitly parks a swim. An abrupt exit from an unparked experiment can lose it. The preview and world use separate storage operations. If the app is killed during cleanup after release, check for a stale preview before confirming again.
- **Placement.** The shared interaction is preview, move, confirm and undo. Swimmers, general objects and launches still have distinct controls. A pond opens a new editable world. Older builds can reject below-water heights. The bird check establishes clearance over a tree and the house check establishes open space in front. Sustained flight and walking through the doorway remain unverified.
- **Creative range.** Joint turns use quarter turns. A winged swimmer can fly over safe water. Driving on land uses the original drawing. The machine warning is conservative and omits moving cargo, terrain and vehicle travel.

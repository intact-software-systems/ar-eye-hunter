# The Creation Experience Challenge

[The Joy of Creating](../../../../plans/active/fjordfall-the-joy-of-creating.md) · Baseline 7ed1f40e75

## 10–11 · Can I find my way back?

| Make 3D | Swim | Place in world after Escape |
| --- | --- | --- |
| ![Trout in Shape](phone320shape.jpg) | ![Swim options scrolled past Back](phone320swim.jpg) | ![Fish above dry ground](phone320place.jpg) |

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

| Depth after reopening Shape | Steering a winged trout |
| --- | --- |
| ![Depth above the longer tool list](depth.jpg) | ![Manual flight on the practice course](climb.jpg) |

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

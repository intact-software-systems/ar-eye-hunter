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

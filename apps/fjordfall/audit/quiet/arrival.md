# 5C · Enjoy the result

[Before on a 320 × 568 phone](before/320-09-saved.jpg), the saved creation had
137 px of unobstructed stage height. Move again competed with Reposition, the
inspector had already opened and its first suggestion was to change the
creation. The message disappeared after nine seconds. The initial
[acceptance check](../../../../tests/playwright/fjordfall/quiet-arrival.spec.ts)
failed because Abilities was already visible.

## Keep the drawing in view

In a solo Build world the saved creation now has a persistent confirmation at
the edge. The stage has 406 px of height at 320 × 568. On a short landscape
screen the controls move to a narrow side column. Keep playing through the
existing Play button or use Draw another. Move again, Undo placement and
Edit tools belong beside the creation's name. Save status determines the
message. Moving, undoing or selecting a different object ends this moment.

| 320 × 568 | 568 × 320 | 1366 × 768 |
| --- | --- | --- |
| [Portrait](arrival/arrival-320.jpg) | [Landscape](arrival/arrival-568.jpg) | [Desktop](arrival/arrival-1366.jpg) |

The trout is deliberately kept in the default land position here. The
[water journey](water.md) exercises a different destination.

## Check the handoff

Opening Edit tools initially lost keyboard focus. The failing focus check
led to reusing the selected object's focus path in Build. Reposition now
receives focus, and cancelling it leaves one creation in the exported world.
Tests that intentionally edit a new object now open Edit tools explicitly.

The isolated production build passed 22 initial desktop and phone checks
covering arrival, direct placement, parking and Draw. Play. Repeat. The
strengthened check also passed on Chromium and WebKit after the placement
and water changes. At 320 × 568, 390 × 780 and 1366 × 768 the canvas occupies
over 70% of the viewport, and over 55% at 568 × 320. All five actions are in
view. Canvas area includes camera controls. Browser emulation does not
establish physical-device comfort or unaided player understanding.

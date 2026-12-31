# 5C · Enjoy the result

[Before on a 320 × 568 phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/before/320-09-saved.jpg), the saved creation had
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

| 320 × 568                                                                                                                                                             | 568 × 320                                                                                                                                                              | 1366 × 768                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Portrait](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/arrival-320.jpg) | [Landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/arrival-568.jpg) | [Desktop](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/arrival-1366.jpg) |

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

## Follow the drawing into Play

The six Archipelago replays exposed a gap after the confirmation.
**Water → Visit Archipelago → Keep here → Play** put the player at the
world start without Actions for Creation 1. The default Fjordfall spot
happened to work. Moving the drawing to X = 7 reproduced the failure there
as well. Both routes now have [browser regressions](../../../../tests/playwright/fjordfall/water-destination.spec.ts).

Simply reusing Visit put the fish in view but beyond the three-metre
interaction range. The saved selection now supplies a nearby entry point
on fresh solo Play. The player faces the drawing and the existing arrival
camera can retreat to fit it. The ordinary spawn resolver still handles
obstacles, so a blocked spot can move the player farther away. Actions
keep their normal visibility and reach rules. Resume play keeps its
previous position. Explicit Visit and adventure entry keep their framing.

A fixed two-metre offset left part of the trout behind the top row on
a landscape phone. At 2.6 m the wide screen frames it head on. At 1.6 m
the portrait camera pulls back with room above the drawing.

| [320 × 568](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/320-10-play.jpg) | [568 × 320](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/568-10-play.jpg) | [Actions at 390 × 780](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/390-11-actions.jpg) |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Portrait](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/320-10-play.jpg)  | [Landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/568-10-play.jpg) | [Actions menu](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/arrival/390-11-actions.jpg)         |

All six touch replays (320, 390, 430, 568, 768 and 1366 px wide) opened
Actions for Creation 1. Fifteen focused browser checks passed across
desktop, touch and phone, including both destinations, returning from
editing and hiding the selection highlight in photo mode.

# Choosing a new island from dry ground

The [original trout](before/README.md) could land on the road after choosing
Water. The first island preview solved that for a stationary drawing but
left two problems. The [browser checks](../../../../tests/playwright/fjordfall/water-destination.spec.ts)
failed on the missing new-world notice and on a trout given Float in
the workshop. Its preview said “Remove Float first to launch as Building.”

Choosing water determines the surface. It does not change movement.
[WaterDestination](../../src/world/placement/water-destination.tsx) offers a
new Archipelago for an eligible solo placement. It names the new world
and explains where the original stays. Back or Escape abandons the
preview. A swimmer, linked group, existing resident, game or shared
room does not take this shortcut.

![A static copy in a new world at 320 × 568](island.png)

The visit button captures the pending object and original world alongside
the [preview](../../src/world/release/launch.ts). Copying uses the ordinary
destination copy path. The spot search respects grid snap and allows
room ahead of a boat. The launch ability picker stays out of this path.
Keep here [checks the source](../../src/world/release-creation.ts) again.
The existing [save path](../../src/world/release/save-release.ts) checks
that the placement is still current while writing the library copy and
switching worlds. A failed write leaves the preview available for retry.

![Library unavailable during a rotated, offline retry at 568 × 320](retry.png)

Both scenarios passed in touch Chromium and WebKit device emulation.

- At 320 × 568 Escape left zero residents and blocked the dry placement.
  After an offline reload, Keep here in the new world saved one copy on a
  water cell. Its drawing matched the original with no new movement.
- At 390 × 780, give the trout Float, turn it once and ask for Water.
  Fail opening the library once offline. Rotate to landscape and retry.
  The resulting export held one resident with Float and one quarter turn.
  An offline reload restored identical objects in both scenarios.

The production build and 74 targeted checks of launch, release, shore
and terrain behaviour passed. The captures are from WebKit. These checks
do not establish physical touch comfort or unaided discovery.

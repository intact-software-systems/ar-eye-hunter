# Nordic places worth exploring · 5C–D

## Follow the stream

Choose **Choose world → Follow the stream** for a new editable
solo world. Walk straight beside the stream, pass the snow hare, then
turn right beneath the stone shelf to look through the waterfall. The
opening on the left stays dry. Reopen the saved world to keep changes.

The first route test had no world to load. It now walks into the cave
and back in solo simulation. The first browser run landed in Draw.
The launcher now uses the home screen’s direct route to Play. After
forced graphics loss and recovery, WebKit walked to the cave on both
Low and High and verified the position on the map. The entrance and
waterline remain visible at both settings.

[Low after recovery](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/stream-Low.png) · [High after recovery](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/stream-High.png)

The shallow channel and falls use existing editable water blocks,
with surface reflections at supported quality levels. The falling
sheet has a fixed shape. Pines of different heights flank the mossy
banks. No new asset download or water simulation is required.

## Lights in the valley

Use **Edit → Build → Landscape** to switch from fixed summer daylight
to Winter and Night. Porch and interior lamps respond to visitors.
Each lamp inside a cabin sits below a skylight so it stays on the floor
under the same placement rules as other drawings.

[Summer daylight, front doors and the editable snow hare](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/summer.png)

[Winter night with warm light on timber and snow on roof edges](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/winter.png)

The first comparison exposed two problems. The automatic lamps kept
a “Lights on” message across the entrance, and snow on top faces alone
was invisible from the ground. Proximity lamps now leave the view clear.
Exposed rock edges above timber also take the winter tint. The exported
terrain edits and drawings stayed identical through the change. The
hare’s black eyes and white paint remain distinct in both captures.

The focused landscape and walk suite passed 86 tests. Three phone WebKit
journeys passed, plus a touch regression for manual vehicle lights.
The screenshots show simulated phone views. Physical phones and
unaided discovery remain untested.

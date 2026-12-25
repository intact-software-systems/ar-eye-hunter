# The Northern Wilderness

From **Choose world → Discovery trails**, try the example or bring a
visible copy of a drawing. Walk through the sled, then follow the tracks
to the traveller. With the shelter, follow the prints first and light the
shelter when you reach it. The traveller lights up and jumps. A bell
accompanies both outcomes.

| Look up                                                                                                                                                                | Change camera                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Frozen waterfall](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/wilderness.png) | [Boot track from behind](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/wilderness-camera.png) |

Twelve split boot soles alternate down the path. They are editable
drawings in the world. They remain when the player's own prints fade.
The first pass placed a track under the sled and the world rejected
the overlap. Spacing now leaves a gap for full-depth drawings. The
first snowy ridge hid the aurora. The revised landscape seed keeps a
lower northern horizon.

Three [simulation tests](../../../../packages/tests/fjordfall/wilderness-trail.test.ts)
cover both encounters, full-width drawings and the example shapes.
Two [WebKit journeys](../../../../tests/playwright/fjordfall/wilderness.spec.ts)
use a 390 × 844 viewport on Low with reduced motion. The pictures show
the route after the terrain tiles have loaded. On the first frame some
tiles can still be missing. No physical phone was used.

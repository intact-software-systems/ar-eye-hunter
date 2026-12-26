# Magic fingers

In Create 3D, open **Shape → Sculpt**. The existing Pull, Push, Puff and Smooth
brushes work on a face. Drag the background to turn. Choose a brush size and
strength before touching the model. A held stroke now shows the nearby patch
away from the contact point. The number counts all target faces including
reflections. The inset shows a nine-cell window around the latest sample on
the starting face, in grid coordinates. The model shows the whole path.

[A held one-cell Pull on a 320 pixel screen](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/sculpt-offset.png)

Focus the canvas and use arrows to aim, Shift and arrows for single pixels,
then Enter for one stroke. The pointer and keyboard both pass through the
existing edit checks and Undo. Rotation cancels a held stroke. Multiple
touches still cancel the brush before moving the camera.

The first two added WebKit tests found no offset preview or keyboard aiming.
A first version used the same mint as the model and confused the screenshot
measurement of the path. The inset now uses gold. The original 25 and 40
cell hover and drag expectations remain. The gesture suites passed 40 tests.

## Tips and poses

Pinch tapers the local brush to a point. The size 5, strength 3 preset
reaches its full height at one block, whereas Puff has a broad crown.
Neither grows a column through a gap in the patch. A regression fixture
also found Smooth could erase both thin skins above an opening. Smooth now
reserves support in each column, including when working from both ends.

Stretch and Bend open the existing reversible Reshape preview directly
from Sculpt. This keeps the same connectivity and protected-detail
checks. Mirror starts off. Its existing plane and reflected patch show
where a second stroke will land. For a single change leave Mirror off.

The new Pinch test and WebKit route failed before the brush and shortcuts
existed. Two additional protection cases failed on thin skins. All 70
focused drawing tests passed after the guards. All 12 WebKit Sculpt and
Reshape tests passed, including cancellation and offline reopen. These
checks use a simulated phone viewport. Physical reach remains unmeasured.

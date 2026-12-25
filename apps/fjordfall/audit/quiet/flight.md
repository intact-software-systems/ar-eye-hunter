# Flight · More room for the creation

On a short phone the preview pushed even the first row of movement
controls below the fold. In the [flight above the fish](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/flight-before.jpg),
the coordinates alone took two lines. The destination was much harder
to pick out than the numbers.

| View      | Before                                                                                                                                                                                | After                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 320 × 568 | [Original portrait preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/before-320.png) | [Portrait with Position closed](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/after-320.png) |
| 568 × 320 | [Movement buttons cut off](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/before-568.png)  | [Movement beside the model](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/after-568.png)     |

The preview uses the available phone screen. Back and Cancel stay at
the top. The name of the world and the surface remain visible.
Position reveals the coordinates and angle. On short landscape screens
the arrows sit beside the model. The decision to keep and play or
place the copy for editing stays at the bottom.

At first the controls fitted but the sentence explaining where the
original stays was still cut off. The [flight check](../../../../tests/playwright/fjordfall/keep-launch.spec.ts)
now covers that sentence, the destination and turning on compact
portrait and landscape screens. The [three creations](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts)
exercise a fractional position above a moving fish. The readout can
show up to two decimal places. The saved world retains its precision.

## The same choice for swimming

The swimming preview also displayed coordinates and degrees by default.
Spot number and water conditions are enough to compare suggested spots.
Use Position for the exact readout or Choose spot to move on the map.
Both flight and swimming use the same control. In the pictures the
maker has turned the fish through 90°, so it is seen edge-on.

| View      | Before                                                                                                                                                                                      | After                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 320 × 568 | [Original swim preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/swim-before-320.png)      | [Swimming with Position closed](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/swim-after-320.png) |
| 568 × 320 | [Original landscape preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/swim-before-568.png) | [Water beside the controls](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/swim-after-568.png)     |

In a [custom lake at 320 px](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/journey/lake-position-320.png), Choose
area also needs room. The first attempt squeezed the location onto
several lines. It now fits on two. The replay covered 36 touch cases
and seven follow-up checks for custom areas, maps, turns and releases.

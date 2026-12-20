# Flight · More room for the creation

On a short phone the preview pushed even the first row of movement
controls below the fold. In the [flight above the fish](journey/flight-before.jpg),
the coordinates alone took two lines. The destination was much harder
to pick out than the numbers.

| View | Before | After |
| --- | --- | --- |
| 320 × 568 | ![Original portrait preview](journey/before-320.png) | ![Portrait with Position closed](journey/after-320.png) |
| 568 × 320 | ![Movement buttons cut off](journey/before-568.png) | ![Movement beside the model](journey/after-568.png) |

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

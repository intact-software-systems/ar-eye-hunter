# Keeping a home in Play

In an editable solo world take control of a fish, flying drawing or driver.
The home controls use the steered body's simulated pose. Keep here updates
one resident. Return home restarts Play at the saved home, so transient
changes to the simulation also reset. Keep playing leaves the home intact.
Unload cargo first. A group turns around the chosen member using the same
placement transform as Build. If another member cannot fit at that height,
the player must choose another spot.

Older worlds without a heading offset use the existing quarter turns.
Fish without a home depth keep their previous starting depth. Older readers
may reject the new optional fields. A swimmer can resume its usual movement
after arrival. Its home is the position at the beginning of play.

The initial simulation tests had no action for the current pose. All four
[tests](../../../../packages/tests/fjordfall/play/keep-here.test.ts) now pass,
including a swimmer's exact direction and depth, flight, road travel and
a group rotated thirty degrees about a non-anchor driver.

The [browser tests](../../../../tests/playwright/fjordfall/keep-home.spec.ts)
exercise changes of depth and direction. The home indication uses a stable
pose reader so HUD updates cannot continually reset its timer. A turn alone
can also count as moving away. An initial flight script pressed ascend before
the controls were ready. It failed to get away from home in either browser.
Waiting for the visible Ascend control and checking the indicator while
climbing fixed that test. On WebKit and touch Chromium the second flight
home was higher than the first. Undo and Redo restored those heights with
one unchanged identifier. Both also kept a turned swimmer and recovered it
offline. Group rotation is covered in simulation. There was no physical
device or independent player trial.

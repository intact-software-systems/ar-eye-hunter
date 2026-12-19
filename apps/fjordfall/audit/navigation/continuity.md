# Home keeps an adventure in progress

[The navigation audit](README.md) showed a fresh clock, lost pickups and a released parcel after Continue. All three failures reproduced in the first WebKit run of [the adventure return tests](../../../../tests/playwright/fjordfall/adventure-return.spec.ts).

| Home during a stationary run | Rescue after Continue | Lighthouse after Continue |
| --- | --- | --- |
| ![Continue names the mission and stage](resume-clock.png) | ![Rescue still at stage two](resumed-car.png) | ![Lighthouse still carrying the Sunstone](resumed-boat.png) |

[ReturnToPlay](../../src/controls/return-to-play.ts) keeps one live solo adventure in this tab. The same unmodified project can reclaim it once. The renderer stops while Home is open. Continue creates fresh input bindings and a new frame clock, then uses the same simulation without boarding the vehicle again. The project file and room protocol stay unchanged.

The clock pauses on Home. Continue returns to normal playback speed. Reset starts over. Changing projects or reloading drops the in-memory run. Continue in a draft, a private trial and a shared room keep their existing navigation rules. A recoverable save across devices or after closing the tab is outside this change.

The 480 × 320 touch WebKit pass covered both pickups and explicit Reset, two Home visits with a gripped parcel, a 2.5-second stay on Home with the W key held, and switching to a new project before reopening the plane. All five checks passed. The switch test first assumed reopening a recent project went straight to Play. The actual route opens Build, then Play.

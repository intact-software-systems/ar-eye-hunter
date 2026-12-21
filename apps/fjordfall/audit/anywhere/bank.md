# Anything, Anywhere · Finding the bank

[Previous round](repeat.md) · [Trial method](README.md) · [Challenge rules](../../../../plans/active/fjordfall-anything-anywhere.md#the-anything-anywhere-challenge)

## First diagnostic on 6d491028bd

Fresh agents saw the game and one task sentence. These are browser trials. The first four starts used the production build in Archipelago, with the split stone and gold shell in view. Before scoring, we set the home area to water within 10 metres of the stone centre at (−2.5, 17.5). Steering and one saved home after an offline restart were required. Every end state matched its offline readback. Two missed the target.

| Goal | Layout | Result | First input | First s | Inputs | Wait s | Total s | Observation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Desktop | [Pass](chance/c1d-19.jpg) | 123 32 | 6.9 | 37 | 0 | 194 | Draw first. Four clicks to swim, six map actions including Cabin by mistake. Stalled 6 m away. Kept home at (−4, 23.4). |
| 1 | Phone | [Partial](chance/c1p-17.jpg) | 125 31 | 6.8 | 38 | 1.6 | 209 | Draw first. Four taps to swim. Wrong turn, Cabin first. Keep here covered guidance. Saved 10.7 m away at (−3, 28.2). |
| 1 | Landscape | [Partial](chance/c1w-24.jpg) | 123 30 | 6.4 | 37 | 0 | 222 | Draw first. Eight through Guide me. Tried three landmarks before the rock. Stalled 21 m away. Still at launch (22.5, 28.5) offline. |
| 1 | Tablet | [Pass](chance/c1t-21.jpg) | 125 32 | 6.9 | 35 | 0 | 200 | Draw first. Four taps to swim, six map inputs, one save. Spawn first. Overshot and turned back. Saved (−5.5, 23.3). |

All four players went through Bring to life and Swim now. The phones produced larger fish. At the surface the two bodies still needed a third layer of water. A search using their captured bodies at 0.05 m intervals found no full-size home inside the target. The landscape player also stalled far from shore. The portrait player could barely see the directions behind Keep here.

Keep the original art, clearance rules and explicit home decision. Test three things independently. Directions should stay visible, a player should be able to travel to safe water by their chosen landmark, and a large drawing should have an understandable way to swim in shallower water.

## Map and steering

Directions overlapped Keep here on portrait and Clear waypoint hit Follow fish after rotation to 712 × 350. Tests caught both before the spacing changes. The fixed map run passed 44 cases with four desktop touch skips, including both handed layouts on touch.

Guide me still supports steering. Swim nearby offers direct travel while controlling a swimmer. It uses safe water around the chosen pin or landmark, checks the live swimming space and faces the destination. The first implementation left the rock on the right. A browser test failed until the rock was ahead. Keep here remains a separate save. The simulation test verifies that a restricted swimmer stays in range and travel alone leaves home unchanged.

## Water depth

The large boot test demonstrated that an existing 75% open-water offer still needed deep water. For a fresh, unsized terrain swimmer, offer the largest standard size that fits two water layers at the surface when possible. Show the size and shallow-water purpose before accepting through Wake up or Bring to life. Preserve the source and manual placement.

Independent simulation replay with the four captured drawings reached 6.5 m for both phone fish at 75% and 6 m for the desktop and tablet at full size. Each world validated after keeping and reopening. That shows feasibility. Only fresh attempts count toward discovery.

WebKit gesture replays of the original [phone](chance/c1p-fit.jpg) and [landscape](chance/c1w-fit.jpg) drawings also exported one home 6.53 m from the rock.

## Second diagnostic

Twelve fresh starts on one production build with the map and shallow sizing integrated, before splitting the proposal into its own module. All twelve matched offline. These attempts are diagnostic only and carry no points into the next full run. For the house we specified the grass between pine and shore by the cabin because the old path was under the building.

| Goal | Layout | Result | First input | First s | Inputs | Wait s | Total s | Observation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Desktop | [Pass](round/j1d-14.jpg) | 125 31 | 7.5 | 26 | 0 | 141 | Draw first. Seven to Swim nearby. Turned at 7 m and kept home. Confirmed Swim on return. |
| 1 | Phone | [Pass](round/j1p-17.jpg) | 124 29 | 6.5 | 24 | 1.25 | 156 | Draw first. Four to Swim now plus Keep here. Overshot with keyboard, corrected and saved facing shell. |
| 1 | Landscape | [Pass](round/j1w-15.jpg) | 125 29 | 6.7 | 31 | 0 | 147 | Draw first. Seven to placement. Landmark list unresponsive, picked stone on map. Swam nearby, steered, kept home. Continue opened Build. |
| 1 | Tablet | [Pass](round/j1t-22.jpg) | 124 29 | 6.7 | 42 | 0 | 183 | Draw first. Seven direct choices. Lost sight of rock, went back through map options, swam nearby and saved at 6 m. |
| 2 | Desktop | [Partial](round/j2d-10.jpg) | 126 25 | 6.9 | 21 | 0 | 83 | Draw first. Four. Treetop tap corrected intersecting preview. Resumed exploring, flew camera away from stationary bird. |
| 2 | Phone | [Partial](round/j2p-10.jpg) | 125 29 | 6 | 16 | 0 | 75 | Draw first. Four including Make 3D. Placed on pine, resumed exploring. Flew the camera away and left the bird behind. |
| 2 | Landscape | [Pass](round/j2w-21.jpg) | 124 29 | 6.4 | 50 | 0 | 197 | Draw first. Seven. Position rejected spot, map lacked detail. Flew to canopy, kept, returned and flew away again. |
| 2 | Tablet | [Partial](round/j2t-10.jpg) | 126 30 | 6.7 | 28 | 0 | 80 | Draw first. Five navigation taps. Tree targeted on entry. Saved, resumed exploring, flew camera to 31 m leaving bird behind. |
| 3 | Desktop | [Pass](round/j3d-19.jpg) | 125 30 | 6.8 | 52 | 0 | 135 | Draw first. Four. Scroll limit, accidental drag and lost preview with Angle. Confirmed move to grass. |
| 3 | Phone | [Pass](round/j3p-13.jpg) | 125 31 | 9.1 | 39 | 0 | 88 | Draw first. Six with confirmations. Moved hillside house to grass after backing out of excessive zoom. |
| 3 | Landscape | [Pass](round/j3w-13.jpg) | 125 31 | 7.7 | 38 | 0 | 94 | Draw first. Four. Focus too close, zoomed back, adjusted between pine and shore. Confirmed move. |
| 3 | Tablet | [Pass](round/j3t-12.jpg) | 126 30 | 7.3 | 46 | 0 | 97 | Draw first. Six. Moved clipped preview before saving on hill. Moved again to grass, checked zoomed out. |

The landscape bird was saved at (4.87, 5.77) with Fly on the canopy. The other three players used Free flight after saving. All three correctly reported that the bird stayed behind. The prompt can be read as asking the explorer to fly alone. Keep the original scoring rule and the original prompt. Show what Free flight moves, keep the current power visible and give an example of how it can change.

## Flight cues

The first browser checks failed on missing cues. Keep Stay visible for a stationary drawing and show Fly as an example in the existing Powers button. Free flight now identifies the camera. A first caption shifted the controls by 8 px. Thirty arrival and camera checks passed after restoring alignment. Review also caught that showing only available powers could imply they were already active. Nine final checks included 320 px and verified the exact Fly state after Apply, then control of that same creation.

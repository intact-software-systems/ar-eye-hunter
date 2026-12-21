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

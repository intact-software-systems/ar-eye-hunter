# Discovery trails, 5A–D

Open **Home → Choose world → Discovery trails** in solo play. Pick a destination,
a drawing from a saved world or the supplied example, and an approach.
Explore makes an editable world with the visible painted shape. Hidden parts,
controls and rules from the source stay behind. Each experiment starts fresh.

[Four phone views each of the mill, forest, reef and sky garden](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/trails.jpg)

Read each row from left to right. Chromium at 390 × 844, Low, reduced motion,
with forward keyboard input and the visible Interact control. Stills show framing.
The tests check game state independently.

| Trail                 | What to try                                                                                | What changed after playing it                                                                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Mountain Workshop | Walk through the bucket and take water to the wheel, or start the motor.                   | A large motor hid the wheel. Its right edge now sits just left of the path, with a smaller wheel over the stream. A 48-block motor remained reachable on approach. Both routes ring the bell and run the paddles.                                                                              |
| The Enchanted Forest  | Carry a lantern under the roots or follow the little traveller.                            | The carried lantern originally blocked the opening. The small first-person hand view leaves the path visible. A fern moved clear of full-width art. Walking in and back out works in daylight.                                                                                                 |
| The Coral Kingdom     | Interact with the swimmer or carry a shelter to the shoal.                                 | Dark coral silhouettes and identical fish made the guide hard to distinguish. Warm branches and an orange guide now frame three blue fish. The leader lights near the route. A shallow channel with pale bands leaves both banks accessible. Both approaches trigger the three crossing clips. |
| The Cloud Islands     | Fly up first, then forward, or walk into the lift. Interact with the upper twin to return. | A spring trial landed beneath the island. Paired teleport pads reach the garden. Returning directly to the first lift made the second trip unreliable. Separate landing spots let the player pause and walk in again. Up arrows remain legible when motion is reduced.                         |

## Dive with the shoal

The two surface paths left no way to follow a fish below the ripples. Choose the
reef’s third approach, tap **Become fish**, then hold **Dive**. Three lantern fish
swim looping routes beside your drawing. **Rise** brings the fish toward the
surface. **Return to shore** switches back to the player on the bank.

[Low graphics on a phone-sized screen, steering the orange swimmer, diving and returning to the bank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/dive.jpg)

The first dive test found no controllable swimmer. The new route uses the existing
swimming controls and a deeper channel with submerged rock and plants. A full-size
64 × 64 × 16 drawing has room to turn at the start. With a small painted swimmer,
the simulation verifies that holding Dive for 3.5 seconds takes the camera below
the waterline and that leaving the fish restores the original shore view.

## Checks and limits

- Fourteen Vitest checks in [the mill and forest](../../../../packages/tests/fjordfall/discovery-trails.test.ts),
  [the reef](../../../../packages/tests/fjordfall/reef-trail.test.ts) and
  [the garden](../../../../packages/tests/fjordfall/garden-trail.test.ts) cover
  world validation, approach outcomes, full-width forest and reef shapes, flight
  and lift return. Initial full-width tests reproduced overlap errors on both routes.
- [Five browser journeys](../../../../tests/playwright/fjordfall/discovery-trails.spec.ts)
  on Chromium and WebKit cover leaving the picker, starting the motor, opening
  the forest, signalling the swimmer, reaching the return lift and diving on Low.
- The surface swimmer and traveller lead with authored motion clips. They do
  not steer independently. The lift is an instant trip.
  Long-term progress, physical phone performance and unaided discovery were
  outside these checks.

# Dropworks drawing workshop

Draw anywhere with a mouse, finger, or pen. Release the shapes together and watch how their weight, balance, and contacts affect the board. In solo play, switching challenges saves each drawing until the page reloads. **Edit & retry** restores the original strokes.

| Challenge            | Objective                                                                 |
| -------------------- | ------------------------------------------------------------------------- |
| Raise the Drawbridge | Lift the drawbridge so the tug reaches the buoy.                          |
| Night Train          | Keep the suitcase on the luggage rack through sudden braking.             |
| Breakfast Shift      | Crack the egg and settle its yolk in the pan.                             |
| Pottery Shop         | Close the top-hinged shutter while keeping the vase upright on the shelf. |

Paint, Pencil, and Chalk can coexist in one drawing. Each player can choose Painted wood, Blueprint, or Newsprint scenery. Rounded wire segments preserve holes and open hooks. Longer strokes carry more mass.

Choose **Full screen** on the board to use the largest 16:9 drawing area that fits your display. On a portrait phone the expanded board turns sideways. Rotating the phone keeps the board expanded, even if the browser brings its address bar back. **Tools** opens the brushes and scenery. Undo and Drop stay visible. **Exit full screen** or Escape returns to the workshop with your drawing intact. Each device controls its own view.

## Surprise me

Choose **Surprise me** beside the challenge picker for a fresh drawing surface. In a shared workshop the host chooses for everyone. A reroll clears the previous round’s ink and ready votes. **Edit & retry** keeps the same arrangement and drawings.

The browser director builds 36 arrangements from three physics scenes. Windfall Orchard asks you to guide an apple into a basket. The Sleepy Belfry rings when its swinging bell touches the red striker. Lantern Watch needs a counterweight to hold the lantern above its height marker. The rules vary the direction, placement and elevation, and change the catch position, striker clearance or target height. Consecutive surprises have different objectives. Reroll a finished postcard after a win to get a more demanding target, or after a miss to get a gentler one. A reroll before the drop can draw from either group.

The director runs locally with zero model downloads or generation API calls. Rallar carries a compact versioned board key in the room's checkpoint. That key rebuilds the scene, objective and collision geometry on join, retry and reconnect. The host continues to simulate the drop.

## Share a workshop

Choose **Start shared workshop** and send **Copy link** to up to three other players. Each opens the link and chooses **Join shared workshop**. Players can draw anywhere and undo their own last stroke. The host reserves a slot when a player starts drawing. Finished shapes and reservations share a limit of 16. Canceling a stroke or losing the connection frees the reservation.

You can start your next stroke while the room confirms a previous stroke or Undo. Pending ink stays visible until the room has saved it; while the host is away it is hidden, and it shows again when the host returns or after a reload. Choose **Ready to drop** once your ink is confirmed. **Keep drawing** retracts your vote until the host accepts the final vote. The last ready player triggers one drop of the frozen drawing. A departing guest’s finished shapes stay on the board and the connected players can finish the attempt. The host can choose **Edit & retry** to keep the ink, or choose another challenge to start empty.

### How the devices agree

Each browser joins a temporary Rallar room with its own guest seat. A phone displays its ink immediately. From the moment its player lifts the pen it keeps the shape, and every Undo, in a Rallar Data store on that device, keyed to its seat, until the host saves or refuses it: up to 16 shapes, in the order they were drawn. A reload, a lost connection or a new host resends them. Nothing the same player does later overtakes a waiting shape, and their Ready waits for it. It sends each edit to the host over the room channel. The host resolves the author from the sending session, applies the drawing rules and saves the board through `rallar.rooms.saveCheckpoint`. An edit becomes confirmed when Rallar acknowledges that save. While a save runs, the host still answers the other players, but only with the round it last published, so nobody sees an edit that is not saved. A save the server has not answered after 15 seconds counts as failed. The host then reads the board back, for at most another 15 seconds; if the save is not there, the waiting shapes stay on their artists’ screens and are sent again. If the server commits it later still, the host takes over that board or drop when a player next draws or joins.

Control messages ask for no delivery receipt. A guest’s heartbeat, every 1.5 seconds, asks the host for the round it missed and resends its oldest unconfirmed command, so a lost message costs about that long.

Each room holds one checkpoint with a revision. Rallar checks the appointed director and the previous revision in its existing room transaction. The checkpoint contains the challenge, ink, frozen drawing and any finished result. It excludes ready votes. Rallar keeps the checkpoint beside the room, not in the room snapshot, so on reconnect a phone reads it with `rallar.rooms.readCheckpoint`. A connected artist resends its waiting shapes to the new host. A shape is lost only when its artist leaves for good before it was saved, or when the round moves on to its drop or another challenge first.

Brush previews and motion use RTC with WebSocket fallback. The host runs the physics simulation and publishes the poses to the other browsers. After host loss, Rallar's director succession selects one replacement. That browser resumes drawing, reruns a frozen drop, or shows the saved final poses, according to the checkpoint.

### Where to change a rule

| If you want to change                                 | Start here                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Brushes, shape capacity, stroke ownership or undo     | [Drawing rules](../../apps/dropworks/src/drawing/)                                                                                                           |
| How a player’s edit becomes visible to the room       | [Host-confirmed drawing](../../apps/dropworks/src/multiplayer/workshop-drawing.ts)                                                                           |
| Which connected player hosts after a disconnect       | [Director succession](../../packages/shared-web/game/director/room-director-succession-runtime.ts)                                                           |
| How a fresh attempt recovers its drawing              | [Stroke encoding](../../apps/dropworks/src/drawing/drawing-checkpoint.ts)                                                                                    |
| Ready votes, freeze or retry                          | [Round rules](../../apps/dropworks/src/multiplayer/workshop-round.ts)                                                                                        |
| A generated objective or its scene                    | [Postcard layouts](../../apps/dropworks/src/challenges/postcard-layout.ts) and [challenge catalog](../../apps/dropworks/src/challenges/challenge-catalog.ts) |
| Phone input, fullscreen layout or simulation stepping | [Board interaction](../../apps/dropworks/src/board/)                                                                                                         |
| RTC and WebSocket routing for game messages           | [Workshop transport](../../apps/dropworks/src/multiplayer/workshop-transport.ts)                                                                             |
| Which applications can offer temporary rooms          | [Operator registration](../../apps/dropworks/config/rallar.json)                                                                                             |

## Run locally

From the repository root, install dependencies with `npm ci`. Bun runs the in-memory Rallar API. Start these in separate terminals.

```sh
npm run start:rallar -w dropworks
npm run dev -w dropworks -- --host 127.0.0.1 --port 4176 --strictPort
```

Open http://127.0.0.1:4176 on the same computer. Solo play works with just the frontend. Separate browser profiles can claim independent guest seats.

## Deploy to an existing Rallar installation

Run `npm run build -w dropworks` and publish the contents of `apps/dropworks/dist/` to a static HTTPS origin. Route that origin’s `/api` requests, including WebSocket upgrades, to your shared Rallar API. The Vite development and preview servers already provide this proxy locally.

The shared API must support director checkpoints, including the checkpoint read route `GET …/groups/{groupId}/checkpoint`. Include the `dropworks` entry from the [application registration](../../apps/dropworks/config/rallar.json) in the deployment's complete `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON` table. Allow the frontend origin in the API configuration. The local `start:rallar` helper runs the stock API with an in-memory database for development.

Challenges, brushes, physics and drawing limits ship in the static bundle.

## Play on Wi-Fi

Use one HTTPS address that all devices can reach and a TLS certificate they trust. The certificate must cover the hostname or IP in that address. Here is an example for a host at 192.168.1.20. In one terminal, start the API with the publicly reachable frontend origin.

```sh
DROPWORKS_PUBLIC_ORIGIN=https://192.168.1.20:4177 npm run start:rallar -w dropworks
```

In another terminal, serve the frontend and the same-origin API and WebSocket proxy.

```sh
DROPWORKS_TLS_CERT=/path/to/certificate.pem DROPWORKS_TLS_KEY=/path/to/private-key.pem \
  npm run dev -w dropworks -- --host 192.168.1.20 --port 4177 --strictPort
```

The host opens the HTTPS address before creating the room so the invitation uses that address. Temporary rooms belong to the running API instance. Restarting the in-memory API ends those rooms.

## Verification

Run `npm test -w dropworks` for physics and round rules, `npm run build -w dropworks` for the production bundle, and `npm run test:browser -w dropworks` for browser checks. The browser suite starts its own local API and frontend. Set `DROPWORKS_TEST_ORIGIN` to exercise an existing installation.

When running multiple test suites locally, set `DROPWORKS_TEST_API_PORT` and `DROPWORKS_TEST_PORT` to unused API and frontend ports.

# Dropworks drawing workshop

Draw anywhere with a mouse, finger, or pen. Release the shapes together and watch how their weight, balance, and contacts affect the board. In solo play, switching challenges saves each drawing until the page reloads. **Edit & retry** restores the original strokes.

| Challenge | Objective |
|---|---|
| Harbor Master | Lift the drawbridge so the tug reaches the buoy. |
| Night Train | Keep the suitcase on the luggage rack through sudden braking. |
| Breakfast Shift | Crack the egg and settle its yolk in the pan. |
| Pottery Shop | Close the top-hinged shutter while keeping the vase upright on the shelf. |

Paint, Pencil, and Chalk can coexist in one drawing. Each player can choose Painted wood, Blueprint, or Newsprint scenery. Rounded wire segments preserve holes and open hooks. Longer strokes carry more mass.

Choose **Full screen** on the board to use the largest 16:9 drawing area that fits your display. On a portrait phone the expanded board turns sideways. Rotating the phone keeps the board expanded, even if the browser brings its address bar back. **Tools** opens the brushes and scenery. Undo and Drop stay visible. **Exit full screen** or Escape returns to the workshop with your drawing intact. Each device controls its own view.

## Surprise me

Choose **Surprise me** beside the challenge picker for a fresh drawing surface. In a shared workshop the host chooses for everyone. A reroll clears the previous round’s ink and ready votes. **Edit & retry** keeps the same arrangement and drawings.

The browser director builds 36 arrangements from three physics scenes. Windfall Orchard asks you to guide an apple into a basket. The Sleepy Belfry rings when its swinging bell touches the red striker. Lantern Watch needs a counterweight to hold the lantern above its height marker. The rules vary the direction, placement and elevation, and change the catch position, striker clearance or target height. Consecutive surprises have different objectives. Reroll a finished postcard after a win to get a more demanding target, or after a miss to get a gentler one. A reroll before the drop can draw from either group.

The director runs locally with zero model downloads or generation API calls. Rallar carries a compact versioned board key in the existing room snapshot. That key rebuilds the scene, objective and collision geometry on join, retry and reconnect. The host continues to simulate the drop.

## Share a workshop

Choose **Start shared workshop** and send **Copy link** to up to three other players. Each opens the link and chooses **Join shared workshop**. Players can draw anywhere and undo their own last stroke. The host reserves a slot when a player starts drawing. Finished shapes and reservations share a limit of 16. Canceling a stroke or losing the connection frees the reservation.

You can start your next stroke while the room confirms a previous stroke or Undo. Pending ink stays visible. Choose **Ready to drop** once your ink is confirmed. **Keep drawing** retracts your vote until the host accepts the final vote. The last ready player triggers one drop of the frozen drawing. A departing guest’s finished shapes stay on the board and the connected players can finish the attempt. The host can choose **Edit & retry** to keep the ink, or choose another challenge to start empty.

### How the devices agree

Rallar admits each device to a temporary room. Each attempt has a room-scoped `dropworks-drawing-v1` CRDT document. The host binds the attempt to the room. Rallar checks the guest’s live seat, document, reservation and stroke ownership on the server. Edits and commit notifications travel over WebSocket. Guest devices catch up through the authenticated HTTP endpoint and read accepted edits in server append order. This also restores the drawing when a phone rejoins.

Readiness, board changes and the final result use the room WebSocket channel. Brush previews and physics poses use the realtime RTC lane, with WebSocket fallback for each peer. The host runs one fixed-step Planck simulation from the frozen strokes. The other devices render those poses in Three.js.

The app uses application ID `dropworks` and workspace `default`. The document ID combines the room ID and attempt number. The server admits up to 2,048 updates per attempt and reserves the last one for closing it. The 64 KiB update limit accommodates a complete 16-stroke retry. The scoped document quota and temporary-room settings live in the [API configuration](../../apps/api-v1/resources/configuration/defaults-config.json).

Before a drop, losing the host pauses the workshop. During a drop, a host tab that stays open can finish the simulation offline and publish the final positions and result on reconnect. Reloading that tab during the simulation reopens the frozen drawing for another attempt. A version mismatch prompts the player to reload. The host also sees a reload notice, including for a tab still running the original unversioned prototype. Only players on the same protocol join the ready vote.

## Run locally

From the repository root, install dependencies with `npm ci`. Bun runs the in-memory Rallar API. Start these in separate terminals.

```sh
npm run start:rallar -w harbor-master
npm run dev -w harbor-master -- --host 127.0.0.1 --port 4176 --strictPort
```

Open http://127.0.0.1:4176 on the same computer. Solo play works with just the frontend. Separate browser profiles can claim independent guest seats.

## Play on Wi-Fi

Use one HTTPS address that all devices can reach and a TLS certificate they trust. The certificate must cover the hostname or IP in that address. Here is an example for a host at 192.168.1.20. In one terminal, start the API with the publicly reachable frontend origin.

```sh
DROPWORKS_PUBLIC_ORIGIN=https://192.168.1.20:4177 npm run start:rallar -w harbor-master
```

In another terminal, serve the frontend and the same-origin API and WebSocket proxy.

```sh
DROPWORKS_TLS_CERT=/path/to/certificate.pem DROPWORKS_TLS_KEY=/path/to/private-key.pem \
  npm run dev -w harbor-master -- --host 192.168.1.20 --port 4177 --strictPort
```

The host opens the HTTPS address before creating the room so the invitation uses that address. Temporary rooms belong to the running API instance. Restarting the in-memory API ends those rooms.

## Verification

Run `npm test -w harbor-master` for physics and round rules, `npm run build -w harbor-master` for the production bundle, and `npm run test:browser -w harbor-master` for browser checks. The browser suite starts its own local API and frontend. Set `DROPWORKS_TEST_ORIGIN` to exercise an existing installation.

When running multiple test suites locally, set `DROPWORKS_TEST_API_PORT` and `DROPWORKS_TEST_PORT` to unused API and frontend ports.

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

Choose **Start shared workshop** and send **Copy link** to up to three other players. Each opens the link and chooses **Join shared workshop**. Everyone can draw across the entire board and undo their own last stroke. The board holds 16 shapes in total. Choose **Ready to drop** when finished. The last ready player triggers the shared drop. The host can reopen the drawing for another attempt or choose another challenge.

Rallar admits guests into a temporary four-seat room. Brush previews and physics poses use Rallar’s room-scoped realtime RTC lane. Each update goes over WebSocket to peers whose RTC lane has not accepted it, including players still connecting or using an older WebSocket-only tab. Peers use sequence numbers to discard stale motion and brush previews. Finished strokes, readiness, board changes and the final pose and result travel on the room WebSocket channel. The host checks the sender against the roster, accepts each command once, and runs one fixed-step Planck simulation. Guests render its poses in Three.js. Joining during a drop or rejoining after a reload brings back the current board and result. Keep the host tab active during the drop. If that tab reloads mid-drop, rejoining it restores the drawing for another attempt.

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

Run `npm test -w harbor-master` for physics and round rules, `npm run build -w harbor-master` for the production bundle, and `npm run test:browser -w harbor-master` for browser checks. The browser suite starts the local API and frontend or reuses them when already running.

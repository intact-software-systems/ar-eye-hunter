# Dropworks drawing workshop

Draw anywhere with a mouse, finger, or pen. Release the shapes together and watch how their weight, balance, and contacts affect the board. In solo play, switching challenges saves each drawing until the page reloads. **Edit & retry** restores the original strokes.

| Challenge | Objective |
|---|---|
| Raise the Drawbridge | Lift the drawbridge so the tug reaches the buoy. |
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

Each browser joins a temporary Rallar room with its own guest seat. Each player writes to a contribution document for their seat. The host reads the authenticated author, checks the stroke or undo against the drawing rules, and adds accepted edits to a board document that only the currently appointed player session can write. All devices reconstruct the same board from that history. A disconnected phone catches up over authenticated HTTP. The host freezes one revision when the players are ready.

Rallar enforces room membership, document write policies, the current director epoch and document generation, and storage quotas. Dropworks enforces the 16-shape limit, reservations, undo and readiness in the browser. Each attempt gets a new document generation. The game registers two document types, `dropworks-board-v1` and `dropworks-contribution-v1`, in its [Rallar registration](../../apps/dropworks/config/rallar.json). Each document allows 2,048 updates of up to 64 KiB each.

Durable edits use WebSocket. The room channel carries readiness and board changes. Brush previews and physics poses use RTC when available, with WebSocket fallback per peer. The host runs a fixed-step Planck simulation and publishes the final poses and result. Other browsers render those poses in Three.js.

The room creator hosts first. When that session disappears, the other players wait for Rallar’s reconnect window (five seconds after the recorded loss or lease expiry). Eligible players can then claim the appointment. Rallar accepts one claim for the observed epoch. The winner hosts the game while the original creator retains room ownership. During drawing, confirmed ink survives and players vote ready again. During a drop, the successor starts the simulation from the frozen drawing. Once the result is recorded, every browser can recover the final poses directly. The returning former host follows the current appointment. A version mismatch prompts the player to reload. The host also sees a reload notice, including for a tab still running the original unversioned prototype. Only players on the same protocol join the ready vote. Rooms created by the earlier owner-only prototype predate shared checkpoints. Open a fresh workshop to use director handoff.

### Where to change a rule

| If you want to change | Start here |
|---|---|
| Brushes, shape capacity, stroke ownership or undo | [Drawing rules](../../apps/dropworks/src/drawing/) |
| How a player’s edit becomes visible to the room | [Contribution acceptance](../../apps/dropworks/src/multiplayer/workshop-contributions.js) and [board history](../../apps/dropworks/src/multiplayer/workshop-drawing.js) |
| Which connected player hosts after a disconnect | [Director succession](../../apps/dropworks/src/multiplayer/workshop-succession.js) |
| How a fresh attempt recovers its drawing | [Generation checkpoint](../../apps/dropworks/src/multiplayer/workshop-checkpoint.js) |
| Ready votes, freeze or retry | [Round rules](../../apps/dropworks/src/multiplayer/workshop-round.js) |
| A generated objective or its scene | [Browser director](../../apps/dropworks/src/game-director.js) and [challenge catalog](../../apps/dropworks/src/challenges.js) |
| Phone input, fullscreen layout or simulation stepping | [Board interaction](../../apps/dropworks/src/board/) |
| RTC and WebSocket routing for game messages | [Workshop transport](../../apps/dropworks/src/multiplayer/workshop-transport.js) |
| Which room documents the deployment allows | [Operator registration](../../apps/dropworks/config/rallar.json) |

## Run locally

From the repository root, install dependencies with `npm ci`. Bun runs the in-memory Rallar API. Start these in separate terminals.

```sh
npm run start:rallar -w dropworks
npm run dev -w dropworks -- --host 127.0.0.1 --port 4176 --strictPort
```

Open http://127.0.0.1:4176 on the same computer. Solo play works with just the frontend. Separate browser profiles can claim independent guest seats.

## Deploy to an existing Rallar installation

Run `npm run build -w dropworks` and publish the contents of `apps/dropworks/dist/` to a static HTTPS origin. Route that origin’s `/api` requests, including WebSocket upgrades, to your shared Rallar API. The Vite development and preview servers already provide this proxy locally.

The API must support temporary-room guest documents. Provision the `dropworks` application in workspace `default` with the [application registration](../../apps/dropworks/config/rallar.json). Merge its temporary-room entry into the deployment’s `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON` and its two exact document policies into `RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON`. Preserve other applications’ entries and the deployment’s wildcard fallback. Allow the public frontend origin through the API’s origin configuration. The local `start:rallar` helper starts the stock API with an isolated in-memory configuration for development.

Challenges, brushes, physics and drawing limits ship in the static bundle. To change those rules, rebuild and redeploy the SPA. Changing the registered document types or storage limits also requires updating the shared service configuration. Start a fresh workshop when upgrading from the earlier drawing protocol.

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

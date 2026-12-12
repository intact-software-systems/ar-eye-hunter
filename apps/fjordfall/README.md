# Fjordfall

Run `npm --workspace fjordfall run dev` from the repository root and open
[the studio](http://localhost:5181). Solo play works without login or an API process.
Worlds are local to the browser profile. Use **Worlds → Export** to take an editable
copy elsewhere. **Import** creates a separate slot. A failed save leaves export available.

## Try the crossing

Draw a shape or choose **Try the trout**, then **Make 3D → Place → Drive → Try Drive → Keep ability**.
Use **Draw** beside the object list for each new shape. Place a solid gate at X 0, Z 4
and a switch at X 0, Z 6. In **Shape → Properties**, turn off **Solid** on the switch. In **Abilities → Advanced rules**, add a rule for **I touch this creation**, choose **Open**, pick the gate from the map or list, then confirm and save.
**Enter world**, press E and drive forward. H honks and F lights up. Use WASD and
drag to look, or use the stick and pedals on touchscreens. **Edit world** restores
the original scene. A new rule can address any creation.

## Play together

1. In two terminals at the repo root, run `npm --workspace fjordfall run start:rallar`
   with Bun installed and `npm --workspace fjordfall run dev -- --host 127.0.0.1`.
   Open [Fjordfall](http://127.0.0.1:5181) in separate browser profiles.
   The dev server proxies API and WebSocket requests to the in-memory API on port 18189.
   Use a different temporary account per player. Restarting this API clears rooms and accounts.
2. Select **Worlds → Together**, enter credentials and check **Create account** on first use.
   Leave the code blank and select **Share copy**. Open **Host** to select the room code.
   Up to three friends can enter the code under **Together → Join room**.
3. Draw together. The badge shows the revision. Independent edits merge. A conflicting
   edit rolls back with a notice. **Enter world**, **Reset** and **Edit world** affect
   everyone and belong to the host. One avatar can drive a creation at a time.
   Each avatar entering a touch trigger runs its actions.
4. Keep the host tab active. **Worlds → Export** saves the accepted room copy.
   **Leave room** restores the private studio. Rejoin with the same account and code
   after a disconnect while the original host is present. If the host leaves,
   export the last copy and share it again as a new room.

Use only with trusted collaborators. Rooms are unlisted and open to signed-in players
with the code. The host validates normal edits and runs play. Room members have
document write access. A modified client can bypass the editor. The room transport
accepts a maximum of 12,000 base64url characters per compressed world. Solo file
limits still apply. For a separate deployment, serve the SPA and proxy `/api`
including WebSocket upgrades on the same secure origin. Configure the room-scoped
document policy shown in [the local launcher](start-rallar.ts).

## Edit a creation or landscape

Select **Shape** for physical material, physics, camera placement and autonomous behavior.
**Parts** selects painted columns or individual faces, records clips and sets their pivots.
Use **C** to switch camera, **R** to rise and **Q** to descend in flight.
Deselect the creation and choose **Terrain** to generate a landscape. Pick a spot on the
map, set brush and radius, then **Apply brush**. Each stroke has one undo step.

## Navigation

[Ability editor](src/abilities/ability-editor.tsx) previews an isolated candidate through Studio. [Rule editor](src/rules/rule-editor.tsx) saves explicit drafts. [Rule timeline](src/rules/rule-timeline.ts) schedules delayed actions by simulation tick.

[Parts](src/parts/part-editor.tsx) use stable occupied cells and [clip sampling](src/parts/animation.ts).
[Terrain](src/terrain/voxel-world.ts) owns sparse edits and the support query for [play](src/play/play-space.ts) and [chunk meshes](src/scene/terrain-mesh.ts).

```repository-navigation-v1
{
  "version": 1,
  "entry": { "path": "apps/fjordfall/src/main.tsx", "symbol": "App" },
  "results": [
    { "path": "apps/fjordfall/src/world/studio.ts", "symbol": "Studio" },
    { "path": "apps/fjordfall/src/play/solo-play.ts", "symbol": "SoloPlay" },
    { "path": "apps/fjordfall/src/scene/fjord-scene.ts", "symbol": "FjordScene" }
  ],
  "failures": [
    { "path": "apps/fjordfall/src/world/world-file.ts", "symbol": "inspectWorld" },
    { "path": "apps/fjordfall/src/world/world-library.ts", "symbol": "WorldLibrary" }
  ]
}
```

- [App](src/main.tsx) constructs the studio with [app-scoped Rallar Data](src/world/create-local-library.ts).
  [Studio](src/world/studio.ts) owns modes, undo history, placement and the active document.
  [WorldLibrary](src/world/world-library.ts) serializes writes and reports the latest revision.
- [DrawingBoard](src/drawing/drawing-board.tsx) previews strokes. Release commits once.
  [Extrusion](src/drawing/extrusion.ts) supplies the same occupied bounds to placement,
  [meshing](src/scene/voxel-mesh.ts) and [movement](src/play/play-space.ts).
  [World validation](src/world/world-file.ts) refuses unsafe geometry before preview.
- [Rules](src/rules/object-rule.ts) describe ordered actions. [PlaySession](src/controls/play-session.tsx)
  samples input, advances [SoloPlay](src/play/solo-play.ts) and presents the frame.
  [Stage](src/scene/stage.tsx) owns the canvas and rebuilds from the document after context loss.
  [RoomSession](src/multiplayer/room-session.ts) owns membership and rounds.
  [RoomDocument](src/multiplayer/room-document.ts) serializes proposals and CRDT updates.
  [RoomPlay](src/multiplayer/room-play.ts) feeds player inputs to the same simulation.
  Unmount cancels input and animation, disposes graphics and audio and drains pending saves.

## Verification

Run `npm --workspace fjordfall run test` and `npm --workspace fjordfall run build`.
Install Chromium and WebKit with Playwright and run
`npx playwright test --config apps/fjordfall/playwright.config.ts --workers=1`.
Run `npx playwright test --config apps/fjordfall/multiplayer.config.ts` for the isolated
API and browser journeys on ports 18190 and 4282.
[Unit tests](../../packages/tests/fjordfall) cover document boundaries and deterministic simulation.
[Browser journeys](../../tests/playwright/fjordfall) exercise the built SPA and save screenshots
under `tmp/fjordfall-playwright`. Emulated viewports do not establish hardware performance.

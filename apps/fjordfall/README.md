# Fjordfall

Run `npm --workspace fjordfall run dev` from the repository root and open
[the studio](http://localhost:5181). Solo play works without login or an API process.
Worlds are local to the browser profile. Use **Worlds → Export** to take an editable
copy elsewhere. **Import** creates a separate slot. A failed save leaves export available.

## Try the crossing

Draw a shape or choose **Try the trout**, then **Make 3D → Place → Drive preset**.
Use **Draw** beside the object list for each new shape. Place a solid gate at X 0, Z 4
and a switch at X 0, Z 6. Turn off **Solid** on the switch, add a **Touch begins**
rule, choose the gate from the map or list, confirm and leave **Toggle open** selected.
**Enter world**, press E and drive forward. H honks and F lights up. Use WASD and
drag to look, or use the stick and pedals on touchscreens. **Edit world** restores
the original scene. A new rule can address any creation.

## Navigation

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
  Unmount cancels input and animation, disposes graphics and audio and drains pending saves.

## Verification

Run `npm --workspace fjordfall run test` and `npm --workspace fjordfall run build`.
Install Chromium and WebKit with Playwright and run
`npx playwright test --config apps/fjordfall/playwright.config.ts --workers=1`.
[Unit tests](../../packages/tests/fjordfall) cover document boundaries and deterministic simulation.
[Browser journeys](../../tests/playwright/fjordfall) exercise the built SPA and save screenshots
under `tmp/fjordfall-playwright`. Emulated viewports do not establish hardware performance.

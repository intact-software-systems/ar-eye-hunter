# Fjordfall • draw something, then step inside

## Solo scope

A player draws a fish, gives it thickness, dents the nose by removing a block and
places it by a bridge. They draw a button and a gate. Touching the button opens
the gate. They give the fish a Drive action, climb in and drive through. They
return to the editor, change its colours and take the world to another device.

This is the first playable release. Both slices below are required. A car is a
useful example, never a required template. A player can leave a sculpture inert.
The [eight design decisions](../../docs/decisions/fjordfall.md) cover solo first,
arbitrary shapes, depth, placement, rules, targets, devices and saves. The
TypeScript SPA, Three.js and Rallar are fixed. The remaining implementation
choices and numbers below are proposed starting points to test.

Use the Fjordfall mockups as art direction. Build an original Nordic cove with
stepped rock, pines, water, timber workshop, orange bridge and readable landmarks.
Use restrained charcoal panels, mint selection marks, text alongside icons and
an optional guided first drawing. Players aged eight through adult should be able
to discover the next action without reading a manual. The multiplayer badges in
the concept art belong to a later release.

## Stack and ownership

- Create the private npm workspace `apps/fjordfall` (name `fjordfall`). Use strict
  TypeScript, Vite and React for the toolbox, inspector, rule forms, save state and
  accessible HUD. Use ordinary CSS with responsive panels. Keep the drawing surface
  on Canvas 2D with pointer input. Use direct Three.js for orbit preview and play
  so one owner controls mesh lifetime, camera and the frame loop. Keep high-rate
  updates outside React. Use browser audio for a small built-in sound bank.
- Start with a fixed-step arcade simulation on a flat driving surface with simple
  colliders. That covers the bridge, walking, gates and arbitrary drivable shapes.
  Defer a physics dependency until slopes, suspension or rigid-body puzzles justify
  its load time and mobile cost. No model inference, scripting engine or additional
  network service is needed.
- Follow [Dropworks workspace](../../apps/dropworks/package.json),
  [scene disposal](../../apps/dropworks/src/scene/drawing-scene.ts) and
  [Relic React wiring](../../apps/relic-hunters-v1/vite.config.ts). Keep Three.js,
  matching typings, React, DOM bindings and build tools app-local. Align versions
  with the lockfile and these apps. Use the root apps glob, no root TS reference.
  Match Vite aliases to TS paths for shared, shared-web and their graph dependencies.
  Reserve a free strict port (try 5181), ES2023 and the HTTP/WS /api proxy to
  API-v1 for connected work. Solo boot must succeed with that server stopped.
- In `src/`, drawing owns painted cells and extrusion, world owns authored objects,
  placement and file validation, rules owns rule evaluation, play owns simulation,
  controls maps device input to intents, scene owns Three.js and presentation.
  Keep browser startup and persistence in the app composition and world storage
  boundary. Keep pure rules independent of React, Three.js and Rallar. Extract a
  package when another runtime needs the same rules. Dropworks' challenge strokes
  and turn reservations have different semantics.
- Construct config and injected storage, ID source and clock before the runtime,
  then scene and UI before binding listeners. One runtime owns the active mode,
  document history, cancellation and loop. On replacement, unmount or hot reload,
  invalidate pending work first, stop frames and inputs, release audio, subscriptions,
  stores and GPU resources in reverse order. Repeat disposal safely after partial
  boot. Restore a lost context from the document, with a visible retry on failure.

## Slice 1 • draw, shape, place and reopen

Deliver an editable world on all three device classes. Start with an empty drawing
and a small ready-made, bounded cove. Allow orbit and zoom in build mode. Include
a clear spawn pad and a continuous level route across the bridge. Use the same
ground bounds, barriers and object origins for placement and later collision.

1. Test the pure drawing operations first. Use a 64 × 64 transparent grid with
   freehand pencil and brush, line, rectangle, ellipse, flood fill, eraser, colour
   and texture selection. Rasterize between samples so fast strokes stay joined.
   Preview during a gesture, commit one undoable edit on release and discard on
   cancellation. Support undo and redo across shape and placement edits.
2. Make 3D copies each painted cell along local Z for a depth of 1–16 blocks.
   Map canvas right to +X and up to +Y. Keep holes and detached islands. Anchor
   at bottom centre, initially 0.1 m per block. Reject empty shapes with a hint.
   Orbit the preview, add to an exposed face, erase or repaint individual blocks.
   Store overrides by local coordinate, including explicitly removed cells.
   Apply them after extrusion. Preserve hidden overrides outside a reduced depth,
   show their count and restore on expansion. Provide explicit reset with undo.
3. Build only exposed faces into batched geometry per object, with a shared
   texture atlas for paint, timber, steel and glass. Rebuild changed objects
   only. Derive selection bounds and collision from the same occupied cells.
   Pick a ground location, move, rotate in quarter turns, duplicate or delete.
   Highlight invalid placement before commit. Reject overlap, blocked spawn and
   off-map placements. Duplicate by value with a new stable ID. Editing a copy
   must leave the original unchanged.
4. Persist one complete versioned world per local slot. Require format version,
   world ID, name, landscape ID, current sketch (empty or in progress) and objects.
   Keep unfinished strokes out of the document. Each object has ID, name, grid,
   palette with material IDs, depth, overrides, ground transform, properties and
   ordered rules (initially empty). Save authored values only. Regenerate meshes,
   colliders and play state. Start with 64 objects, 250,000 occupied blocks total
   and a 4 MiB UTF-8 JSON file limit. Apply the file limit on save as well as
   import so every accepted world can travel. Bound counts before expansion and include
   pathological fragmented silhouettes in geometry budget tests. Refuse oversized
   edits before allocating meshes and explain how to simplify them.
5. Follow [browser startup](../../examples/browser-startup-room/README.md) and
   [the disabled startup test](../../packages/tests/shared-web/composition/browser-facade-behavior.test.ts).
   Call rallar.setup once with app/workspace defaults and restoreSession, connect,
   refreshRooms and refreshPeople all false. Use [Rallar Data](../../examples/browser-data-store/README.md)
   with app scope, a Fjordfall-specific database, schema validation, eager hydration
   and write-through. No login. Serialize saves at edit boundaries, show Saving,
   Saved or Retry for the correct revision. Keep unsaved work exportable on quota
   failure. Finish pending saves before switching slots. Explain shared-device
   visibility. Do not promise cloud backup.
6. Export a .fjordfall.json file through a user gesture. Import through a file
   picker into a new slot after validating byte size, schema version, finite bounds,
   palette references, unique IDs, placement and all rules. Accept built-in asset
   IDs only. Reject unknown fields, executable content, dangling targets and
   unsupported versions. Keep the current world intact on any failure. Reuse the
   same decoder for stored values. Never silently rewrite an incompatible save.

**Exit proof.** Test a hollow 3 × 3 ring at depth two (16 blocks), remove one,
shrink and expand, verify 15 and undo back to 16. Verify a disconnected dot,
cancelled drag, duplication isolation, invalid overlap, stale save completion,
storage denial and corrupt import. Through visible controls draw, shape, place,
reload and transfer a world between clean browser contexts. Compare editable
colour, depth, overrides and locations after transfer. Exercise mobile file
selection and download on real devices. No live server or account dependency.

## Slice 2 • give objects rules, walk and drive

Build the rule editor and play together. Test the button, gate and fish scenario
before adding more behaviours. Use the rule field and validation boundary from
slice 1. Empty rules continue to mean inert.

1. Select any object and choose Add rule. Present **When → target → do**, a
   searchable object picker with scene highlight, a Self option and ordered
   additional actions. Show a plain-language preview. Start with Interact,
   Touch begins, Honk input and Lights input. Offer Toggle open, Play sound
   (including horn), Flash lights and Drive. Require Drive to be the final action
   of an Interact rule on Self. Offer a one-click driving preset that creates
   editable rules for enter, horn and lights. No vehicle recognition. Give
   objects adjustable solidity, forward direction, speed and light colour.
2. Persist source-local rules with stable IDs, typed triggers and action-specific
   parameters. Resolve targets by ID, show names and thumbnails, distinguish
   duplicates. Copy Self references to the new object and preserve external links.
   Before deletion list affected rules and offer Cancel or remove those rules
   with the object as one undoable edit. Validate on edit, import and play entry.
   Reject invalid targets, unsupported combinations or more than eight rules per
   object and four actions per rule. No user code or recursive action dispatch.
3. Enter world freezes a validated authored snapshot. Spawn on foot. Each 1/60 s
   step consumes input edges, moves the player or occupied object, detects contact
   entry and evaluates matching rules in stable source ID then list order.
   Cap catch-up at five steps and clear held inputs on blur. Actions change the
   play copy only. Touch fires once until separation. Use a separate trigger
   volume for non-solid buttons. Opening raises the target clear and disables its
   collider. Refuse closing onto an occupant and explain why. A flash is one
   short glow with a cooldown and reduced-motion alternative. Route horn and
   light inputs to the occupied object. Ignore actions on an occupied gate and
   prevent driving an open object. Start audio after
   user interaction and cap concurrent voices. Stop effects on exit.
4. Use nearest visible object within 3 m for interaction. Use a player capsule
   footprint and simple oriented footprint bounds for objects with swept collision
   against barriers and closed solids. Show bounds in build mode so a hollow
   silhouette's solid footprint is predictable. Drive attaches a first-person
   camera just above the shape facing its chosen forward axis. Hide obstructing
   self geometry locally. Accelerate, brake, reverse and steer with bounded speed
   and turn rate. Ignore self collision. Exit at a checked adjacent free point or
   stay seated with a hint. Reset returns to spawn. Return to editing discards
   play transforms, occupancy, open gates and transient effects.
5. Present the accepted pose, camera mode, nearby prompt, speed and active effects
   to the renderer. Keep the scene independent of document mutation. Render
   paint changes after returning to build mode without stale geometry or listeners.

**Exit proof.** Replay fixed input at different render rates. Check contact
re-entry, collision at top speed, gate occupancy, ordering, invalid targets,
duplicate and delete with undo, horn and light effects, blocked exit and reset.
Through the UI create the cross-object gate rule and drive a non-car shape
through it. Verify a closed gate blocks the same route. Exit, edit, export and
reopen on another device. Rules survive and temporary motion does not.

## Device and release checks for both slices

| Task            | Desktop                                                  | Tablet and phone                                                       |
| --------------- | -------------------------------------------------------- | ---------------------------------------------------------------------- |
| Draw and sculpt | Mouse drag, wheel zoom, orbit handle                     | Finger or pen, two-finger pan and zoom, explicit orbit tool            |
| Pick targets    | Click object or keyboard list                            | Tap scene or searchable bottom sheet, confirm highlighted target       |
| Walk and look   | WASD, mouse look, Escape releases capture, drag fallback | Left thumb stick, right drag, visible Interact                         |
| Drive           | WASD, H horn, F lights, E enter or exit                  | Steering stick, accelerator, brake/reverse and labelled action buttons |

Keep touch targets at least 44 CSS px. Avoid hover-only actions. On narrow screens
collapse the inspector to a bottom sheet, respect safe areas and keep the active
selection visible. Support portrait and landscape. Cancel a pending stroke when
a second pointer begins navigation. Test rotation, pointer loss, keyboard focus,
sound mute, reduced motion and clear save/error messages.

- Mirror unit tests under `packages/tests/fjordfall/` via the
  [root Vitest include](../../vitest.config.ts). Add runtime tests for injected
  storage and clocks, mount twice, stale completion, context restoration and
  repeated cleanup. Follow [Dropworks visible tests](../../tests/playwright/dropworks/draw-and-drop.spec.ts)
  with app Playwright config and `tests/playwright/fjordfall/` against a built SPA.
  Add a dedicated browser lane to the [games gate](../../.github/workflows/games-release-gate.yml)
  with solo preview only. Check workflow selection and test reachability.
- From the root after scaffolding run `npx vitest run packages/tests/fjordfall`,
  `npm --workspace fjordfall run typecheck`, `npm --workspace fjordfall run build`,
  `npx playwright test --config apps/fjordfall/playwright.config.ts` and
  `npm run check:test-reachability`. Add the corresponding workspace scripts.
  Run affected shared tests if a package changes. Follow repository delivery
  status before broad CI. Keep gameplay acceptance separate from the plan PR.
- Exercise 1366 × 768 desktop, 820 × 1180 tablet and 390 × 844 phone plus rotations.
  Test Chromium and WebKit, then physical iOS and Android touch devices and a
  laptop. Record device, viewport, resolution scale, cold load, draw calls,
  resource counts and p95 frame time over a minute on the same bridge route
  with 20 objects. Aim for 16.7 ms desktop and 33.3 ms mobile. Measure ten
  edit/play cycles for growth. Reduce pixel ratio, shadow cost and scenery
  distance before sacrificing controls. Test maximum content separately and
  bound exposed faces before GPU upload using the weakest device's measured limit.
- Follow the [code standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
  Keep one canonical name per type, mandatory fields and discriminated variants.
  Validate unknown input at entry, collect issues and use Either for expected
  failures. Keep one pure implementation of each decision and inject effects.
  Trace construction separately from invocation and disposal. Use kebab-case,
  dprint, style and structure checks. Review every touched file in full including
  recursive support changes. Independent untouched code stays out of scope.
  Both slices start greenfield with no predecessor to retain. Check each changed
  path for duplicate or obsolete behaviour before handoff. Remove unused paths.
  Any required compatibility retention needs explicit approval and registry entry.
  Keep a navigation map once the repository's feature thresholds apply.

## After solo acceptance

Let players author together and then explore the same accepted world. Preserve
local worlds and require an explicit share action. Use [Rallar CRDT](../../examples/room-crdt-document/README.md)
for shared authored state, with bounded edits and visible rejection recovery.
Keep playing from a known revision. Resolve driver ownership and simulation in
one authority, initially a Rallar Game browser director for trusted groups.
Reassess server authority before public or competitive play. Motion smooths
accepted presentation only.

Reuse initial setup, call rallar.start after login, retain full roomRef and
validate incoming targets with isSameGroupRef. Use room-bound commands for
seat and action requests and [live channels](../../examples/room-live-channel/README.md)
for replaceable cursors and poses. Require multi-browser convergence, room
isolation, reconnect and driver contention evidence before enabling shared play.
Leave terrain editing, expanded logic, public sharing and advanced physics for
later product decisions.

# Fjordfall design decisions

### FJ1

- Date: 2026-12-12
- Status: In force
- Question: What should players be able to do in the first playable version?
- Options, verbatim:
  - “Draw a vehicle together, make it 3D, then walk up and drive it in a small world”
  - “Build a whole landscape together and explore it on foot, with vehicles coming later”
  - “Perfect the solo drawing-to-driving experience first, then add multiplayer”
- Decision: “Perfect the solo drawing-to-driving experience first, then add multiplayer”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/play/`, `packages/tests/fjordfall/play/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ2

- Date: 2026-12-12
- Status: In force
- Question: How should the first version turn a drawing into a drivable vehicle?
- Options, verbatim:
  - “Draw a side view, mark the wheels and front, then adjust the generated 3D body”
  - “Paint and reshape a ready-made vehicle template”
  - “Draw multiple views and sculpt individual blocks for full control”
- Decision: “Not too focused on vehicles only. We can draw any shape. You can draw anything so limited choices in the first version.”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/drawing/`, `packages/tests/fjordfall/drawing/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ3

- Date: 2026-12-12
- Status: In force
- Question: For any drawing, what should “Make 3D” do first?
- Options, verbatim:
  - “Give the silhouette adjustable depth, with optional block-by-block editing”
  - “Turn each painted pixel into a block, then let me build out layers”
  - “Keep smooth freehand outlines and extrude them without a block grid”
- Decision: “Give the silhouette adjustable depth, with optional block-by-block editing”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/drawing/`, `packages/tests/fjordfall/drawing/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ4

- Date: 2026-12-12
- Status: In force
- Question: Where should players place and try their creations in the first solo version?
- Options, verbatim:
  - “A small ready-made Fjordfall landscape where players can place, move and duplicate their objects”
  - “A blank build area where players create the entire world themselves”
  - “An editable landscape with terrain sculpting from the start”
- Decision: “A small ready-made Fjordfall landscape where players can place, move and duplicate their objects”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/world/`, `packages/tests/fjordfall/world/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ5

- Date: 2026-12-12
- Status: In force
- Question: Which actions should be assignable to any object in the first solo version?
- Options, verbatim:
  - “Drive, play a sound and flash lights, each independently selectable”
  - “Those three plus fly, float and follow the player”
  - “A rule editor from day one so players can combine triggers and actions”
- Decision: “A rule editor from day one so players can combine triggers and actions”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/rules/`, `packages/tests/fjordfall/rules/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ6

- Date: 2026-12-12
- Status: In force
- Question: How far should the first rule editor reach? For example, can a button you draw open a gate across the road?
- Options, verbatim:
  - “Yes, allow rules to target other objects using a picker, with a small set of triggers and actions”
  - “Keep each rule on its own object initially”
  - “Include cross-object rules, conditions, timers and variables from the start”
- Decision: “Yes, allow rules to target other objects using a picker, with a small set of triggers and actions”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/rules/`, `packages/tests/fjordfall/rules/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ7

- Date: 2026-12-12
- Status: In force
- Question: Which devices should the first playable version support? This affects drawing, first-person movement and the rule editor.
- Options, verbatim:
  - “Desktop and laptop with keyboard and mouse first”
  - “Desktop and tablet including touch and pen”
  - “Desktop, tablet and phone from the start”
- Decision: “Desktop, tablet and phone from the start”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/controls/`, `packages/tests/fjordfall/controls/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ8

- Date: 2026-12-12
- Status: In force
- Question: How should players keep their first solo worlds?
- Options, verbatim:
  - “No login, autosave on this device and export/import a world file for transfer”
  - “Require an account and sync worlds between devices”
  - “Start with a single local autosave only”
- Decision: “No login, autosave on this device and export/import a world file for transfer”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/world/`, `packages/tests/fjordfall/world/`
- Source: Maintainer design conversation, 2026-12-12, transcribed above.

### FJ9

- Date: 2026-12-12
- Status: In force
- Question: How does a player give a drawing behavior?
- Options: Six, twelve or a custom selection. Integrated or separate advanced rules.
- Decision: “Yes, abilities first and advanced rules separately.” “B. All twelve abilities.” “Start with a fixed set of abilities, but allow players to create, save and share their own later.”
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/abilities/`, `packages/tests/fjordfall/abilities/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ10

- Date: 2026-12-12
- Status: In force
- Question: How do combinations, physics and perspective work?
- Options: Exclusive, automatic or manual modes. Arcade, material or full simulation. First, third, switchable or authored cameras.
- Decision: “B” automatic transitions, “B” playful material physics with overrides, “D” switchable perspectives and a positionable camera block.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/play/`, `packages/tests/fjordfall/play/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ11

- Date: 2026-12-12
- Status: In force
- Question: How are independent parts, animation and behaviors authored?
- Options: Whole, selectable or modular. 3D, both views or layers. Presets, keyframes or skeletons. Movement, configurable behaviors or needs.
- Decision: “B” for each. Choose parts in both views, bind them to their parent, use simple keyframes and eight deterministic autonomous behaviors.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/parts/`, `packages/tests/fjordfall/parts/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ12

- Date: 2026-12-12
- Status: In force
- Question: How much game logic can creators express?
- Options: Simple, conditional or programmable rules. Sandbox, game tools or game tools with templates.
- Decision: “B” conditional rules. “C” ten mechanics and six editable game templates.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/games/`, `packages/tests/fjordfall/games/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ13

- Date: 2026-12-12
- Status: In force
- Question: How large and editable are worlds?
- Options: Existing cove, landscape editing or full voxels. Fixed, configurable or unbounded extent.
- Decision: “C” fully editable voxels. “B” seven landscapes with four sizes through 2 km and 512 m of vertical space.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/terrain/`, `packages/tests/fjordfall/terrain/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ14

- Date: 2026-12-12
- Status: In force
- Question: How are sessions controlled and sized?
- Options: Shared sandbox, host roles or persistent worlds. Four, sixteen, thirty-two or more players.
- Decision: “B” host roles and lifecycle controls. “B” configurable capacity up to sixteen including the host.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/multiplayer/`, `packages/tests/fjordfall/multiplayer/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ15

- Date: 2026-12-12
- Status: In force
- Question: How are creations kept and shared?
- Options: Local folders, optional private sync or public marketplace.
- Decision: “B” personal library, optional account sync, private copies and version history. Keep offline use.
- Reason: Reason not recorded
- Code and tests (intended paths): `apps/fjordfall/src/library/`, `packages/tests/fjordfall/library/`
- Source: Maintainer design conversation for #1181, [creation tools plan](../../../plans/active/fjordfall.md#fjordfall-creation-tools-implementation-plan).

### FJ16

- Date: 2026-12-13
- Status: In force
- Question: How does a guest distinguish a host-approved revision from another member's direct document write?
- Options: Director-only platform storage policy or confirmation on the existing authenticated room channel.
- Decision: Guests accept a revision only after the appointed director advertises the matching SHA-256 digest of its epoch, revision number, author and compressed content. The room link checks the group, sender and epoch. All participants need the same protocol version.
- Reason, as the implementation review records it: Room membership grants platform document access. A valid drawing and an increasing revision alone do not establish host approval. A conflicting direct write can still disrupt synchronization.
- Code and tests: `apps/fjordfall/src/multiplayer/room-document.ts`, `apps/fjordfall/src/multiplayer/room-session.ts`, `packages/tests/fjordfall/multiplayer/room-document.test.ts`
- Source: [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181), phase 6 integration review.

### FJ17

- Date: 2026-12-13
- Status: In force
- Question: What should Make 3D open and how should workshop changes reach the world?
- Options: Direct map placement, a temporary editor or permanent Draw, Create and Build workspaces.
- Decision: Three persistent workspaces. Reveal an isolated editable creation before placement. Keep drafts local, test privately, explicitly apply or copy existing creations and preserve internal collection links. In rooms use exclusive editing with live previews and host approval.
- Reason: Players lost sight of their drawing in the overhead placement view. Close framing and independent drafts let them inspect and revise it safely.
- Code and tests (intended paths): `apps/fjordfall/src/world/`, `apps/fjordfall/src/scene/`, `packages/tests/fjordfall/`, `tests/playwright/fjordfall/`
- Source: Maintainer workshop decisions for [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181).

### FJ18

- Date: 2026-12-13
- Status: In force
- Question: How can a whole drawing move alongside its independently animated parts?
- Options: Require a selection of every block, add a second animation format or extend the existing tracks with a parent transform.
- Decision: Offer Animate in Create and Build. Reserve at most one of the 32 tracks for a whole creation. It owns no blocks and applies after part motion, including to a mounted camera. Recording and pivot selection stay local until confirmed. Approach and touch use existing play events. A ground path uses Move in Build.
- Reason: Players can start without selecting blocks and keep editing individual parts. Cosmetic motion leaves collision geometry at rest. Move uses the existing world simulation. Older builds may reject the new track or trigger values.
- Code and tests (intended paths): `apps/fjordfall/src/parts/`, `apps/fjordfall/src/scene/`, `apps/fjordfall/src/play/`, `packages/tests/fjordfall/parts/`, `tests/playwright/fjordfall/animate.spec.ts`
- Source: [Animation plan on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/blob/0a4ab451cc32705e489867d08bb3ccf537886886/plans/active/fjordfall-animate.md).

### FJ19

- Date: 2026-12-13
- Status: In force
- Question: How does a player bring a drawing to life in water without losing their original?
- Options: Require an authored path, move only the rendered model, or simulate free swimming with optional containment and paths.
- Decision: Use free swimming by default. Check the turning footprint against edited water cells. Use the same fixed-step simulation for the isolated preview and Play. Copy the creation with fresh identifiers, validate the destination and enter it only after a successful save. Keep the source workspace private.
- Reason: A first swimmer should move immediately, stay submerged and survive export. Visual motion alone would leave interaction positions behind. Existing worlds without swimming settings remain valid. Older readers can reject the new settings.
- Code and tests: `apps/fjordfall/src/play/swimming/swim.ts`, `apps/fjordfall/src/swimming/workshop/swim-workshop.tsx`, `packages/tests/fjordfall/play/swim.test.ts`, `tests/playwright/fjordfall/first-swim.spec.ts`
- Source: [First play plan on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/blob/4481df6c52ca096b7e82b96af6bcffcbc3ef3aef/plans/active/fjordfall-first-play.md).

### FJ20

- Date: 2026-12-13
- Status: In force
- Question: How can someone explore an example without overwriting their sketch?
- Options: Save a starter project, temporarily switch the active world, or open a separate in-memory play view.
- Decision: Open Home at the root and retain the editor at `#studio`. Use the same scene and solo simulation with a private lagoon view. Keep editing and storage commands out of this demo. Provide labelled equivalents for scene shortcuts and respect reduced motion and Low quality.
- Reason: Exploration needs no storage writes and leaves the current workspace available. Players can reload an open editor without repeating the welcome step. A static landscape keeps Home usable when WebGL is unavailable.
- Code and tests: `apps/fjordfall/src/home/`, `apps/fjordfall/src/controls/use-play-session.ts`, `tests/playwright/fjordfall/home.spec.ts`
- Source: [First play plan on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/blob/4481df6c52ca096b7e82b96af6bcffcbc3ef3aef/plans/active/fjordfall-first-play.md).

### FJ21

- Date: 2026-12-13
- Status: In force
- Question: Where does a swimmer go if the player chose the island before drawing?
- Options: Create another island, reload the current project with a copy, or append a copy to the current project while preserving the open workspace.
- Decision: Offer the current solo landscape alongside other saved destinations when creating a new model. Check available water and protect unfinished edits. Save the new object with a fresh identity before recording the change in Build history. Keep the drawing and private draft. Cancel, a stale project, a conflict or a failed save must leave the original world unchanged.
- Reason: Choosing an island first should lead back to that island. Reloading the project would discard in-memory undo history. Active multiplayer sessions and game worlds keep their existing rules.
- Code and tests: `apps/fjordfall/src/swimming/workshop/swim-workshop.tsx`, `apps/fjordfall/src/world/studio.ts`, `apps/fjordfall/src/world/studio-files.ts`, `packages/tests/fjordfall/world/studio.test.ts`, `tests/playwright/fjordfall/first-swim.spec.ts`
- Source: [First play plan on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/blob/4481df6c52ca096b7e82b96af6bcffcbc3ef3aef/plans/active/fjordfall-first-play.md).

### FJ22

- Date: 2026-12-14
- Status: In force
- Question: How can a player use a lake beyond the automatic placement search?
- Options: Search the entire landscape, or let the player choose an area after the initial search.
- Decision: Keep the automatic preview. Use the same terrain map for explicit location choices in Launch as and for saved swimming destinations. Search within four metres for a launch and sixteen metres for a swimmer with a suitable bank. Allow a heading change before previewing. Keep terrain turns within four metres of the preview and manual nudges exact. Remember the swimmer’s placement and path together when comparing worlds.
- Reason: A valid lake 60 metres from the centre could leave a boat without a preview to move. The automatic bank search also missed a lake 110 metres away. A bounded local search lets players choose the lake and preserves clearance checks.
- Code and tests: `apps/fjordfall/src/controls/area-picker.tsx`, `apps/fjordfall/src/world/release/launch.ts`, `apps/fjordfall/src/swimming/release-position.tsx`, `apps/fjordfall/src/terrain/swimming-water.ts`, `tests/playwright/fjordfall/launch-area.spec.ts`
- Source: [Launch and swimmer placement evidence on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7698836230).

### FJ23

- Date: 2026-12-14
- Status: In force
- Question: Which creation should appear in My library when a player releases a swimmer or launches an object?
- Options: not recorded
- Decision: Save the source drawing and the model the player chose, including accepted shape and part suggestions. Give each placed copy a fresh identity and pin it to the saved draft. Keep the swim route, launch role and location with the placement. Reuse an unchanged draft after checking its content with regenerated identifiers. Record one undoable placement in the destination. Tell players about missing rule targets before release. Keep private drafts out of shared room placements.
- Reason: The first-play plan calls for a versioned copy. The release flow previously left no entry in Review placements, so a player could not update the design while preserving the route.
- Code and tests: `apps/fjordfall/src/world/release-creation.ts`, `apps/fjordfall/src/world/world-library.ts`, `packages/tests/fjordfall/world/release-creation.test.ts`, `tests/playwright/fjordfall/library.spec.ts`
- Source: [Release comparison on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7703321442), [First playable milestone](https://github.com/intact-software-systems/ar-eye-hunter/blob/2104b90bbe9ae25991ec264d456a5d648ac7a9b3/plans/active/fjordfall-first-play.md#first-playable-milestone).

### FJ24

- Date: 2026-12-14
- Status: In force
- Question: How can players see their fish swim away before they start moving?
- Options: Keep looking at the release point or briefly turn toward the swimmer from the same shore position.
- Decision: For a fresh solo release, look toward the moving swimmer for up to three seconds of simulation. Yield immediately to the player's movement, look or camera choice. Keep the last direction when the introduction ends. Skip the turn with reduced motion, when reopening a world and when returning from an edit.
- Reason: On a portrait phone the trout began leaving the frame at tick 11. By two seconds the projected model had only 19 pixels left in view. The first three seconds fit both tested shapes when looking at them from shore. Later the trout can span more than the width of the screen. Keep the player's position, field of view and swimming behaviour intact.
- Code and tests: `apps/fjordfall/src/controls/use-play-session.ts`, `apps/fjordfall/src/play/solo-play.ts`, `packages/tests/fjordfall/play/shore-release.test.ts`, `tests/playwright/fjordfall/shore-release.spec.ts`
- Source: [Projection evidence on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7705001479).

### FJ25

- Date: 2026-12-14
- Status: In force
- Question: How can players change a loop after releasing a swimmer?
- Options: not recorded
- Decision: Open Edit swimming from the selected solo swimmer’s workshop. Preview Free swim, Stay nearby or Follow path using the existing controls and the actual obstacles in the destination. Let players shorten a full loop one point at a time. Done updates the private draft and preserves inactive points if the mode is unchanged. Apply changes updates the same fish in the world. Keep the placement, saved design reference and other swimmer settings.
- Reason: The route remained in the world after a personality edit, but only the release preview offered a path editor. Releasing another copy would leave the first fish on the old route.
- Code and tests: `apps/fjordfall/src/controls/workshop-panel.tsx`, `apps/fjordfall/src/swimming/edit-swimming.tsx`, `apps/fjordfall/src/swimming/swim-path.tsx`, `tests/playwright/fjordfall/edit-swimming.spec.ts`
- Source: [Editing after release on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7705606930).

### FJ26

- Date: 2026-12-14
- Status: In force
- Question: How does a player reuse an unfinished creation before placing it?
- Options: Write an additional version for each edit or list the latest saved private workspace snapshots alongside versions.
- Decision: Show valid unplaced solo creations in Working drafts. When editing an existing placement, show the saved draft that was put aside. Edit autosaved copy gives the player an independent creation. Keep as version stores a design in My creations for backup, sharing or placement. Suppress an unchanged working draft when the same design already has a saved version. Never link a placement to a mutable workspace.
- Reason: The original River marker survived reload in its own world. Switching to another world left no way to use that work without returning to the first world and saving or placing it. Reading the saved workspaces avoids duplicating every edit in the library.
- Code and tests: `apps/fjordfall/src/library/working-drafts.ts`, `apps/fjordfall/src/library/collection/library-panel.tsx`, `apps/fjordfall/src/world/world-library.ts`, `tests/playwright/fjordfall/cross-world-copy.spec.ts`
- Source: [Workspace evidence on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7705606930).

### FJ27

- Date: 2026-12-14
- Status: In force
- Question: Can two spots painted the same colour have different reflections or animations?
- Options: Create another paint for each combination or keep a finish directly on the selected face.
- Decision: Give the player a Finish tool in Edit six views. The selected face inherits the current paint until the player edits its finish. Store the chosen animation, transparency, gloss and reflection together at the face address used for painting. No effect is an explicit choice. Use paint finish removes the override. A colour change leaves the local choice in place. Keep physical behaviour on the creation.
- Reason: Painting two faces Mint and adding Lights lit both. The exported model contained two face addresses and only one shared animation. A local finish lets a player light an eye without lighting every matching scale. Reuse the existing controls, presets, undo history and geometry.
- Code and tests: `apps/fjordfall/src/materials/face-paint.ts`, `apps/fjordfall/src/scene/voxel-mesh.ts`, `tests/playwright/fjordfall/face-finish.spec.ts`
- Concurrent edits: A flip followed by repainting can leave both central blocks the same colour and move a finish to the wrong one. Reject concurrent redraws and ambiguous multi-block changes when merging a local finish. An independent single-block repaint can still merge. Snapshots cannot identify an operation that leaves no distinct trace.
- Source: [Two-face experiment on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7706193399).

### FJ28

- Date: 2026-12-14
- Status: In force
- Question: How can a player make the fin of a fish shine without changing all the scales of the same colour?
- Options: Give every selection its own saved material or apply the same face finish to a group of visible surfaces.
- Decision: Start with one face. Offer the exposed faces of its block, a connected patch of matching colour on the current view or the exposed faces belonging to its drawing layer. Show the player how many faces the choice affects. Apply one property at a time, keeping the other properties on each face. A named preset replaces the full finish. Undo one gesture at a time.
- Reason: Two touching scales may have different gloss or animation. A selection should let the player change only reflection without flattening those differences. Determine the layer from the original composition so overlapping layers of identical paint remain independent. Reuse the face data in FJ27.
- Code and tests: `apps/fjordfall/src/layers/drawing-layers.ts`, `apps/fjordfall/src/materials/surface-editor.tsx`, `tests/playwright/fjordfall/finish-area.spec.ts`
- Storage: Check the solo draft and its new placement preview before adding a large finish to undo history. The preview stores a movable copy. A checkerboard with 700 occupied columns ten blocks deep could save in Create and exceed the workspace limit during placement. Allow removal of existing overrides to reduce storage.
- Existing creations: Check the actual copy or reposition preview before entering Build. If it is too large, remain in Create with history intact. An immediate in-place update has no preview to resume.
- Source: [Area selection and storage review on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7707502252).

### FJ29

- Date: 2026-12-14
- Status: In force
- Question: If a friend repaints my block and then returns it to the same colour, can my Undo safely erase it?
- Options: Compare the current paint value with my edit or remember when later room revisions touch the same block.
- Decision: Keep personal Build history local to the visit. A later edit to the same block supersedes that history entry even when the final colour matches. Protect both Undo and Redo. Independent block changes can still merge. When a gap makes ownership uncertain, skip the affected block history. Keep the private workshop separate.
- Reason: After the host painted a trout Mint, the guest changed that block to Violet and back to Mint. Both browsers saw all three changes. Undo on the host still cleared the block. The final colour alone cannot establish who painted it last.
- Code and tests: `apps/fjordfall/src/world/workspaces.ts`, `apps/fjordfall/src/multiplayer/publication/room-edits.ts`, `packages/tests/fjordfall/world/shared-build-history.test.ts`, `tests/playwright/fjordfall/multiplayer.spec.ts`
- Timing: Wait for the outstanding Build proposal before using Undo or Redo. A queued Undo could otherwise erase a friend's newer paint after confirmation. If the only missing update is confirmed as our own, compare the reconstructed local result with the following peer update so unrelated strokes remain undoable.
- Source: [Two-artist reproduction](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7707260802) and [queued Undo review](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7707901428).

### FJ30

- Date: 2026-12-14
- Status: In force
- Question: How can two artists tell which block a friend is working on before their paint changes?
- Options: Share movement as a durable edit, relay an expiring cursor or reveal private workshop previews as changes happen.
- Decision: In Build, show a short-lived marker on the accepted creation. Use the existing room cursor stream. Have the host check the sender and recipient against edit permissions, locks and the current room state. Keep movement out of saving, undo and private drafts.
- Reason: Two artists could paint the same trout but hovering over one cheek made no visible change for the other artist. The face can be located in the other artist’s view without sending camera motion. A pointer can expire safely if an update is lost.
- Code and tests: `apps/fjordfall/src/multiplayer/pointers/room-pointers.ts`, `packages/tests/fjordfall/multiplayer/room-session.test.ts`, `tests/playwright/fjordfall/multiplayer.spec.ts`
- Display: Use an outlined ring centred on the face. Scale its diameter with camera depth because the original block-sized ring measured just six pixels across on the phone.
- Source: [Shared Build investigation on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7708181940).

### FJ31

- Date: 2026-12-14
- Status: In force
- Question: How should artists paint several blocks on a placed creation without losing the familiar way to look around?
- Options: Replace camera dragging for every artist, keep single taps only or let artists turn on a brush in Shape.
- Decision: Keep tap to edit and drag to orbit as the default. Offer **Drag brush** for the selected creation. Let the background turn the camera and keep a single stroke together for Undo. Keep tool preferences local. Check the stroke against the accepted creation and protect changes from other artists.
- Reason: Two artists painted different blocks on one trout with taps. Their drags rotated both cameras and left both exports unchanged. A deliberate choice preserves the existing controls for people who only want to look around.
- Source: [Two-player Build evidence on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7708741925).
- Conflict handling: Reconcile one intervening revision using the existing world merge for disjoint strokes. Ask the artist to retry after two or more revisions. The held-stroke regression showed that a friend painting and then restoring a block can leave it looking untouched. This can also interrupt a stroke after unrelated edits in a busy room.
- Code and tests: `apps/fjordfall/src/controls/sculpt-gesture.ts`, `packages/tests/fjordfall/world/shared-build-history.test.ts`, `tests/playwright/fjordfall/multiplayer.spec.ts`, `tests/playwright/fjordfall/touch.spec.ts`.

### FJ32

- Date: 2026-12-14
- Status: In force
- Question: Which blocks belong to a suggested Eye when a drawing places a shallow pupil over a deeper body?
- Options: Take every block behind the pupil, match colour or use the visible drawing layer when it matches the model.
- Decision: Use layer ownership for a matching layered drawing. Keep the original column fallback for flat artwork. Assign the pivot to an actual eye block. Keep private drawing layers out of the released copy.
- Reason: On desktop, tablet and phone, a two-block pupil on a six-block trout released with all six blocks assigned to Eye. Hiding that part opened a hole. A same-colour probe showed why colour alone cannot distinguish the pupil from the body.
- Source: [Layered eye investigation on PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7709255903).
- Matching: Check the active private draft, valid drawing, depth, grid and ownership of the surviving blocks at the original pupil pixel. Removing a front or back block preserves the remaining layers. A new block in an unowned gap uses the column fallback. Checking every override also rejected Paint and Remove on unrelated body blocks. Both regressions now keep the shallow eye.
- Code and tests: `apps/fjordfall/src/drawing/swimmer-design.ts`, `apps/fjordfall/src/layers/resolve-visible-layer-blocks.ts`, `apps/fjordfall/src/swimming/workshop/swim-workshop.tsx`, `packages/tests/fjordfall/drawing/layered-eye.test.ts`, `tests/playwright/fjordfall/layered-eye.spec.ts`.

### FJ33

- Date: 2026-12-14
- Status: In force
- Question: Can Undo remove a pixel when a friend restored its colour during a missed revision?
- Options: Compare the latest colours alone or reuse the room’s accepted revision history.
- Decision: Apply the same peer changes to personal Draw and Build history, even when local confirmation is pending. Protect both Undo and Redo. Preserve disjoint edits when the change can be reconstructed. Ask players to wait for confirmation and skip uncertain entries after an unexplained gap.
- Reason: A peer changed ink 2 to 3 and back to 2. After a skipped update Undo erased their stroke because the final ink matched. Uncertain history can cost an otherwise safe undo, but a friend’s work is preserved.
- Source: [Review of PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181#issuecomment-7709804266).
- Code and tests: `apps/fjordfall/src/multiplayer/publication/room-edits.ts`, `apps/fjordfall/src/world/workspaces.ts`, `packages/tests/fjordfall/world/shared-build-history.test.ts`.

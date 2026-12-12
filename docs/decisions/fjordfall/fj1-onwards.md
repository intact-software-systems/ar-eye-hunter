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

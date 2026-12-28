# Lanes by changed path

A ready pull request runs only the lanes of the Branch Release Gate that its changes can change.
[TOOL9](../../docs/decisions/tooling/tool9.md#tool9) is the decision.

- `lanes-by-changed-path.ts` is the one table. The first row that matches a path decides, a path no row matches runs every
  lane, and `ALWAYS_RUN_LANES` run whatever changed.
- `resolve-lane-selection.ts` joins the lanes of all changed paths. Before the table it asks `isBuildAffectingPath`
  (`scripts/validation-evidence/build-affecting-tree.mjs`): Markdown that is not build-affecting adds no lane.
- `read-lane-selection.ts` reads what a head changes since its merge base with `main`. The evidence selection asks it too: an
  earlier green run counts only when its evidence names every lane this gives.
- `select-lanes.ts` is what the job `lane-selection` runs. It prints which paths decided. See what a branch would run:

  ```sh
  node scripts/lane-selection/select-lanes.ts --main-ref origin/main --head HEAD
  ```

## Change a row

`packages/tests/repo/lane-selection/lane-reach.test.ts` starts from what each lane's commands and configuration open and
follows every import and every path written as text. It fails when a lane reaches a file whose row leaves that lane out, and
names the file, the lane and the row: add the lane to the row. It judges only `PROVED_ROWS`.

It does not follow a path that a program puts together from variables, nor the reading of a directory. Give the file such a
test opens to the lane in `UNNAMED_ENTRY_FILES` (`read-lane-entry-files.ts`). A test that lists the folder of all apps or
packages goes into `TOOLING_TESTS` in `vitest.config.ts`, whose lane always runs; the guard fails until it does.

## Add an app, a test folder or a lane

- A new app runs every lane until it gets a row.
- A new folder in `packages/tests/` runs every lane but `alm-full` until it gets a row.
- A new lane or game room goes into `LANES` or `GAME_ROOM_LANES`, and its job or steps into the workflow.
  `lane-selection-workflow.test.ts` fails while the two differ. `UNNAMED_ENTRY_FILES` needs an entry for it, with the app
  the lane serves; the type check fails without one.

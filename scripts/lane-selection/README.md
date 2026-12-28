# Lanes by changed path

A ready pull request runs only the lanes of the Branch Release Gate that its changes can change.
[TOOL9](../../docs/decisions/tooling/tool9.md#tool9) is the decision.

- `lanes-by-changed-path.ts` is the one table. The first row that matches a path decides, a path no row matches runs every
  lane, and `ALWAYS_RUN_LANES` run whatever changed.
- `resolve-lane-selection.ts` joins the lanes of all changed paths.
- `select-lanes.ts` is what the job `lane-selection` runs. It compares with the merge base with `main` and prints which paths
  decided. See what a branch would run:

  ```sh
  node scripts/lane-selection/select-lanes.ts --main-ref origin/main --head HEAD
  ```

## Change a row

`packages/tests/repo/lane-selection/lane-reach.test.ts` starts from what each lane's commands and configuration open and
follows every import and every path written as text. It fails when a lane reaches a file whose row leaves that lane out, and
names the file, the lane and the row: add the lane to the row. It judges only the rows of tests and game apps, and it does
not see a path that a program puts together from variables.

A new lane or game room goes into `LANES` or `GAME_ROOM_LANES`, its job or matrix entry into the workflow, and its command
is found from there. `lane-selection-workflow.test.ts` fails while the two differ.

# What changed on the 44 Atlas routes?

[Open the baseline](README.md#navigation-atlas) · [Observed events](sweep.md) · [Independent second attempts](repeat.md) · [Shortest known paths](budgets.md) · [Physical sessions](field.md)

Read the numbered groups in [source order](routes.ts), with filters cleared. A row can contain several taps. The pictures in the Atlas deliberately retain what went wrong. These comparisons use the linked journeys, including equivalent routes that exercise the same control from the same state. They do not imply 44 new independent trials.

| Rows | Where the player started | Current result and evidence |
| --- | --- | --- |
| 1–3 | Empty Home → paper → trout → 3D | Start drawing accepts the first stroke immediately. A starter remains optional. Make 3D takes one tap. [Paper and model checks](budgets.md) |
| 4–6 | Shape → Shape by touch → Cancel | The active tool closes and leaves Shape open. [Resizing and touch checks](fit.md) |
| 7–8 | Shape → Home → Continue | The return now restores Shape and the tray size for this session. A deliberately folded tray stays folded. [Return captures](README.md#after-the-first-return-fixes) |
| 9–11 | Bring to life → Fly → Back | The workshop describes movement choices. A valid trout suggestion highlights Swim. Customising flight remains reversible. Compare the [original detour](README.md#calibrating-the-fish-journey) with [movement checks](movement.md). |
| 12–15 | Swim → Choose world → Archipelago → Keep here | Choosing water and positioning remain distinct from committing. Confirming places one swimmer. [Offline write failure and retry](recovery.md) |
| 16–18 | Swim now → Home → Continue | The shortcut places automatically. Continue now restores steering. [Dive and Rise](travel.md#after-restoring-steering) |
| 19–20 | Edit world → Home | Editing targets the swimmer. Home distinguishes the paper from the current placement. [One tap into Edit](budgets.md) and [two drawings](pair.md) |
| 21–23 | Fly now → Home → Continue → formerly Edit and Visit | Flight resumes directly. Edit and Visit remain useful after reopening a stored world. [Live flight](travel.md) and [after reload](pair.md) |
| 24–27 | Drive now or Swim now → Home → Continue → formerly Drive or Become fish | The last recovery tap is unnecessary on a live ride. A deliberate shore return still allows boarding. [Vehicle and shore controls](travel.md) |
| 28–31 | Bird and fish → Home → My library → Living gallery | The card counts placed objects. Saved versions and autosaves have separate counts. Both exhibits are reachable. [Two layouts and both exhibit orders](pair.md) |
| 32–35 | Reload → Continue → Visit → Edit → Deselect → select first → Visit | Build restores the bird selection. Visit flies it. Visiting the swimmer arrives alongside it. The two exports match. [Paired proof](pair.md) |
| 36–37 | Library while playing, then after Edit | Visit opens a uniquely linked resident in the current private world without a detour through Edit. Review still requires editing. [Original versus trial](library.md) |
| 38–39 | Review placements → Cancel update | Version controls still concern existing placements. Cancel returns to the card. [Review, cancel and reopen](../../../../tests/playwright/fjordfall/library.spec.ts) |
| 40 | Play from the library | The former ambiguous action is now Try a copy on eligible cards. Back restores the library. Visit is separate. [Checks for trial, return and original](../../../../tests/playwright/fjordfall/library-play.spec.ts) |
| 41–42 | Home with new line → pictured world or Continue | Play visits the pictured creation. Continue reopens the paper. Both survive. [Home card evidence](lost.md) |
| 43–44 | Beside fish → Follow fish → Become fish | Following and steering remain distinct. New solo Play from an edited swimmer frames it. Resume keeps the earlier play position. [Edited swimmer](repeat.md#after-editing-a-swimmer) and [steering](pair.md) |

## What this leaves open

The [current routes](current-routes.ts) also include later checks outside the 44 baseline rows. In particular, after reopening a world in an idle Build, the [current project card can start Play](recheck.md#after-a-fresh-visit) while Continue keeps the workspace. Rows 41–42 cover an active drawing and still have a different purpose.

A live session can remember more than a reopened world. A visit, a test copy, an edit and a resume have different purposes. Keep the existing actions separate. The [repeat attempts](repeat.md) give no reason to add a new menu or a tutorial. They also give no evidence that every player recognises these differences.

The [inventory](inventory.md) lists conditional paths beyond these rows. A browser assertion on a saved object cannot establish the player's expectation. The [1,964 observations](observations.tsv) are grouped examples, including asynchronous transitions. They remain unverified until checked against a specific origin and exit. Device-only paths and first-time players still require the [field round](field.md).

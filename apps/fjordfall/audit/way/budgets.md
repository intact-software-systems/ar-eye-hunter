# Can I do it in one tap?

[Find Your Way targets](../../../../plans/active/fjordfall-find-your-way.md#interaction-budgets) · [Independent attempts](repeat.md) · [Atlas](README.md#navigation-atlas)

**All 13 sampled target categories met the target on both layouts.** A blank page accepted a stroke immediately, even with the starter choices still visible. Neither Start drawing nor Draw another required Draw mine. The discoverability of that shortcut remains an open question.

## Shortest routes verified

Each column counts activations after reaching the stated starting point. A range in a device column means two different starting states were exercised. This is a scripted check with known routes. It does not measure how long it takes to find the control.

| Starting state and action                                                             | Checked outcome                                    | Target | Phone | Tablet |
| ------------------------------------------------------------------------------------- | -------------------------------------------------- | -----: | ----: | -----: |
| Ordinary shore Play or 3D edit → Home                                                 | Opening menu with Continue                         |      1 |     1 |      1 |
| Fresh Home → Start drawing                                                            | First mark sticks                                  |      1 |     1 |      1 |
| Saved placement → Draw another                                                        | Blank paper accepts a new mark                     |      1 |     1 |      1 |
| Trout on paper → Make 3D                                                              | Shape, Paint, Parts and Moves appear               |      1 |     1 |      1 |
| Ready trout → Bring into my world                                                     | Placement preview with enabled Keep here           |      1 |     1 |      1 |
| Valid default spot → Keep here                                                        | Lives here and Saved, one object in export         |      1 |     1 |      1 |
| Selected creation → Edit creation, or Edit tools → Edit creation just after placement | Apply changes and Cancel for Creation 1            |    1–2 |   1–2 |    1–2 |
| Shore Play → Edit, or Build → Play                                                    | Object controls or live fish controls respectively |      1 |     1 |      1 |
| After Apply changes → Resume                                                          | Play with Follow fish and Become fish              |      1 |     1 |      1 |
| First pencil mark → Undo                                                              | Export returns to zero painted cells               |      1 |     1 |      1 |
| Home → My library with one saved creation                                             | Creation 1 and Draft · 1 object on the card        |    1–2 |     1 |      1 |
| Shape by touch → Cancel                                                               | Shape stays open with Shape by touch available     |      1 |     1 |      1 |
| Placement preview → More tools → Advanced                                             | Fine adjustments with X, Z, Height and Grid snap   |    1–2 |     2 |      2 |

## Proof that the paper works

| Moment            | WebKit phone                                                                                                                                                                                                                                                                                                                         | WebKit tablet                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Start drawing     | [Blank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-paper.jpg) → [first dot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-mark.jpg)   | [Blank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-paper.jpg) → [first dot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-mark.jpg)   |
| Placing the trout | [Preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-preview.jpg) → [saved](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-saved.jpg)  | [Preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-preview.jpg) → [saved](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-saved.jpg)  |
| Draw another      | [Blank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-another.jpg) → [new dot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/390-second.jpg) | [Blank](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-another.jpg) → [new dot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/budgets/820-second.jpg) |

The centre tap landed on the canvas at (195, 367) and (410, 561.5). The first export contained one painted cell and no objects. Undo returned the paper to zero painted cells. In a separate fresh session, the second paper export contained one painted cell and exactly one placed trout with 490 painted cells. This worked after inspecting the advanced controls and again on the direct placement path. The [offline four-drawing test](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) covers a longer sequence.

## Method and limits

One WebKit browser ran separate disposable touch contexts at 390 × 844 and 820 × 1180 in portrait, default text and motion, online, no account. The local production replay on port 8784 served game entry `index-B77paCRA.js`. Checks used visible controls, a 350 ms sampling pause after each action and extra waits for availability. No tested control required a scroll to reach its centre. No additional confirmation appeared. Creative taps, setting up the starter, inspecting outputs with Worlds → Export → Close and the sampling pauses are separate from navigation. No drawing gestures beyond the single test mark were required.

For the Resume check, Swim now → Return to shore → Edit fish → Apply changes established an existing walking viewpoint. Resume returned to that context. One initial setup tried Edit fish while steering. That control appears after returning to shore. The measured Resume transition starts after Apply changes. It does not include choosing what to change or recovering from the steering detour.

The [second challenge](repeat.md#attempts) captured whole tasks, including decisions and creative work. The four phone totals were 5, 10, 15 and 37 taps, the three tablet totals 12, 17 and 28. The two Creators each backtracked from starters. The Lost explorer drew a mark directly after Draw. There is no independent first-attempt distribution for every row, and no reliable per-row decision or elapsed-time distribution. This sample does not establish the cost of finding an older item in a large library, repairing an invalid placement, switching worlds or navigating with physical assistive controls.

## Simplicity replay

Chromium touch emulation at 390 × 844 and 820 × 1180 on the production build of `afa2f1eec` and again on [the integrated replay](simplicity/full.md). All 13 categories met their targets again. The table above preserves the earlier words and engines. Here is what changed on the current route.

- Make 3D revealed Shape, Paint, Parts and Powers. From there, Place preview took one tap. It offered Place here for the default spot. After saving, Draw another and Edit creation were each one direct tap in separate attempts.
- A mark took on the blank page after both Start drawing and Draw another. The first mark disappeared from export on Undo. The second drawing left Creation 1 in the exported world. My library from Home showed that name after one tap.
- Home from shore or editing, Edit world, Enter world, Resume play after applying a change and Cancel in Shape by touch each took one tap. More tools followed by Advanced exposed X in two taps.

The checks used four separate sessions per layout. The exports and their Close actions were measurement steps. The counts describe routes a tester already knows. See the [independent replay](simplicity/replay.md) for first attempts.

On the production build of 7ccf7338d, all four sessions per size passed again, covering all 13 budgets. The three [first-visit checks](../../../../tests/playwright/fjordfall/first-visit.spec.ts) passed in Chromium at 390 × 844. The initial response bodies totalled 1,954,062 gzip bytes, leaving 45,938 bytes below the 2,000,000 limit.

After both camera repairs at 5391f5e3a the same eight sessions passed, retaining all 13 budgets at both widths. All three first-visit checks passed on the production build `index-CM0ala4K.js` at 1,954,049 gzip bytes, 45,951 below the limit.

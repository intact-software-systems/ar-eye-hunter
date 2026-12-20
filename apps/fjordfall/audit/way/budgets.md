# Can I do it in one tap?

[Find Your Way targets](../../../../plans/active/fjordfall-find-your-way.md#interaction-budgets) · [Independent attempts](repeat.md) · [Atlas](README.md#navigation-atlas)

**All 13 sampled target categories met the target on both layouts.** A blank page accepted a stroke immediately, even with the starter choices still visible. Neither Start drawing nor Draw another required Draw mine. The discoverability of that shortcut remains an open question.

## Shortest routes verified

Each column counts activations after reaching the stated starting point. A range in a device column means two different starting states were exercised. This is a scripted check with known routes. It does not measure how long it takes to find the control.

| Starting state and action | Checked outcome | Target | Phone | Tablet |
| --- | --- | ---: | ---: | ---: |
| Ordinary shore Play or 3D edit → Home | Opening menu with Continue | 1 | 1 | 1 |
| Fresh Home → Start drawing | First mark sticks | 1 | 1 | 1 |
| Saved placement → Draw another | Blank paper accepts a new mark | 1 | 1 | 1 |
| Trout on paper → Make 3D | Shape, Paint, Parts and Moves appear | 1 | 1 | 1 |
| Ready trout → Bring into my world | Placement preview with enabled Keep here | 1 | 1 | 1 |
| Valid default spot → Keep here | Lives here and Saved, one object in export | 1 | 1 | 1 |
| Selected creation → Edit creation, or Edit tools → Edit creation just after placement | Apply changes and Cancel for Creation 1 | 1–2 | 1–2 | 1–2 |
| Shore Play → Edit, or Build → Play | Object controls or live fish controls respectively | 1 | 1 | 1 |
| After Apply changes → Resume | Play with Follow fish and Become fish | 1 | 1 | 1 |
| First pencil mark → Undo | Export returns to zero painted cells | 1 | 1 | 1 |
| Home → My library with one saved creation | Creation 1 and Draft · 1 object on the card | 1–2 | 1 | 1 |
| Shape by touch → Cancel | Shape stays open with Shape by touch available | 1 | 1 | 1 |
| Placement preview → More tools → Advanced | Fine adjustments with X, Z, Height and Grid snap | 1–2 | 2 | 2 |

## Proof that the paper works

| Moment | WebKit phone | WebKit tablet |
| --- | --- | --- |
| Start drawing | [Blank](budgets/390-paper.jpg) → [first dot](budgets/390-mark.jpg) | [Blank](budgets/820-paper.jpg) → [first dot](budgets/820-mark.jpg) |
| Placing the trout | [Preview](budgets/390-preview.jpg) → [saved](budgets/390-saved.jpg) | [Preview](budgets/820-preview.jpg) → [saved](budgets/820-saved.jpg) |
| Draw another | [Blank](budgets/390-another.jpg) → [new dot](budgets/390-second.jpg) | [Blank](budgets/820-another.jpg) → [new dot](budgets/820-second.jpg) |

The centre tap landed on the canvas at (195, 367) and (410, 561.5). The first export contained one painted cell and no objects. Undo returned the paper to zero painted cells. In a separate fresh session, the second paper export contained one painted cell and exactly one placed trout with 490 painted cells. This worked after inspecting the advanced controls and again on the direct placement path. The [offline four-drawing test](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) covers a longer sequence.

## Method and limits

One WebKit browser ran separate disposable touch contexts at 390 × 844 and 820 × 1180 in portrait, default text and motion, online, no account. The local production replay on port 8784 served game entry `index-B77paCRA.js`. Checks used visible controls, a 350 ms sampling pause after each action and extra waits for availability. No tested control required a scroll to reach its centre. No additional confirmation appeared. Creative taps, setting up the starter, inspecting outputs with Worlds → Export → Close and the sampling pauses are separate from navigation. No drawing gestures beyond the single test mark were required.

For the Resume check, Swim now → Return to shore → Edit fish → Apply changes established an existing walking viewpoint. Resume returned to that context. One initial setup tried Edit fish while steering. That control appears after returning to shore. The measured Resume transition starts after Apply changes. It does not include choosing what to change or recovering from the steering detour.

The [second challenge](repeat.md#attempts) captured whole tasks, including decisions and creative work. The four phone totals were 5, 10, 15 and 37 taps, the three tablet totals 12, 17 and 28. The two Creators each backtracked from starters. The Lost explorer drew a mark directly after Draw. There is no independent first-attempt distribution for every row, and no reliable per-row decision or elapsed-time distribution. This sample does not establish the cost of finding an older item in a large library, repairing an invalid placement, switching worlds or navigating with physical assistive controls.

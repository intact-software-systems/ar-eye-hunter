# The Quiet Interface

[Product plan](../../../../plans/active/fjordfall-the-quiet-interface.md) · [Decision FJ174](../../../../docs/decisions/fjordfall/fj174.md#fj174) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

## What the maker sees

| On the same 390 × 780 display | Before | After |
| --- | --- | --- |
| Place | ![Placement with tools open](before/390-06-place.jpg) | ![The world and the target](after/final-390-06-place.jpg) |
| Keep | ![Inspector covering the new creation](before/390-09-saved.jpg) | ![A quiet confirmation after choosing water](after/final-390-09-saved.jpg) |

## Decisions and evidence

| Phase | Result |
| --- | --- |
| 0 | [Baseline](before/README.md) reproduced a trout kept on dry land after Water. |
| 1 | [Visual language](style.md) gives the main action priority. |
| 2 | [Workshop and destinations](workshop.md) keep navigation in reach and maps, settings and help at the edge. |
| 3 | [Placement](placement.md) and [Shape](shape.md) reveal precise tools on request. Remember Advanced belongs to the chosen task on this device. |
| 4 | [Paper](paper.md) gives priority to the first stroke. [Sculpture](workshop.md#protecting-the-artwork) moves cosmetic choices away from the model. |
| 5 | [Water](water.md) requires a valid destination. [Arrival](arrival.md) keeps the creation within reach when starting Play. |
| 6 | [Actions](actions.md) and [exploration](explore.md) leave the player visible. |
| 7 | [Build](build.md) groups related tasks and machinery. [Personal spaces](personal.md) protect work and return focus. |
| 8 | [Guide](build.md) uses the current control names. [Keyboard checks](../../../../tests/playwright/fjordfall/quiet-keyboard.spec.ts) cover Tab, Escape, browser Back, larger text and reduced motion. |
| 9 | [Six-size comparison and whole journey](after/README.md) include shortfalls and the open first-time maker trial. |

## Verification notes

The production build and test type check passed. Six cold-start and offline
checks on desktop Chromium and phone WebKit passed. Both measured 1,968,213
gzip response bytes including offline installation, leaving 31,787 bytes
under the 2,000,000-byte budget.

A complete unit run identified nine failures in the swimming editor fixture.
It rendered a workshop without the device preferences provider. Supplying
the real provider uncovered the obsolete Actions label. The fixture now
opens Moves. The ten swimming checks passed with their original assertions.

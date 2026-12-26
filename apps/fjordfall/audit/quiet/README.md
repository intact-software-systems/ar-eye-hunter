# The Quiet Interface

[Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-quiet-interface.md) · [Decision FJ174](../../../../docs/decisions/fjordfall/fj174.md#fj174) · [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

## What the maker sees

| On the same 390 × 780 display | Before                                                                                                                                                                                           | After                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Place                         | [Placement with tools open](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/before/390-06-place.jpg)           | [The world and the target](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/after/final-390-06-place.jpg)                  |
| Keep                          | [Inspector covering the new creation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/before/390-09-saved.jpg) | [A quiet confirmation after choosing water](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/after/final-390-09-saved.jpg) |

## Decisions and evidence

| Phase | Result                                                                                                                                                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | [Baseline](before/README.md) reproduced a trout kept on dry land after Water.                                                                                                                       |
| 1     | [Visual language](style.md) gives the main action priority.                                                                                                                                         |
| 2     | [Workshop and destinations](workshop.md) keep navigation in reach and maps, settings and help at the edge.                                                                                          |
| 3     | [Placement](placement.md) and [Shape](shape.md) reveal precise tools on request. Remember Advanced belongs to the chosen task on this device.                                                       |
| 4     | [Paper](paper.md) gives priority to the first stroke. [Sculpture](workshop.md#protecting-the-artwork) moves cosmetic choices away from the model.                                                   |
| 5     | [Water](water.md) requires a valid destination. [Arrival](arrival.md) keeps the creation within reach when starting Play.                                                                           |
| 6     | [Actions](actions.md) and [exploration](explore.md) leave the player visible. [Rescue and Bridge](adventures.md) keep objectives clear of navigation.                                               |
| 7     | [Build](build.md) groups related tasks and machinery. [Personal spaces](personal.md) protect work and return focus.                                                                                 |
| 8     | [Guide](build.md) uses the current control names. [Keyboard checks](../../../../tests/playwright/fjordfall/quiet-keyboard.spec.ts) cover Tab, Escape, browser Back, larger text and reduced motion. |
| 9     | [Six-size comparison and whole journey](after/README.md) include shortfalls and the open first-time maker trial.                                                                                    |

The [twelve-step replay](journey.md) counts taps, hidden controls and
available space at each step. The [phone flight comparison](flight.md)
shows how a landscape screen can keep movement and the destination
in view together.

## Verification notes

After the flight, swimming, history and adventure changes, the latest
production build measured **1,969,052 gzip response bytes** including
offline installation. All ten cold-start and offline checks passed.
Both browsers left 30,948 bytes under the budget. The home prompt now
looks up the three unsaved messages separately so a save error takes
priority over location text. Two reviewers checked all four save states.

### Earlier builds

The production build and test type check passed. Six cold-start and offline
checks on desktop Chromium and phone WebKit passed. Both measured 1,968,213
gzip response bytes including offline installation, leaving 31,787 bytes
under the 2,000,000-byte budget.

A complete unit run identified nine failures in the swimming editor fixture.
It rendered a workshop without the device preferences provider. Supplying
the real provider uncovered the obsolete Actions label. The fixture now
opens Moves. The ten swimming checks passed with their original assertions.

## Final local replay

- All 2,661 Fjordfall tests passed in 341 files. The repository style
  scan completed with non-blocking warnings. Test type checking found no
  errors. The production build retained the existing large chunk warning.
- All 50 Quiet Interface, water and Draw. Play. Repeat. checks passed
  together on touch Chromium and phone WebKit. The separate six-size
  inventory passed all twelve water and land runs. Independent reviewers
  checked the change against the original complaints and reviewed the
  code again after corrections.
- The older workshop suite initially failed nine cases. The updated
  steps distinguish Preview from Saved, open Advanced before checking
  hidden block edits and exercise Undo after making a change. All eleven
  affected cases passed together. The other fifteen passed initially.
  Importing a lake already opens paper. Removing the extra trip through
  Create restored all nine lake journeys.
- In twelve live room checks a spectator once saw a send error. The same
  permission test passed in isolation without changing its denial
  assertion. Four final room checks passed together, including promotion,
  spectator refusal, saving a local copy and the pen marker. The keyboard
  test waits for Settings and checks natural focus on Close before Tab.
  The phone check samples the same flank relative to the canvas and
  requires the original 13 px marker span. No transport change was made.

These are targeted browser runs. They do not establish that every browser
combination or the remote release gate passed.

## Release follow-up

The [release style check](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/50568426488/job/156036178648)
reported 168 findings across PR #1181. After simplifying Back and launch,
the device preference reader also rejects an unsupported paper preference.
The comparison against the start of this initiative still found one new
problem. A separate colour strip increased the drawing directory from 40
to 41 files. Swatches is its only caller, so the strip and its scroll
behaviour now live beside Swatches. The earlier directory size is restored.

The rebuilt app passed all 2,662 unit tests and 16 focused browser checks
covering paper, colour paging and Mirror. All ten first-visit and offline
checks passed. Desktop Chromium and phone WebKit each measured 1,968,123
gzip response bytes including offline installation, 31,877 below budget.
The player trial remains open.

# Where did the route end?

[Navigation Atlas](README.md#navigation-atlas) · [Baseline counts and method](sweep.md) · [Reviewed routes](replay.md) · [Remaining device checks](field.md)

## What did we observe in each area?

Group the [observed rows](observations.tsv) by project and the [main subject](owners.tsv) of the example in column seven. For example, a placement step within an adventure can be filed under Adventures. Each group is counted once, regardless of how often a transition happened. These are sampled changes of label. Multiple names can refer to the same underlying screen. Controls that do not change the label are outside this count.

| Main subject | WebKit phone groups | Chromium tablet groups | Representative verification |
| --- | ---: | ---: | --- |
| Arrival | 157 | 158 | [Home, nested Design, explicit entry and Back](history.md) |
| Making | 130 | 140 | [Tray, Cancel and resizing](fit.md), [paper, layers and offline edits](../../../../tests/playwright/fjordfall/workshop-recovery.spec.ts) |
| Bringing to life | 161 | 173 | [Suggestion versus launch](movement.md), [teaching a trick](../../../../tests/playwright/fjordfall/companion-tricks.spec.ts) |
| Placement | 66 | 70 | [Fish, bird, house, Undo and a fourth drawing](../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts) |
| Playing | 109 | 122 | [Steering versus approaching](travel.md), [camera and exit](../../../../tests/playwright/fjordfall/context-actions.spec.ts) |
| Adventures | 63 | 68 | [Leave and resume](../../../../tests/playwright/fjordfall/adventure-return.spec.ts), [rotated Rescue](repeat.md) |
| Building | 124 | 131 | [Moving assembly](fit.md), [two drawings and a hinge](../../../../tests/playwright/fjordfall/inventions.spec.ts) |
| Personal work | 51 | 58 | [Visit, review, try and return](library.md), [gallery](pair.md) |
| Shared worlds | 35 | 35 | [Owner choices and cancellation](../../../../tests/playwright/fjordfall/invitation.spec.ts). Live rooms require separate clients. |
| System states | 55 | 58 | [Retry and offline selection](recovery.md), [interrupted work](history.md) |
| Total | 951 | 1,013 | The [44 comparisons](replay.md) have a different unit. Do not add these totals together. |

## Four labels without another recorded step

For each project, compare the set of destinations with the set of 77 starting labels. The same four labels had no outgoing observation. None is sufficient evidence of a trap.

- **Ferry actions** and **the 48-character name followed by actions** belong to the same [context menu](../../../../tests/playwright/fjordfall/context-actions.spec.ts). In the first example Customise action → Use original restored Drive Ferry. In the second, choosing Drive exposed Exit even at 320 pixels. Escape is checked from the ordinary name. Keep the long label as its own layout risk.
- **Invite Pip** has a [tested choice](../../../../tests/playwright/fjordfall/little-village.spec.ts). Meet at Café table returns to Quick build. The [dismissal replay](history.md#browser-back-during-play) exposed and corrected a browser Back failure here and in the long-name menu. Exiting without inviting left the destination unset.
- **Unknown** groups five phone routes and one tablet route sampled before a recognisable screen appeared. The [follow-up](#after-the-next-render) found a destination for all six.

## After the next render

Ten journeys on b3d04d851f covered six actions on both WebKit phone and Chromium tablet. The chooser and quick blank world shared one journey. These replays identify the destinations. They cannot reveal the exact frame missed by the earlier sampler. The original observations remain unchanged.

| Action | Destination and verification | Phone | Tablet |
| --- | --- | --- | --- |
| Play from Home | Choose world opened on the same page. Choosing Blank world worked. | [Chooser](arrivals/phone-chooser.jpg) | [Chooser](arrivals/tablet-chooser.jpg) |
| Blank world from the chooser | Draw opened. The export named Blank world and the chooser could be reopened via Home. | [Paper](arrivals/phone-blank.jpg) | [Paper](arrivals/tablet-blank.jpg) |
| Create world after choosing Snow in Design | Draw opened with Snow in the export. Build led to the Play menu. | [Designed](arrivals/phone-created.jpg) | [Designed](arrivals/tablet-created.jpg) |
| New world after editing Mouse’s world | The export had a different world ID and no residents. Try the trout enabled Make 3D. | [New](arrivals/phone-new.jpg) | [New](arrivals/tablet-new.jpg) |
| Import world | Build opened with Sky. Sky and Sea survived reload. | [Import](arrivals/phone-import.jpg) | [Import](arrivals/tablet-import.jpg) |
| Resume 1 offline | Place Creation 1 opened. The turn survived placement and another resume recovered the second sketch. | [Resume](arrivals/phone-resume.jpg) | [Resume](arrivals/tablet-resume.jpg) |

## What protects the drawing?

| Risk | Evidence | Limit |
| --- | --- | --- |
| Repeated input | [Keep here twice](../../../../tests/playwright/fjordfall/keep-launch.spec.ts) exports one fish. [Two fingers](../../../../tests/playwright/fjordfall/touch.spec.ts) pan the preview without placing it. [Back while saving](history.md) waits. | Synthetic input cannot reproduce every palm contact, edge swipe or operating system interruption. |
| Interruption | [Resizing during a stroke](../../../../tests/playwright/fjordfall/sculpt.spec.ts), [reopening an interrupted swim](../../../../tests/playwright/fjordfall/interrupted-swim.spec.ts) and [offline recovery](../../../../tests/playwright/fjordfall/offline.spec.ts) exercise distinct states. | Background suspension during storage and mobile browser eviction require hardware. |
| Storage or permissions | [Workspace quota](../../../../packages/tests/fjordfall/world/workspaces.test.ts) preserves the last good draft. [Export, damaged files and late imports](../../../../tests/playwright/fjordfall/world-file-recovery.spec.ts) exercise a safe return. [Denied full screen](../../../../tests/playwright/fjordfall/fullscreen.spec.ts) keeps settings usable. | Injected errors cannot establish available disk space or native picker behaviour. |
| Accessibility | [Enlarged text, keyboard focus and reduced motion](../../../../tests/playwright/fjordfall/quiet-keyboard.spec.ts), [handedness and hit areas](fit.md) cover known paths. | VoiceOver reading order, software keyboard, split view with physical keyboard, safe areas and true system font scaling need devices. |
| Privacy | [Two-client tests](../../../../tests/playwright/fjordfall/multiplayer.spec.ts) distinguish watching, offering edits, accepting a copy and leaving. [Another tab](../../../../tests/playwright/fjordfall/companion-choice.spec.ts) cannot overwrite an updated friend. | Joining a real expired invitation and reconnecting through a physical network change are still unverified. |

Each example is evidence for its own outcome. There is no reliable denominator for all possible application states. The baseline included six excluded project cases and ten failures. Retain [the first failures](sweep.md) even where later checks passed. A labelled route remains unverified in the event browser until its context is reviewed.

## After the host leaves

We used the local Fjordfall test server and disposable accounts. A host shared the default invitation and left. In a separate 390 × 844 touch context, a guest drew a trout, waited for Saved, exported the world and tried to join with the old invitation. The guest saw an alert. Make 3D was still available and the world export was identical. This exercises a departed host, distinct from a timed expiry. We did not retain the invitation, account details or screenshots of the form.

The separate server suite passed 37 of 41 checks on the first run. Rejoining during edits, workshop approval, a shared gate and the guest dialog each missed a visibility expectation. All four passed when run again in isolation. The rerun does not eliminate the risk of a timing issue. We left the platform unchanged.

## Checking the updated Atlas

The later Play checks added two menu dismissals and two steps back from a private trial. This brings the current view to 25 phone entries and 24 tablet entries. Each entry represents the specific replay described.

The first 21 [current entries](current-routes.ts) covered seven Arrival, five Personal work, three Playing, two Placement, two Building, one System states and one Adventures route. Twenty apply to both projects. Hold Gas was checked on phone only. These entries are a selected set with return evidence. The two baseline projects still contain 951 and 1,013 early samples. Their status stays unverified even where a current replay has a similar label.

Before integration the Atlas could not find Try a copy or Play from start. It had no filter by area. Nine WebKit checks passed for the separate views, area counts, device changes, search, reset, following and returning, and unavailable or malformed data. An independent review found the native selectors measured 23 pixels tall. Explicit height brought them to 44 pixels. Four checks on 320 and 820 pixel layouts confirmed touch navigation, readable actions, working comparison images and table fit.

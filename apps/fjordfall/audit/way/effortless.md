# Effortless Play · First encounters and wrong turns

[Plan and scoring rules](../../../../plans/active/fjordfall-find-your-way-effortless-play.md) · [Navigation Atlas](README.md#navigation-atlas) · [Draft PR](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

## Baseline e9ccab525d

Frozen production build. Fresh agents received a goal and a screenshot driver with no routes or source. Separate disposable browser contexts. Phone WebKit 390 × 844 and tablet Chromium 820 × 1180 in portrait, normal text and motion, connected locally except offline tasks. Touch taps, mouse drags and holds, key input and coordinate-targeted scrolls. These are agent observations. No children or physical devices participated. Predictions were recorded alongside commands so total times include that overhead. Active thinking, art time, tool delay and initial load cannot be separated. The five-second active target is unknown.

### Stop the missing placement first

The phone player drew a fish, chose Keep here and went Home during [Saving copy](effortless/impatientp-6.jpg). The next tap aimed for Create and hit [New world](effortless/turn-phone-held.jpg). After [opening](effortless/impatientp-7.jpg), the player drew a triangle. Both worlds had zero residents in browser storage. The original fish survived as 490 occupied cells on paper. The second world held the new 70-cell drawing. No false saved message observed.

We held the local world write lock and repeated the sequence on both layouts. Staying at Home preserved one resident twice. Choosing New world before releasing the lock left zero residents twice. [Tablet Home](effortless/turn-tablet-held.jpg) also offered the switch. A retry with Draw new preserved the placement. This isolates switching while the editable copy is being archived. Keep Home available. Protect the pending action at the shared world-switch decision and show its progress at Home. A warning on just one button would leave other callers exposed.

### One page, three subjects

Both creators independently put everything on one sheet. Compare [phone paper](effortless/createp-4.jpg) and [tablet paper](effortless/createt-4.jpg) with [phone model](effortless/createp-6.jpg) and [tablet model](effortless/createt-6.jpg). They tried to separate the subjects or drew them again. Neither reached exactly three residents. Make the one-picture rule visible on blank paper and keep Draw another prominent when a resident is safe. Automatic splitting could separate the eyes or wheels of one creation.

### Wrong Turn Atlas additions

| Caller and action | Observed result and exit | Save evidence | Owner and probe |
| --- | --- | --- | --- |
| 3D → [placement](effortless/turn-phone-preview.jpg) → [Worlds](effortless/turn-phone-worlds.jpg) | Browser Back recovered Keep here. Rotate to 568 × 320 and [Cancel](effortless/turn-phone-cancel.jpg) returned to 3D. | Export had zero objects on both layouts. | Placement and Worlds, temporary touch replay |
| Swim now → Edit world → export → Close → Play × 3 | Expected Resume. Enter world returned alongside the fish with Become fish each time. Dive was absent. | World exports identical before and after on both layouts. | Play returns, temporary mode replay. Investigate control separately from identity. |
| Placement → Home → New world | Switch accepted while pending. Home alone was safe. | Missing resident, both layouts. | [Placement regression](../../../../tests/playwright/fjordfall/placement-back.spec.ts) |

Regression context on the same build across both layouts included 266 passing journey, workshop, placement, Home, travel, library, recovery and touch cases, ten more input cases and eight drag and competing-tab checks. The initial mode probe failed twice on its assumption about Resume. Observing the actual offered action yielded the four placement and mode observations above. Passing a scripted path does not establish discovery.

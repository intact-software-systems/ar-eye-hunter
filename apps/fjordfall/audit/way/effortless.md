# Effortless Play · First encounters and wrong turns

[Plan and scoring rules](../../../../plans/active/fjordfall-find-your-way-effortless-play.md) · [Navigation Atlas](README.md#navigation-atlas) · [Draft PR](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)

## Baseline e9ccab525d

Frozen production build. Fresh agents received a goal and a screenshot driver with no routes or source. Separate disposable browser contexts. Phone WebKit 390 × 844 and tablet Chromium 820 × 1180 in portrait, normal text and motion, connected locally except offline tasks. Touch taps, mouse drags and holds, key input and coordinate-targeted scrolls. These are agent observations. No children or physical devices participated. Predictions were prompted alongside commands so total times include that overhead. Active thinking, art time, tool delay and initial load cannot be separated. The five-second active target is unknown.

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

### Early repair from 0B · 2C, 3C and 6B

One pending archive now participates in the world's switch check. The release that owns it can finish. Home and Continue remain available. Compare the same held action on [phone](effortless/saving-phone-0.jpg) and [tablet](effortless/saving-tablet-0.jpg). Continue shows Saving while the copy is pending. The paper thumbnail describes the last stored drawing.

The new Home test first failed on both layouts. Removing the owner's check in isolation let the [studio test](../../../../packages/tests/fjordfall/world/studio.test.ts) change worlds even with the visible guard. Both protections matter. The implementation passed 26 placement browser checks and 146 focused unit cases. A separate touch replay rotated each layout through 320 × 568, [568 × 320](effortless/saving-phone-568.jpg) and [507 × 900](effortless/saving-tablet-507.jpg), used Continue during the hold and verified exactly one resident in storage on release in both engines. The guard protects intent while a write is in flight. We still need to resolve the moving target on Home.

## No Instructions · first attempts

Separate original and current work. Both return tasks used a simulated previous visit with two fish made in sequence. The first was plain, the second had a modified flank. There was no real overnight interval or unique date cue. This setup can show whether a player identifies and changes one fish, but cannot prove recognition from yesterday. Collectors got the same pair both named Ripple. No outside help. In-game clues and reversals are included below.

| Task | WebKit phone | Chromium tablet |
| --- | --- | --- |
| Creator | **Partial.** Parts still showed the whole sheet. Swim offered another world. Walked the fish, flew the bird, drove the house, backed off after hitting a barrier. Offline reopen showed four residents and a 27-cell diamond. | **Partial.** Flew the group. Tried the river, got Archipelago. Made another fish by mistake, cancelled and drew again. Flew the gull and fish, walked the house. Offline reopen showed five residents and a 37-cell sun. |
| Explorer | **Success.** Typed Start on map. Overshot Cabin, shore took the player farther away. Used flight, dragged the camera, missed Ascend, became the fish and returned home. Start reported arrival at 13,28 near 12,27. | **Success.** Also pinned Start. Shore changed 7 m to 20 m away. Flew within 2 m. Returned to avatar, then fish and home. Pin confirmed arrival. Same saved subject on both layouts. |
| Inventor | **Success.** Undid stray line. Combine showed presets, followed inline hint to save house. Missed Create after Home changed. Drew shield, attached house with Hinge. Interact tilted it. | **Success.** Placed rotor, drew tower and corrected a fill with Undo. Combine offered the rotor. Attached hinge, tested tilt. Both sessions retained a library original and a separate editable draft with one part. |
| Returning Artist | **Partial.** [Edit a copy refused](effortless/returnp-4.jpg). Continue, select and edit worked. Five key presses failed to set the expected brush. Applied three purple strokes. Only the first resident's sketch changed. Controlled that fish. | **Partial.** Same refusal on the second card. Opened On paper. Six key presses looking for fill, Tide made silver instead of blue. Try it moved the explorer. Camera recovered the cropped view. Neither resident changed in storage. |
| Collector | **Blocked**, then **success on replacement run**. WebKit scrolling failed in the driver after one tap at 15.915 s (last frame 16.806 s, failure time unknown). New participant with coordinate scrolling tried the second copy, Back restored the scroll, visited first. Identity relied on position. | **Success.** Tried upper copy, steered, returned and visited lower fish by stripe. In both completed runs both library originals and the residents matched starting data. |
| Mistake Maker | **Success.** Ellipse, Undo, Pencil and new highlight. Two layers preserved. | **Success with correction.** Magic expected effects, got dragon. Previewed submarine then cancelled. Ellipse shifted palette, giving [purple](effortless/mistaket-5.jpg). Undid and drew blue. Two layers retained, base still 490 cells. |
| Impatient | **Failed.** Lost placement as described above. | **Partial.** Retried Create during the 18 s delay with no progress visible on Home. Continue showed Saved. Draw another worked. One triangle and 44 cells of new work. |
| Adventurer | **Partial.** Home at 0/3, rotated and continued. Sideways car drove through two goals on one Gas hold. Second hold won. Exit unobserved. | **Partial.** Home at 2/3 after driving, rotation and Continue retained 2/3. Drove to 3/3. Exit unobserved. |
| Minimal Reader | **Success.** Drew bird. Read Wake up, Play now, Fly and Return home. Play now opened choices. Flew and returned. | **Success.** Filled plane. Waves needed Fly text. Expected instant flight. Held arrow, rose above bridge, returned using text. |
| Offline | **Success.** Expected library search. Continue showed the house directly. Added door. Independent offline replay of saved state found 140 cells. | **Success.** Triangle, reopen, Continue, walls. Second offline reopen showed house. Independent replay found 109 cells. |

### Counts and elapsed seconds

Each cell gives taps / drags / holds / scrolls, then command groups with predictions, then first input after the starting frame → total seconds from ready to the final capture, including tool delay. Groups can include multiple decisions. First action opened the expected start for each task, including library, map, tool or paper. One recorded run per task and layout makes every individual observation both median and worst. Reopens and rotation are described above. The blocked scroll attempt is separate.

| Task | Phone | Tablet |
| --- | --- | --- |
| create | 38/10/5/0 · 29 · 10.666 → 230.552 | 55/9/5/0 · 29 · 12.739 → 286.799 |
| explore | 14/2/6/0 · 15 · 11.44 → 128.647 | 14/0/4/0 · 13 · 9.557 → 110.059 |
| invent | 25/3/0/0 · 15 · 12.558 → 136.479 | 26/2/0/0 · 12 · 12.6 → 121.318 |
| return | 14/4/0/1 · 15 · 18.612 → 128.297 | 12/1/0/0 · 12 · 16.18 → 95.551 |
| collect | 4/0/0/2 · 5 · 11.951 → 36.413 | 4/1/0/0 · 5 · 15.544 → 45.673 |
| mistake | 3/2/0/0 · 4 · 12.88 → 31.226 | 7/2/0/0 · 5 · 10.64 → 48.949 |
| adventure | 4/0/2/0 · 7 · 13.227 → 60.591 | 4/0/2/0 · 7 · 13.977 → 62.127 |
| impatient | 9/2/0/0 · 10 · 10.728 → 77.846 | 10/2/0/0 · 9 · 12.842 → 77.619 |
| minimal | 5/1/1/0 · 7 · 11.45 → 52.716 | 7/1/1/0 · 7 · 11.83 → 74.344 |
| offline | 2/2/0/0 · 5 · 6.672 → 36.551 | 2/2/0/0 · 6 · 9.545 → 52.465 |

Including the capable replacement, six of ten goals succeeded per layout. Three partials and one failure on phone, four partials on tablet. With the original blocked collector run the phone first-attempt result is five of ten. No coached completions. Across ten completed attempts per layout, elapsed median and maximum were 69.219 and 230.552 seconds on phone, 75.982 and 286.799 on tablet. Both worst cases were Creator. Compare the time spent making art separately in future human observations.

### Independent Wrong Turn runs

These are deliberate, scripted detours. They use the same portrait engines and normal settings as the discovery runs unless specified. Route times and decision counts are unknown unless stated. Retain partial scores for missing comparisons.

1. **Partial evidence.** 22/22 baseline checks. Animate → Swim → Escape restored choices. Back from Float and Stay still focused the choice. Cancel after resetting flight returned to Bring to life. A parked 90° preview survived offline. From placement, Escape, browser Back and Back one stage each unwound Advanced → More tools → 3D one layer at a time. Worlds settings also checked at 1366 × 768, water at 320 × 568. Mouse, keyboard and history. Full pose and tool equality across all callers remains unmeasured.
2. **Safe.** 18 existing checks and four new baseline probes. A 60 px drag and two centre taps left the trout adjustable. Rotate then tap Keep here twice at the same coordinates. Saved, Move again and Undo placement appeared. Reloaded export had one resident turned once with original grid. Save creation → Edit a copy while occupied refused replacement. One Close returned to 3D. World and library exports unchanged. The refusal still leaves a player searching for how to finish.
3. **Failed during saving.** See the held comparison. On the first repaired build, 14 independent checks passed. Two additional touch replays from the trout preview via Home → My library → Close → Continue took four taps, no scroll or help. Focus returned to My library. The full world export and workspace including pending model matched before and after. Keep here then produced one resident. Review exposed another way to interrupt saving. With More tools open, Keep here → Draw bypassed the Home protection. Both layouts left a pending draft and zero residents on release. Reopen the repair.

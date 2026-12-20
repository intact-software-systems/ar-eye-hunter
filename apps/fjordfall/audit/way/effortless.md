# Effortless Play · First encounters and wrong turns

[Anything, Anywhere baseline](../anywhere/baseline.md) extends these observations to movement changes, precise placement and later edits.

[Fresh repeat attempts, including misses and recoveries](repeat-play.md)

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
4. **Safe.** Six existing checks and four additional interrupted writes with reduced motion. Worlds → rename while holding the write lock → close. Reopen matched the whole prior export. Offline Moonrise rename → forced failure → Retry failed again. Other tab saved Sunrise. Reconnect → Retry showed [Conflict](effortless/phone-conflict.jpg). Worlds → Export then reload recovered Sunrise. The rescued local export matched Moonrise and both differed from the starting file only in name. Two retries, two recovery clicks and reload. This tested precommit interruption.
5. **Failed during rotation.** Holding Gas over rotation still advanced Rescue. Moving a held brush across the rotated canvas drew a stray line. Undo restored the trout. Home → Continue at 2/3 then Gas → victory → Edit → Saved and reload preserved a full export. Three Play/Edit loops still offered Become fish. These tests cover the exit that blind attempts missed.
   Rotation replay without OS pointer cancellation reproduced both failures at 320 × 568, 568 × 320, 600 × 1000, 820 × 1180 and 390 × 844 in both engines. Chromium used injected touches, WebKit mouse holds. Every Gas hold still showed 22 km/h after 1.25 s. Every Pencil move added an unintended mark. Compare [turned paper](effortless/turned.png) and [released stroke](effortless/released.png).
6. **Sampled exits safe.** 22 baseline checks. Repeated Escape and browser Back unwound the active layer and restored trial and library focus. Two scenarios resized to small screens. Keep the [extra step after reload](history.md#counting-the-extra-step) separate from a same-session dismissal.
7. **Storage safe.** Ten targeted cases and two separate paired runs. Release fish in Archipelago → Edit fish → Apply changes → Move again → Water → Next water spot → Keep here. Same IDs, first resident moved from (13.5, 27.5) to (13.5, 25.5). Resume play → Edit world, then New world → Home → Open Archipelago both matched the complete moved export. [Phone](effortless/phone-resume.jpg) and [tablet](effortless/tablet-resume.jpg) after Resume. Visibility is a separate question.

### What changed after review

- With More tools open, Draw during Keep here reproduced zero residents twice. The owning mode transition failed directly for Draw, Create and Play. While an archive has a pending placement, these mode changes now wait. Cancel remains a deliberate way to recover the draft. The world suite passed 390 cases. The browser guard and Home target tests passed six cases together.
- The first phone Create centre landed on New world after saving. Compare [first Home](effortless/first-home.jpg) and [return](effortless/turn-phone-held.jpg). The new hit test failed on phone and passed on tablet. Reserving room for recent projects keeps Create and Play under the finger on [first visit](effortless/390-start.jpg) and [return](effortless/390-return.jpg). No overflow on seven sampled sizes including [320 portrait](effortless/320-return.jpg) and [568 landscape](effortless/568-return.jpg). This also keeps the background lake visible on first visit.

## Decision review · 1A

Use the [screen-by-screen intent review](intent.md) alongside the [44 baseline routes](replay.md), [later returns](current-routes.ts) and [conditional surfaces](inventory.md). These are the intended priorities for the [ten families](coverage.md). A table entry describes a decision, not proof of every variation.

| Subject and screen | First choice | Different consequence to keep explicit | Safe exit |
| --- | --- | --- | --- |
| Arrival, clean Home or returning work | Create or Play on first visit, Continue for active work | New world changes destination. A recent picture can take you to an object instead of the current tool. | Close settings, guide or world chooser one level to its launcher |
| Making, empty paper and layers | Draw immediately, then Make 3D | Trace uses a guide. A starter puts marks on the page. Each page moves together. | Undo a stroke, Close tools, Home for a break |
| Making, model and sculpt | Turn the object, select a shape or part to edit | Painting changes a face, orbit changes the view. Extra precision belongs with the selected tool. | Cancel preview → same tray, Back → paper |
| Movement, transformations and companions | Choose how it moves or who follows | Trying a movement does not keep it. Teaching a trick changes the companion. A home is its return destination. | Back to the choice, then the model |
| Placement and moving | Aim at the named surface, Keep here once | Rotate adjusts the preview. Move changes one resident. A copy adds another. | Cancel to caller. After success offer Play or Draw another with Undo nearby. |
| Play, controls and explorer | Steer the current subject or use the nearby action | Visit flies a bird or arrives alongside a swimmer. Follow tracks and Become steers. Wardrobe and camera change presentation. | Release ends input, Close returns to play, Home pauses |
| Adventures and custom games | Drive or act on the next objective | Restart resets progress. Keep changes the world. Winning ends the mission. | Continue resumes a live break. Edit or return leaves the mission. |
| Terrain, scenery, assembly and rules | Pick the subject and preview its position or joint | Attach changes the model. Testing a motor, delivery line or rule runs a trial. | Cancel the part or leave the trial, Undo an applied edit |
| Library, collections, stories and album | Recognise the picture and visit it or place an unused copy | Edit world opens the scene. Edit creation targets a resident. Edit a copy leaves that resident unchanged. Versions, gifts and file export have different destinations. | Back from trial to same card, Close to caller. Confirm deletion separately. |
| Shared world, host, guest and invitations | Identify who can edit and where the change goes | Joining, leaving, reconnecting, publishing and making a private copy change different things. | Dismiss invitation, confirm consequential departure, recover private work |
| Busy, failed, unavailable and offline | Wait for the current write or retry the failed one | Conflicts require rescuing edits before reload. Stored work differs from a live session. | Keep a path to the affected work and export before replacement |

Resolve reproducible damage before reducing choices. Start at the two earliest missteps, missing the Create target and treating a single sheet as three independent creations. Keep access to specialist tools and verify displaced actions from their real callers.

## Second look · controlled variations

### 4B · A moved fish can be out of view

Eight checks covered the first four Next water spot destinations on both layouts. Each step moved the trout two metres farther left after the first change of depth. Identity and the full saved world after returning matched the post-move copy in every case. Visibility was partial at the third spot. At the fourth (7.5, 25.5), compare [phone Resume](effortless/phone4-resume.jpg) and [tablet Resume](effortless/tablet4-resume.jpg). The phone showed no fish. The tablet showed a tail behind the controls. One Follow fish tap recovered the entire subject on [phone](effortless/phone4-follow.jpg) and [tablet](effortless/tablet4-follow.jpg) with the same export. Make that existing camera action easier to recognise. Keep steering a separate choice.

### 4C · What counts as releasing a held control

After simulated rotation, Gas reached 22 km/h and the next pointer move painted a diagonal. Cancelling a pending stroke and clearing input fixed the initial cases. Six browser checks, ten touch replays and sixteen neighbouring checks passed. Review went further. Keeping a finger down on the stick after the speed reached zero, then moving without a fresh press, accelerated to 21 km/h in both engines. This reopened the fix. The stale gesture must also end.

### 2D · First view of a new resident

[Before](budgets/390-saved.jpg) · [After](effortless/arrival-390.jpg) · [Short landscape](effortless/arrival-568.jpg)

Keep Play in its usual place and give Draw another a full label with equal colour emphasis. Back, Guide, Move again and Undo placement remain immediate. Edit tools restores the editor tabs including Draw for the current page, Create 3D and Build. The confirmation test failed on both layouts before folding the tabs. The first rerun exposed two different Draw controls after expanding. Scoping to navigation verified the mode tabs on both layouts, six checks passed. Update old direct routes explicitly. Do not hide the extra action in test helpers.

Eight journeys used the old direct tab. They failed on both touch layouts. After changing the journey to Edit tools → Draw in navigation, all eight passed on desktop, phone and tablet. The boathouse test initially opened the tools too early. Moving that step after placement restored its original assertion. All fish, bird, house and fourth-picture runs passed, including compact rotation and offline recovery. The [confirmation test](../../../../tests/playwright/fjordfall/quiet-arrival.spec.ts) checks both the simplified state and restored controls.

### 2A · One picture on paper

[Original sheet](effortless/old-paper.jpg) · [Phone](effortless/first-paper.png) · [Tablet](effortless/tablet-paper.png) · [Short landscape](effortless/landscape-paper-568.png)

One page moves together. Say so before the first mark. Draw straight on the grid. The focus shortcut hides the optional choices. Try the trout stays one tap away. Ideas opens the existing starters including Trace this, replacing separate Trace one and More starters. After drawing begins, find Ideas under More tools → Drawing options. The previous guide routes were corrected after review.

Both new [paper checks](../../../../tests/playwright/fjordfall/first-mark.spec.ts) initially failed. The final production build passed 38 focused browser checks across both layouts and 391 drawing unit tests. In short landscape the compact cue occupies the top 24 pixels of a 224-pixel square until drawing starts. Strokes pass through it. Full-size paper remained clear. A fresh Creator run still needs to show whether players take the cue.

## Closing the held input and camera findings

### 4C · Release the gesture itself

The stick and camera owned pointer capture even after speed dropped to zero. Movement before lifting the same finger could steer or turn the view again. The input owner now ends both drags during reset and recentres the stick. The [permanent tests](../../../../tests/playwright/fjordfall/rotation.spec.ts) cover held mouse input on touch-enabled contexts. The four new checks failed before repair and passed afterwards. All 24 rotation and neighbouring layout checks passed with 13 controller and speed tests.

| Move the held pointer again after rotation | Stick before and after | Camera before and after |
| --- | --- | --- |
| WebKit, phone layout, mouse drag | [21 km/h](effortless/phone-stick-before.jpg) → [0 km/h](effortless/phone-stick-after.jpg) | [Lost framing](effortless/phone-camera-before.jpg) → [Held view](effortless/phone-camera-after.jpg) |
| Chromium, tablet layout, injected touch | [21 km/h](effortless/tablet-stick-before.jpg) → [0 km/h](effortless/tablet-stick-after.jpg) | [Lost framing](effortless/tablet-camera-before.jpg) → [Held view](effortless/tablet-camera-after.jpg) |

### 4B · Make the camera choice stand out

Follow fish now uses a camera symbol and the primary colour when standing beside a swimmer. [Phone](effortless/phone-find-fish.png) · [Tablet](effortless/tablet-find-fish.png). The first visual review caught an inherited dark button background that reduced contrast to 1.15 to 1. Both layouts failed the added contrast check. Reusing the primary background treatment passed the 4.5 to 1 threshold. All ten [visit checks](../../../../tests/playwright/fjordfall/visit-creation.spec.ts) passed. Rounded map coordinates matched on Resume, Follow framed the whole fish and exposed Feed fish, Become fish remained separate and the export matched. Discoverability still needs the second round.

### 7A · Stable colour choices

The layered drawing trial aimed for blue and selected purple after switching to Ellipse. A regression replay clicked the old blue centre at 820 × 1180. It failed in both engines. On wider layouts the material selector now gives the width selector space when needed, keeping the [Pencil palette](effortless/pencil-palette.png) aligned with the [Ellipse palette](effortless/ellipse-palette.png). No new control. Both coordinate tests and 24 neighbouring paper and tool cases passed. Compact layouts keep their existing paging and reachability checks.

## 2B · How do I fill a shape?

Both returning artists looked in the wrong place for a stroke. Compare [the old dropdown](effortless/old-paint.png) with direct paint choices on [phone](effortless/paint-tray.png) and [tablet](effortless/tablet-paint.png). Choose [Fill](effortless/fill.png) before a colour or surface. The selected stroke and guidance explain how to paint the model and turn it by dragging the background. Narrow 320 × 568 still requires a scroll for Try finishes.

Both first checks failed while Fill was buried in Stroke shape. Sixteen focused tests covered active selection, precision settings, Cancel, Undo and compact layout. A second review questioned whether one painted pixel would also pass. The [readback test](../../../../tests/playwright/fjordfall/workshop-paint.spec.ts) now checks all 126 front-face gold cells after one [violet fill](effortless/filled.png), Undo, Redo and placement. It passed on desktop, phone and tablet. Room restrictions are unchanged.

## 5A and 5C · What did that touch do?

The Rescue attempts held Gas and completed the quest. With a different vehicle, a trout driven directly from paper, the phone changed from 0 to [18 km/h](effortless/phone-driverheld.jpg) and [back to 0](effortless/phone-driverreleased.jpg). The tablet reached 19 km/h. Hold Gas remained visible. Keep it. The [rotation checks](#4c--release-the-gesture-itself) exercise stale input separately.

A ground companion learned [Ripple](effortless/phone-friendafter.jpg) and showed Hop 1/1. Rescue gave 3/3 and a win, whereas the workshop stayed open for free exploration. At the mill, [2 parts · On](effortless/old-mill.jpg) did not say which two. Show short, distinct names together in the existing hint when two actions switch different drawings. Retain counts for repeated names, pairs longer than 28 characters combined and larger groups. No changes to rule execution. Compare the [motor and waterwheel](effortless/phone-millafter.jpg) and [later rotation](effortless/phone-milllater.jpg).

Both initial [mill checks](../../../../tests/playwright/fjordfall/discovery-trails.spec.ts) failed on the generic label. The revised build passed 34 mechanism, trail and companion-trick checks plus six scripted captures across both layouts. Separate evidence from 94 successful placement, attachment, invention, adventure and companion checks includes land refusals, distant painted lakes, cancellation, undo, offline retry, two-finger interruption of a companion tap and escape from care. These show feedback and recovery. They cannot establish how a first-time player describes the result.

## 2C and 7B · A choice before a commitment

The phone Creator expected [Play now](effortless/wake-before.jpg) to start playing with all three drawings. It opened another choice. Wake up now offers **Choose how to play**. The next step says choosing a movement places a copy and leaves the paper intact. A failed write retains that explanation alongside the retry message.

| Wake up | Preview | Movement and destination |
| --- | --- | --- |
| Phone | [Reply](effortless/390-reply.png) | [Choose](effortless/390-choose.png) |
| Tablet | [Reply](effortless/820-reply.png) | [Choose](effortless/820-choose.png) |

Six initial checks caught Escape, browser Back or Change movement leaving the preview or losing focus. One dismissal now returns to Choose how to play. Back to drawing deliberately leaves the preview. The [Wake checks](../../../../tests/playwright/fjordfall/wake-arrival.spec.ts) exercise both exits. The first pass cleared 22 checks. Review added focus on the destination group and a check for the copy warning after failure. All 18 focused rechecks passed. Keeping the chooser separate lets players see the destination before committing.

## 5B · Which side and how many?

The [old wheels preview](effortless/wheels-before.png) clipped the reminder at 568 × 320. Keep Drive left the viewport at 480 × 320. Eight checks failed initially. The [revised preview](effortless/wheels-after.png) scrolls choices separately from the action. [Attach pair](effortless/paired.png) states the consequence. Choosing Front clears incompatible pairing and pose. The tests also check a blocked pair, selected joint, correction, Undo and Redo.

Review challenged a rejection at the end of that scroll. A test triggering the size limit showed [no visible warning](effortless/keep-red.png) in both engines. Keep the [explanation with Keep](effortless/keep-green.png). All ten [attachment checks](../../../../tests/playwright/fjordfall/attachment-fit.spec.ts) passed after the repair, including offline use. The wider assembly work exercised 149 unit checks. No change to saved joint geometry.

## 7C · Fitting the controls around the drawing

The 480 × 320 Object name field collapsed to 36 × 44. At 568 × 320 with simulated side insets of 40 pixels and a bottom inset of 20, it fell to 10 × 44. [Bring into my world covered Try it](effortless/fit-old.png). An enlarged font also pushed Wake off the edge and overprinted paper labels. The [six new checks](../../../../tests/playwright/fjordfall/workshop-fit.spec.ts) failed on the baseline in WebKit and Chromium.

Keep space for the name, let [paint strokes](effortless/fit-new.png) and [paper tools](effortless/large-paper.png) wrap and keep [Wake](effortless/large-wake.png) within the safe width. Retain touch targets and test height, width, overflow and hit testing. All 58 compact and neighbouring browser checks passed. A long saved name, NorthernRiverSalmonFromTheArctic, remained readable with Place a copy on both layouts including narrow variants. The forced 20-pixel control font can still split a status word. Simulated insets and enlarged CSS do not establish physical reach, OS scaling or assistive technology behaviour.

## 3A–C · Recognising the drawing and protecting its place

[The old library](effortless/library-before.jpg) put the burden on names. Lead with artwork and location. With one match, offer Visit. With several, choose the resident. With none, offer placement. A resident in another world gets a location cue. Gallery numbering follows the latest picture only. A version still has its own comparison and restore choice. Trying and editing a copy remain visible. Copies, gifts & files groups secondary actions without changing the sharing decision.

| Card state | Phone | Tablet |
| --- | --- | --- |
| Same name, different work | [Ripple](effortless/phone-two-ripples.png) | [Ripple](effortless/tablet-two-ripples.png) |
| Several residents | [Choose](effortless/phone-choose-resident.png) | [Choose](effortless/tablet-choose-resident.png) |
| Unfinished drawing | [Return](effortless/phone-return-to-drawing.png) | [Return](effortless/tablet-return-to-drawing.png) |

The [library tests](../../../../tests/playwright/fjordfall/library-play.spec.ts) compare a violet trial with the intended picture and map positions with the original residents. Six repeated identity runs passed. Review found three different problems in interrupted work.

* An error at the top of a long list could be invisible. Keep the explanation and return action on the affected card.
* Switching from Build to Draw hid the pending placement from a second Place action. Protect it at the world boundary. Closing back to Draw still took a second tap to reach Build. Return directly to placement.
* Checking only the current tab stranded a resident edit on paper. Prioritise a pending placement, then the active edit. The regression failed in both engines and all four Build and Draw cases passed after the last fix.

Saving and switching automatically would have changed the player's work without confirmation. The return path preserves the original, leaves the player in charge of the pending decision and requires no storage migration.

### Header recheck

The first large-text repair above still split Saved and crowded Home. Both header tests failed. Let the labels use the flexible gap in the drawing bar. The [repaired header](effortless/header-final.png) fits at 320 × 568 with 20-pixel control text. Eight checks passed. Standard-size 320 × 568 screen captures matched the previous build byte for byte in both engines.

## 8B and 8C · Current routes and the thirteen budgets

The [interactive route records](current-routes.ts) add Wake, both unfinished-work returns and the folded library controls. Older observations remain separate. The following captures replay the [original budgets](budgets.md) in WebKit at both widths with touch enabled. Counts exclude inspection, waiting, scrolling and drawing time.

| State | 390 × 844 | 820 × 1180 | Actions on each |
| --- | --- | --- | --- |
| Start and Undo | [Paper](effortless/390-paper.jpg) | [Paper](effortless/820-paper.jpg) | Start drawing 1. Undo 1. A centre touch painted one cell, then zero after Undo. |
| Trout to 3D | [Model](effortless/390-model.jpg) | [Model](effortless/820-model.jpg) | Make 3D 1. Cancel from Shape by touch 1, leaving Shape open. Home from 3D 1. |
| Placement | [Preview](effortless/390-preview.jpg) | [Preview](effortless/820-preview.jpg) | Bring into my world 1. More tools → Advanced 2. Keep here 1 from the valid default. |
| Repeat | [Saved](effortless/390-saved.jpg) | [Saved](effortless/820-saved.jpg) | Draw another 1. After a centre tap the export had one new cell and one 490-cell trout. |
| Edit and play | Selected resident | Selected resident | Edit creation 1, or Edit tools → Edit creation 2 just after placement. Play and Edit each 1. Home from Play 1. |
| Return | Swim from Archipelago | Swim from Archipelago | Apply changes → Resume 1 to Follow fish and Become fish. Home → My library 1 to Creation 1. |

All 13 sampled categories still met their budgets. An early script looked for Resume without starting Play first. That caller offers Play. The swimmer caller with a live session offers Resume (accessible name Resume play). Replaying from the correct caller resolved the difference. Specialist actions displaced from the saved screen remain under Edit tools. Draw another opens paper directly. Precise paint controls remain beside the stroke choices.

The repeat candidate at e9bc177309 used 1,981,455 compressed response bytes in both first-visit measurements. All ten first-visit and offline checks passed. Later changes require a fresh measurement.

## 6C · Wrong Turn replays

Across the two touch projects, 294 checks passed for placement, travel, history, Home, saving, library, adventure, focus, recovery and rotation. Two cases could not start after a test title changed mid-run. The revised Build and Draw cases passed in the subsequent 378-check run across the changed workflows. These counts overlap. They are scripted checks, separate from goal attempts.

* Thirty additional probes passed. These included two-tab writes, closing on a stalled rename, retry after another tab won, returning to moved fish, a Home interruption during placement, rotating with held controls and rapid Edit and Play transitions. The slowest deliberate wait stalled the writer across Home for about 20 seconds. The earlier loss is covered by checking the resident count after release.
* Four drag, double-tap and blocked edit probes passed. The rehearsed export step now opens Copies, gifts & files first. The draft and world matched after refusal. Six rotation and interruption checks passed on replay. One early probe waited for exactly 1/3 and missed a fast pickup. The corrected probe accepts either intermediate count, checks the same progress on Continue and requires victory and exit.
* Sixteen additional stale-tab, pending-draft and launch checks passed. Both held sculpt checks initially failed looking for an unavailable Undo. Short landscape hides empty history to keep the name usable. The [revised test](../../../../tests/playwright/fjordfall/sculpt.spec.ts) verifies that both buttons are disabled, draws a real stroke and uses [visible Undo](effortless/undo.png). All twelve offline sculpt checks passed.

## 4B reopened · The first playable view

The Creator tried to drive a house after flying a bird. [The lens stayed inside the house](effortless/inside-house.jpg) after six seconds without input. The bird obstructed the chase path. Removing the bird in a diagnostic run restored distance. When the path collapses, try an unobstructed side view while keeping steering aligned with the original heading. [The same launch](effortless/house.jpg) now shows the vehicle.

The tablet Inventor saw [solid orange](effortless/inside-group.jpg) for a different reason. One grouped assembly was counted as separate subjects. [Frame both pieces](effortless/group.jpg) when the whole world is one group. Leave the player in place and keep Camera available. The [regressions](../../../../packages/tests/fjordfall/play/blocked-drive.test.ts) check heading, clearance and projected subjects. 541 play tests passed. These repairs do not promise an unobstructed view in every enclosed space.

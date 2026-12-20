# No Instructions Challenge · Second round

[First round](challenge.md) · [Library routes](library.md) · [Camera](fit.md) · [Physical device sheet](field.md)

**Five of seven reached the visible goal.** The same number succeeded before the changes. The returning explorer found and edited the resident this time. The playful explorer got stuck during a different adventure. Both creators found the two drawings together, with a named Visit action on each. Two attempts used a starter and hand-drawn bird. One used a kit part instead of another original. These results point to specific problems. They cannot establish an overall improvement rate.

Seven fresh agents each received a single [goal](../../../../plans/active/fjordfall-find-your-way.md#phase-2--the-no-instructions-challenge) and a running app. They used screenshots and visible controls. The phone viewport was 390 × 844, the tablet 820 × 1180. Lost and Returning used Chromium with prepared local work. Other trials used WebKit. This was the candidate with library visits, movement cues and initial camera correction, before changing the item count or Gas. Inventor used the revised camera build. There were no human participants, real overnight interval or external coaching.

## Attempts

| Goal and device | Taps | Elapsed | What happened |
| --- | ---: | ---: | --- |
| Creator, phone | 37 | 133 s | Wake up → Play now → Swim reached [the sea](repeat/trialone-6.jpg). More starters lacked the expected bird. Cancel, then 14 brush taps and colour details made an owl. Auto did not select the expected colour. Fly worked. [Both pictures appeared in My library](repeat/trialone-37.jpg). |
| Creator, tablet | 28 | 124 s | Make 3D → Bring to life → Swim now showed [the fish](repeat/trialtwo-7.jpg). The explorer also backtracked from starters and drew a duck. A colour choice surprised them. [Fly](repeat/trialtwo-28.jpg) led to [both Visit actions](repeat/trialtwo-30.jpg). Neither Creator tested sustained steering. |
| Lost, phone | 5 | 33 s | Cancel → Play showed [the original fish](repeat/lostagain-2.jpg). Draw → a mark → Play [kept the fish](repeat/lostagain-5.jpg). No detour. The fish was partially cropped. |
| Returning, tablet | 12 | 87 s | Expected a date. Chose the only item, [visited the original](repeat/returnagain-2.jpg) and used Edit fish. Tide looked greyer than expected. Move again → water → [Keep here](repeat/returnagain-11.jpg) → [Resume](repeat/returnagain-12.jpg) returned to play. The fish was partly out of view. |
| Curious, phone | 10 | 77 s | One tap during loading. Searched paper for shapes, then tried [a 3D preview](repeat/curiousagain-7.jpg). Cancel preview → Draw kept Pencil and the original dot. [Continued drawing](repeat/curiousagain-10.jpg) without a wrong return. |
| Inventor, tablet | 17 | 112 s | Partial. Corrected a kit wing with Front. [Before](repeat/inventagain-72929.jpg) and [after Interact](repeat/inventagain-78919.jpg) showed the swing. Undo and Redo worked but Redo left New part selected. Recovered [the unmodified trout](repeat/inventagain-111957.jpg). Did not join two independent drawings. |
| Playful, phone | 15 | 105 s | Partial. Secret islands → Map → Tips → Home → Rescue. A changing filter row caused a miss. Rotation preserved the mission. Tapping a fish and three quick [Gas taps](repeat/playfulagain-20.jpg) left the quest at zero. Stopped at the loop limit. The tap driver could not sustain a press. No leave and return result. |

Phone visible completions were 3/4 and tablet 2/3. Reported phone taps had median 12.5 and maximum 37. Tablet median 17 and maximum 28. Elapsed medians were 91 and 112 seconds respectively, with maxima 133 and 124. The clocks include tool and screenshot delay, and observers started timing at different points in launch. These are mixed tasks, not speed comparisons. Counts include drawing taps. Both Creators backtracked once and Playful twice. Only Playful reported using in-game help, twice. No explorer reported scrolling. First useful action timing and decision counts were not captured consistently enough for a comparative median.

## What the third item was

The tablet Creator saw three items for two drawings. Replaying the route showed a working autosave alongside two saved versions. A regression test reproduced the misleading total and the strong highlight on the unavailable placement action. The revised [library separates the counts](repeat/library-saved-and-autosaved.png), emphasises Visit in Play and explains how to enable placement. A second check caught the count disappearing after rotation. [Short landscape](repeat/library-landscape-568.png) now keeps the two counts and save shortcut visible. The underlying originals, autosave and version history are unchanged.

## After the three Gas taps

The quick taps were repeatable. On both engines, speed read zero 450 ms after each tap. Holding the pedal produced movement. The [original button](repeat/gas-before-webkit-rotate.png) gave no indication that holding it mattered. The [compact control](repeat/gas-after-webkit-rotate.png) now says Hold Gas. It keeps the accessible name Gas and adds the description Hold to accelerate. Voice users may need the shorter name. The change affects compact driving controls generally. Physics and input remain unchanged.

Nine focused checks passed. The regression test uses a sustained mouse press after rotating. An independent Chromium touch probe also rotated during a press, saw acceleration and verified speed returned to zero after release. The button measured 44 × 44 at 320 × 568 and 568 × 320. These are coached checks. The blind Playful result remains partial.

## After Redo

The Inventor had to find the wing again. In Parts, Try it → Back → Undo → Redo [restored the wing without its controls](repeat/wing-before.png). Draft history now remembers the selected part ID. Redo [selects that same wing](repeat/wing-after.png) and restores its clip controls on [tablet too](repeat/wing-tablet.png). Scroll may still be necessary. Selection only returns in the active Parts tool for the same draft. Redo inside Shape deliberately leaves Shape in charge.

The regression failed first. Eight browser checks and 68 unit checks passed. Independent repeats with pending and failed saves kept the selected wing. This solves a return problem. The Inventor’s separate goal of joining two drawings remains unproven.

## After editing a swimmer

The Lost player [saw part of the fish](repeat/edited-before.png) after cancelling a tool and choosing Play. New solo Play from that edit now [visits the placed swimmer](repeat/edited-after.png). The test checks the image after eight frame advances, the unchanged exported world and recovery of the unapplied name. Both engines reproduced the crop. Ten focused checks passed after the change, and an independent reviewer verified pending and failed saves.

Resume still restores the previous play position. After moving a fish that may leave it partly outside the frame. Follow fish recentres it. Shared play and adventures retain their own arrival rules.

## What Auto meant

One Creator could not tell what Auto would change on paper. Compact drawing controls now say Size. Choosing a width shows the value in pixels. Choosing Size returns to the tool default, which can vary with pressure and tool. The accessible name remains Brush width. The [compact regression](../../../../tests/playwright/fjordfall/contextual-tools.spec.ts) failed on Auto, then passed on WebKit and Chromium at 320 and 390 pixels, including selection and reset. The compact label still leaves the reset behaviour implicit.

Both Creators explored starters. Those choices are editable examples. Neither selected a bird there. The [paper check](budgets.md) confirmed that drawing directly also works. We left that choice open and added no new starters.

## Where do my own parts come from?

Both Inventors used a kit wing. The second expected a drawing picker at Combine. With no other saved drawing there were eight kit choices and no explanation of how to get an original into that list.

The [first-use message](repeat/choose-part-320.png) now explains that a drawing can be saved in My library or placed in a world. It only appears after a successful empty solo lookup, and goes away once a part is chosen. The first attempt squeezed buttons together in landscape. All eight now pass click checks in [short landscape](repeat/choose-part-568.png) and portrait on both engines. The [regression](../../../../tests/playwright/fjordfall/inventions.spec.ts) also checks the pending and error paths. Whether a fresh player can complete the two-drawing task remains open.

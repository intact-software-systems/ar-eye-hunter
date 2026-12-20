# What Continue restores after a ride

[Baseline and scoring](README.md) · [Creator attempts](challenge.md)

**All six runs across three shortcuts opened the expected activity. None restored steering through Home → Continue.** The world and placed creation survived. This is a scripted WebKit check on the unchanged baseline, separate from the blind trials.

From a fresh Home, tap Create → Try the trout → Make 3D → Bring to life → the shortcut below. Expect immediate control. Tap Home and expect the [Continue card with the trout and Play](travel/820-Fly-6.jpg) to return to that activity. Tap Home again, reload and use Continue again. The card now says Build and opens the placed object in Build in all six runs.

| Shortcut and viewport | Launch | First Continue | Continue after reload |
| --- | --- | --- | --- |
| Fly now, 390 × 844 | [Aboard](travel/390-Fly-5.jpg) | [Bridge](travel/390-Fly-7.jpg) | [Fly](travel/390-Fly-10.jpg) |
| Fly now, 820 × 1180 | [Aboard](travel/820-Fly-5.jpg) | [Bridge](travel/820-Fly-7.jpg) | [Fly](travel/820-Fly-10.jpg) |
| Swim now, 390 × 844 | [Dive and Rise](travel/390-Swim-5.jpg) | [Become fish](travel/390-Swim-7.jpg) | [Swimmer](travel/390-Swim-10.jpg) |
| Swim now, 820 × 1180 | [Dive and Rise](travel/820-Swim-5.jpg) | [Become fish](travel/820-Swim-7.jpg) | [Swimmer](travel/820-Swim-10.jpg) |
| Drive now, 390 × 844 | [Gas and Brake](travel/390-Drive-5.jpg) | [Drive Creation 1](travel/390-Drive-7.jpg) | [Drive](travel/390-Drive-10.jpg) |
| Drive now, 820 × 1180 | [Gas and Brake](travel/820-Drive-5.jpg) | [Drive Creation 1](travel/820-Drive-7.jpg) | [Drive](travel/820-Drive-10.jpg) |

Each run took five taps to launch, seven to first return, nine plus a reload to reopen. Two creation choices, no scroll or injected detour. At each checkpoint about 6, 10 and 19 seconds had elapsed from the first tap, including deliberate 3.5 second waits after launch, Continue and reload. These are sampling times, not player speed.

## Recovering control on the tablet

- **P1 · Fly.** The bridge fills the screen. Neither the trout nor a ride prompt is visible. Edit → Visit [restored the ride](travel/820-Recover-9.jpg) in two taps. The shortcut placed a winged copy. Back from Customise → Fly only exits a practice preview.
- **P2 · Swim.** One tap on Become fish restores steering. Choosing Swim → Choose world → Archipelago → Keep here took eight taps and five decisions to launch. It produced the [same interruption](travel/820-Chosen-10.jpg) after Home → Continue and [the same controls](travel/820-Chosen-11.jpg) after Become fish. The status now reads Away from home.
- **P2 · Drive.** One tap on Drive Creation 1 [restored Gas and Brake](travel/820-Car-8.jpg).

## Where the trout went

**P1 · Save ambiguity.** On the tablet, Swim now → Draw → Brush → draw a gull → Make 3D → Bring to life → Fly now put both creations in Archipelago. [Home](travel/820-Pair-12.jpg) and [Home after reload](travel/820-Pair-13.jpg) showed a placed bird and an On paper trout in Fjordfall. [Continue](travel/820-Pair-14.jpg) opened Build with Creation 2 selected and Objects · 2. Worlds → Export from that reopened world confirmed exactly two objects. Creation 1 had swimming data and 490 filled grid cells. Creation 2 had Fly enabled and 91 filled cells. Home represents each world with one thumbnail, so the original on paper can obscure evidence of the placed swimmer.

A fresh repeat verified both visits. From Continue, tap Visit to [ride the bird](travel/820-Revisit-15.jpg), then Edit → Deselect to [see both thumbnails](travel/820-Revisit-17.jpg). Creation 1 → Visit [frames the swimming trout](travel/820-Revisit-19.jpg). These five taps took about three seconds, with no scroll. The fish still offers Become fish.

## Where to check a change

[Home and suspension](../../src/controls/use-play-session.ts) keeps a live session for adventures and challenges. [Session entry](../../src/controls/session/start-session.ts) otherwise constructs a new solo session. [Visit](../../src/world/build/object-panel.tsx) explicitly targets the selected creation. Compare [quick moves](../../../../tests/playwright/fjordfall/quick-moves.spec.ts), [first flight](../../../../tests/playwright/fjordfall/first-flight.spec.ts) and [visiting a creation](../../../../tests/playwright/fjordfall/visit-creation.spec.ts). For the pair, trace [project cards](../../src/home/project-cards.tsx) through [save identity](../../src/terrain/save-identity.ts), which uses the last object for recent project cards when neither a custom cover nor a companion takes priority. Continue also considers the current selection and pending work.

## After restoring steering

Repeat the seven taps above in the same WebKit layouts. Continue now retains steering in all six trials. Each took 10–12 seconds including the same waits. No scrolling or recovery taps were needed. These screenshots cover the initial fix before the additional checks for the adventure card and amphibious controls.

| Shortcut | Phone after Continue | Tablet after Continue |
| --- | --- | --- |
| Fly now | [Up and Down](travel/after-390-Fly-7.jpg) | [Up and Down](travel/after-820-Fly-7.jpg) |
| Swim now | [Dive and Rise](travel/after-390-Swim-7.jpg) | [Dive and Rise](travel/after-820-Swim-7.jpg) |
| Drive now | [Gas and Brake](travel/after-390-Drive-7.jpg) | [Gas and Brake](travel/after-820-Drive-7.jpg) |

The [Home test](../../../../tests/playwright/fjordfall/home-button.spec.ts) checks that explicitly choosing the saved Archipelago through My worlds still starts on shore. [Adventure return](../../../../tests/playwright/fjordfall/adventure-return.spec.ts) checks that opening the current Broken Bridge card keeps the parcel. [Travel ashore](../../../../tests/playwright/fjordfall/travel-ashore.spec.ts) checks that a swimmer already walking on land still offers Swim again. Suspension lasts for the current session. The separate issue of finding both copies on Home remains open.

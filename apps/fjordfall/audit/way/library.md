# Which fish will I play with?

[Challenge](challenge.md) · [Home](lost.md) · [Regression tests](../../../../tests/playwright/fjordfall/library-play.spec.ts)

After Swim now, Home → My library showed a trout labelled Draft. Review placements was disabled. A player could enable it by closing the library, choosing Continue, choosing Edit world, returning Home and reopening My library. That revealed version update and detach controls. Play started a temporary test on grass. Back dismissed the collection entirely.

## Same fish, two intentions

A card with one linked placement in the active private world now offers Visit in that world when safe. It uses the existing Visit action and makes no new object. The game can stay in Play to visit. Editing placements still requires Edit world. Multiple matches show a count instead of selecting one arbitrarily. Worlds other than the current one still need to be opened first.

Try a copy opens the temporary course from the editor. Back restores the same Home library session. The original world export matched after the trial. Choose Close to get back to the lagoon.

| Step | WebKit phone 390 × 844 | WebKit tablet 820 × 1180 |
| --- | --- | --- |
| Library after swimming | [Before](library/before-390-play.jpg) · [After](library/after-390-play.jpg) | [Before](library/before-820-play.jpg) · [After](library/after-820-play.jpg) |
| Visit the original | [Swimmer](library/after-390-visit.jpg) | [Swimmer](library/after-820-visit.jpg) |
| Try the saved drawing from Edit | [Before](library/before-390-copy.jpg) · [After](library/after-390-copy.jpg) | [Before](library/before-820-copy.jpg) · [After](library/after-820-copy.jpg) |
| Back from the trial | [Before](library/before-390-back.jpg) · [First correction](library/after-390-back.jpg) | [Before](library/before-820-back.jpg) · [First correction](library/after-820-back.jpg) |

The first correction restored the dialog but keyboard focus missed the launch button. With three cards, Close scrolled above the screen on both devices. Regression checks caught both problems and a separate case for an autosaved draft. The final version lets the player return to the same button and keeps Close in view on [phone](library/phone.png), [tablet](library/ipad.png), [short landscape](library/landscape.png) and [desktop](library/chromium.png). All 16 WebKit library play checks passed. Both focus cases also passed in all four configurations.

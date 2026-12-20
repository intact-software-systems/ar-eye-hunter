# Where is Swim?

[Creator attempts](challenge.md) · [Quick movement tests](../../../../tests/playwright/fjordfall/quick-moves.spec.ts)

A tablet explorer searched Moves and Abilities for swimming. On a phone, the trout highlighted Fly now. The customisation panel could already recommend swimming for the same drawing.

Bring to life now names Swim, Fly and Drive. The launch choices use the existing swimming suggestion when a valid swim offer exists, even when it requires another world. The destination stays visible and the player chooses. A car retains its local recommendation and can still swim. No new drawing classifier or automatic launch is involved.

| Touch layout | Moves | Bring to life |
| --- | --- | --- |
| 390 × 844 | [Before](movement/before-390x844-04.jpg) · [After](movement/after-390x844-04.jpg) | [Before](movement/before-390x844-06.jpg) · [After](movement/after-390x844-06.jpg) |
| 820 × 1180 | [Before](movement/before-820x1180-04.jpg) · [After](movement/after-820x1180-04.jpg) | [Before](movement/before-820x1180-06.jpg) · [After](movement/after-820x1180-06.jpg) |

The paired captures include the detour to Abilities. A separate touch replay skipped that detour. Start drawing → Try the trout → Make 3D → Moves → Bring to life → Swim now reached Dive and Rise on both layouts and at [320 × 568](movement/320x568.jpg) and [568 × 320](movement/568x320.jpg). Both actions were at least 44 CSS pixels tall and responded at their centres. Going straight to Bring to life saves the Moves tap.

Three new trout assertions failed before the change. The car comparison already passed. All 16 final quick movement checks passed. The Fly copy shortcut still occupies prominent space in Moves and the highlight is visual. Unaided preference still needs observation.

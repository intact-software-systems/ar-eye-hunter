# 6A · See what I am playing with

[The original wheel](before/390-11-actions.jpg) covered the subject. Switching to a list still put a box in the middle. The new [rotation check](../../../../tests/playwright/fjordfall/context-actions.spec.ts) failed on the original menu at 320 × 568.

The nearby action still uses the live prompt, with the same permission checks and personalised label. Tap it directly, or open Actions with a touch or X. One drawer replaces both layouts. The creation's name, Close and the available actions stay together. Escape returns focus to Actions. Direction keys and touch input are cleared while choosing.

| Portrait | Rotated | Desktop |
| --- | --- | --- |
| [320](actions/actions-320.png) · [390](actions/actions-390.png) | [568](actions/actions-568.png) | [1366](actions/actions-1366.png) |

Touch Chromium passed the centre clearance, focus, 44 px action height and contrast checks. All eight contextual action journeys passed, including Drive, a plain creation, editing, returning, long names, photos and a failed label read. These checks do not measure human discovery or prove which action players prefer.

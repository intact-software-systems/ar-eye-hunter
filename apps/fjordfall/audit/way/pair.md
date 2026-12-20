# Can I find both drawings again?

[Atlas](README.md#navigation-atlas) · [Creator observations](challenge.md#creator--two-visible-completions) · [Library](library.md) · [Tap budgets](budgets.md)

**Both creations survived the reload in Archipelago.** Both also appeared in Living gallery, one at a time. In the [first round](challenge.md), each Creator stopped at a single exhibit. Replaying this route revealed why the second can be hard to find. The row beneath Back to library looked like a caption. It was a selector.

## Replaying Atlas rows 28–35

Use a fresh local session. Start drawing → Try the trout → Make 3D → Bring to life → Swim now. Wait for Dive. Draw → Draw mine, sketch a blue bird with an orange beak, then Make 3D → Bring to life → Fly now. Wait for Ascend. Use both shortcuts in the same session, without creating another world.

| Rows | Action | What happened on both layouts |
| --- | --- | --- |
| 28–29 | Home → My library | Home showed 2 placed in Archipelago and On paper in Fjordfall. The library showed 2 saved · 1 autosave and two Visit in Archipelago buttons. |
| 30–31 | Living gallery → select the second exhibit → Back to library | The display changed to the other drawing. Back returned focus to Living gallery. Both Visit actions were still available. |
| 32 | Close → reload Home → Continue | Home kept 2 placed. Continue changed from Resume to Build. Both objects appeared in the saved world, with the bird selected. |
| 33 | Visit | The player flew the bird again. Ascend returned. |
| 34–35 | Edit → Deselect → Creation 1 → Visit | The list showed both creations. Visiting the trout showed Follow fish. Become fish restored Dive. |

| Screen | Phone | Tablet |
| --- | --- | --- |
| Switch the exhibit | [Trout](pair/390-first.jpg) → [bird](pair/390-second.jpg) | [Bird](pair/820-first.jpg) → [trout](pair/820-second.jpg) |
| Visit each after reload | [Fly](pair/390-revisit.jpg) → [beside trout](pair/390-fish.jpg) | [Fly](pair/820-revisit.jpg) → [beside trout](pair/820-fish.jpg) |

Worlds → Export in Build after reload showed exactly two objects. Creation 1 had swimming data and 490 painted cells. Creation 2 had Fly enabled and 204 painted cells. A second export after visiting both and returning to Edit matched the first in full.

## Unresolved in this capture

The [gallery](../../src/library/gallery/living-gallery.tsx) offered two options on both devices. Its visible first line was “1 · Creation 1” on the phone and “1 · Creation 2” on the tablet. There was no visible total or dropdown arrow. The differing order is an observation across two separate saves. It does not establish a device-specific order. A visible total and a selector cue would help a player know to look for the second creation.

One WebKit browser used separate fresh contexts at 390 × 844 and 820 × 1180 portrait, default text and motion, online, entry `index-B77paCRA.js` on local port 8784. The script used touch for buttons, [the drawing helper](../draw-recipe.ts) with mouse strokes for the bird, and direct option selection in the visible exhibit chooser. No navigation button required scrolling. These scripted checks verify the route once known. Native picker interaction, independent discovery, an offline restart and choosing between two identically named drawings remain separate checks.

## Making the second drawing visible

A 47-character title [pushed Back and the picker beyond the panel](pair/long-before.png) at 320 × 568. Only 70.5% of the selector was visible. The grid now fits the available width. With several exhibits, [the selector shows a total and a dropdown cue](pair/long-after.png). A single exhibit keeps its old label. The long name is shortened on screen, and the full option text is retained.

The [offline gallery check](../../../../tests/playwright/fjordfall/living-gallery.spec.ts) failed first, then all four gallery and two turntable checks passed. The second selection says 2 of 2. This is a scripted recovery. Both original Creator observations remain unchanged.

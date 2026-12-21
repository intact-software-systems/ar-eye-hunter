# The Art of Simplicity · Which controls compete?

[Navigation Atlas](../README.md) · [Audit protocol](../simplicity.md) · [Source owners and reverse paths](../inventory.md) · [Scenario families](../owners.tsv)

The largest repeatable navigation difference was on a sideways phone. **25 of 309 rehearsals waited for Build or Guide on folded paper.** Both destinations reappeared after More tools, along with three routes to creation. Changing orientation changed which choices were available and where all the paper tools lived.

| Device | Start on paper | Open More tools | Open Guide, close it and enter Build |
| --- | --- | --- | --- |
| 844 × 390 | [Folded](844-More-tools.jpg) | [Expanded](844-Guide.jpg) | [World](844-built.jpg) |
| 320 × 568 | [Folded](320-More-tools.jpg) | [Expanded](320-Guide.jpg) | [World](320-built.jpg) |

This separate WebKit touch replay starts directly at `/#studio`. The [paper rule](../../../src/drawing/paper.css) removes the entire [navigation row](../../../src/controls/actions/studio-header.tsx) when tools fold on a short landscape or narrow screen. At 844 × 390 the toolbar crosses the canvas from right to left, the blank square shrinks from about 346 to 234 pixels, and Make 3D moves up. At 320 × 568 the expanded Eraser centre fell outside the hit sample. Give Build and Guide a consistent entry without exposing Draw, Create 3D, Animate and Place beside Make 3D. Keep tools under the same finger.

Two other conflicts deserve early paired tests.

- [Build selection on a phone](abilities.jpg) offers Powers, a selected Abilities tab and a line explaining which one handles swimming. Hide tools and Expand tools share a row. Draw and Draw another sit side by side. Preserve the difference between existing work and blank paper. Use Powers as the common movement entry.
- [Swim preview on a phone](swim.jpg) has three ways out at the top and three ways to commit at the bottom. The copy explains steering, watching and editing. Keep the destination and original visible. Separate the one decision about saving a home from the following decision about how to play. Test against the [paired journeys](../pair.md) before removing a shortcut.

## What the inventory measured

The baseline is the production preview of `6dcbb25753`. The audit copied the first listed Playwright example per eligible [Fjordfall spec](../../../../../tests/playwright/fjordfall) and layout into an isolated run with a passive observer. The four projects each offered 309 such examples. This covers every eligible file across the matrix, including 21 additions to the previous 289-file local sample. Multiplayer ran separately. Compare the earlier [observations](../observations.tsv) using the same example names. Counts differ because this run kept within-panel actions and skipped variants after each first example.

| Layout | Project passes | With target input | Without target input | Failed | Fixture skips | Sampled panel labels | Input events at target size | Keyboard subset | Other sizes excluded | Distinct route rows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium desktop 1366 × 768 | 306 | 231 | 75 | 1 | 2 | 57 | 4,559 | 58 | 1,853 | 1,108 |
| WebKit phone 390 × 844 | 309 | 253 | 56 | 0 | 0 | 57 | 4,884 | 48 | 1,490 | 1,151 |
| WebKit landscape 844 × 390 | 274 | 203 | 71 | 34 | 1 | 53 | 3,928 | 43 | 1,792 | 993 |
| Chromium tablet 820 × 1180 | 307 | 232 | 75 | 1 | 1 | 56 | 4,491 | 48 | 1,864 | 1,101 |

Only 919 of 1,196 passing examples had any recorded input at the named dimensions. The [277 examples measured entirely at other sizes](other-sizes.tsv) account for 6,306 excluded input events. The remaining 693 excluded events came from examples that also had input at the target size. See the [open checks by origin and layout](checks.md) for missing exit observations. A matching event establishes the size at that step only.

The touch-capable projects use a mixture of touch, pointer and keyboard actions chosen by each example. A click event may come from any input. The 197 recorded keydowns at target sizes comprised 110 Enter, 79 Escape and eight Tab events. The observer also listened for Backspace and recorded none. Counts include repeated actions. Scrolling, gestures without click events and browser history changes without a key event need separate assertions.

### How to read the evidence

- [203 nearby frames](frames.tsv) link the numbered contact sheets to example sequences. View [desktop](desktop.jpg), [phone](phone.jpg), [landscape](wide.jpg) or [tablet](tablet.jpg). Each tile is taken asynchronously near one panel signature and can show a subsequent step. Use the full-size paired pictures above for exact visual comparisons.
- [2,668 control groups](controls.tsv) combine panel, cue and element. Each layout cell gives one sampled centre in CSS pixels, enabled state and matching activation count. A dash means unsampled. The observer used the first matching cue among elements whose centre hit the element or its child. It read aria-label, title, text or element name in order, plus raw text and SVG class. Truncated text, labelled inputs, invisible copy, numeric counters, dynamic names and multiple matching cues can split or merge groups. This is a discovery aid. Verify the actual accessible name with a role query before changing a label.
- [4,353 route observations](routes.tsv) group by layout, origin, cue and next label. Sample before click, change or keydown and again after 180 ms, or just before the next input if earlier. A dash indicates no following sample. A matching label does not establish a no-op. Slow navigation, persistence and undo require the separate assertions in the named example. No prediction or unaided score is inferred.
- [Panel counts, competing actions and exit candidates](panels.tsv) group controls by nearest open dialog label or heading, then classify the main editor by its visible canvas and buttons. A hidden heading can supply a misleading label. Peak targets include disabled controls. The exit column matches Back, Close, Cancel, Exit, Escape, Home, Leave, Return, Done, Stop, Resume, Hide, Dismiss or Undo in the activated cue. An exit candidate can be incidental. An empty column is a replay question.
- [All failed or skipped examples](exceptions.tsv) remain excluded from the counts of actions and controls. The phone probe opts into the phone project alone. The small-screen Rescue example requires a touch project. These account for four skipped runs.

### Ten areas

Each cell gives **project passes · failed or skipped · panel groups · groups lacking an exit sample · activated/discovered control groups**. Group by the primary subject of the example, as in [the earlier audit](../coverage.md). A panel seen during an adventure can also appear while building. The same button can count in several areas. An unactivated target can be disabled, incidental to that route or reachable only outside the first example. Treat these as unresolved until replayed.

| Area | Desktop | Phone | Landscape | Tablet |
| --- | --- | --- | --- | --- |
| Adventures | 25 · 0 · 22 · 12 · 149/692 | 25 · 0 · 23 · 12 · 161/685 | 17 · 8 · 18 · 10 · 109/463 | 25 · 0 · 22 · 12 · 151/732 |
| Arrival | 33 · 0 · 21 · 6 · 203/753 | 33 · 0 · 22 · 7 · 213/740 | 28 · 5 · 16 · 5 · 162/542 | 33 · 0 · 21 · 7 · 208/785 |
| Bringing to life | 50 · 0 · 30 · 10 · 304/1020 | 50 · 0 · 32 · 10 · 316/1044 | 49 · 1 · 31 · 10 · 304/980 | 50 · 0 · 30 · 10 · 308/1050 |
| Building | 26 · 0 · 16 · 8 · 174/688 | 26 · 0 · 16 · 8 · 176/636 | 19 · 7 · 15 · 7 · 130/483 | 26 · 0 · 16 · 8 · 174/697 |
| Making | 61 · 0 · 27 · 8 · 293/996 | 62 · 0 · 29 · 10 · 309/989 | 56 · 6 · 25 · 8 · 248/812 | 62 · 0 · 26 · 8 · 291/1016 |
| Personal work | 20 · 0 · 18 · 11 · 115/558 | 20 · 0 · 19 · 12 · 119/545 | 19 · 1 · 18 · 12 · 102/429 | 20 · 0 · 17 · 10 · 113/553 |
| Placement | 22 · 0 · 15 · 6 · 104/483 | 22 · 0 · 14 · 6 · 103/469 | 22 · 0 · 13 · 6 · 103/425 | 22 · 0 · 13 · 6 · 97/483 |
| Playing | 50 · 2 · 23 · 9 · 209/834 | 51 · 0 · 25 · 11 · 212/795 | 45 · 6 · 24 · 10 · 176/640 | 50 · 1 · 23 · 10 · 196/802 |
| Shared worlds | 8 · 0 · 13 · 8 · 59/366 | 8 · 0 · 13 · 8 · 59/349 | 8 · 0 · 13 · 8 · 58/322 | 8 · 0 · 13 · 8 · 59/375 |
| System states | 11 · 1 · 16 · 8 · 99/482 | 12 · 0 · 19 · 9 · 111/496 | 11 · 1 · 17 · 9 · 94/440 | 11 · 1 · 16 · 8 · 98/496 |

### Priorities from the replay

The 34 landscape misses include 23 Build waits and two Guide waits. Keep that single cause separate from the remaining nine examples. Replaying these nine without observation and matching both screen and viewport to 844 × 390 reproduced six. The initial run kept the iPhone device profile’s screen dimensions while changing the viewport.

| Observed in both runs | Effect and next check |
| --- | --- |
| [World effect](world-effects.jpg) | The Call companion instruction including Stop had zero viewport intersection. Keep the safe exit readable while choosing a target. |
| [Logic blocks](logic-blocks.jpg) | Add action ended near y318 and Save began at y294 after scrolling the stack into view. Test the actual hit area at both ends before changing sticky actions. |
| [Face finish](face-finish.jpg) | Picking a painted block failed to identify Mint. Verify touch coordinates against the visible face with the finish dialog open. |
| [Design your world](template.jpg) | Only 21% of the Rain sample was visible after the selection. Check which control receives focus and where the preview scrolls. |
| [Material](touch.jpg) | The Material field measured 88 px against the 95 px portrait expectation. Verify the longest choice and neighbouring colour control before choosing a width. |
| [Windmill](../../../../../tests/playwright/fjordfall/landmarks.spec.ts) | The moving sail pixel difference was 45 then 40 against a threshold above 60. This is a rendering probe. It cannot establish a navigation failure. |

The Climb, Fill and held Gas assertions all passed in the second run. These examples resize during input. Keep real rotation on the device checklist. The first run alone cannot distinguish emulation, timing and input handling.

The two Chromium failures involved [reduced-motion grass pixels](../../../../../tests/playwright/fjordfall/meadow.spec.ts). On Metal the desktop replay passed and the tablet replay failed three times without instrumentation, counting 8,948 then 8,905 green pixels. The repository default SwiftShader passed both layouts on the frozen build. Keep this renderer-sensitive result separate from navigation.

### Recovery and permissions

An independent replay used seven examples on each layout. **27 of 28 passed.** [Escape folded Advanced and tools before leaving placement, and browser Back waited for a pending copy](../../../../../tests/playwright/fjordfall/placement-back.spec.ts). After Continue, Back twice returned to paper on all four. The landscape case then timed out reopening Build from folded paper, matching the earlier visibility problem. The following paths passed on all layouts.

- [Choose which conflicting histories to keep](../../../../../tests/playwright/fjordfall/backup.spec.ts).
- [Recover a pose through an offline archive failure](../../../../../tests/playwright/fjordfall/draw-play-repeat.spec.ts).
- [Keep the original at Home after a failed paper save and retry](../../../../../tests/playwright/fjordfall/fresh-paper.spec.ts).
- [Retry release without losing swim settings](../../../../../tests/playwright/fjordfall/library.spec.ts).

[Seven live room examples](../../../../../tests/playwright/fjordfall/multiplayer.spec.ts) passed against the same production files with a local Rallar server. The default invitation protected private paper. Independent edits converged after rejoining. Four players including phone and tablet shared a canvas and a fifth could not join. A spectator needed a grant to edit. Exclusive workshop preview stayed out of the host export, Cancel released the lock and Apply committed. Demotion during a touch stroke protected the shared drawing. Home let a host cancel in Edit or confirm leaving in Play. Keep these decisions distinct when simplifying the solo controls.

### Limits

First examples give broad reach within one build. Later variants and the combination of every tool, role, error, exit, interruption and layout remain unverified. Some specs replace the viewport or create a separate context. Those extra dimensions and peers are excluded from the table to avoid assigning a result to the wrong layout. Disabled controls, scroll-only rows, icon-only targets without labels, canvas regions and elements whose centre was covered need a separate check. Include [wrong turns](../history.md), [recovery](../recovery.md), outside taps, one-handed reach and physical rotation before making claims about unaided players. Preserve the baseline when replaying the changed controls.

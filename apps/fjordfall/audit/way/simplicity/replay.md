# What players expected on the revised screens

[Scoring rules](../simplicity.md#the-simplicity-challenge) · [Earlier attempts](baseline.md) · [Guided walkthrough](walkthrough.md)

Production build `4c5ea192a`, bundle `index-CH5xc2dr.js`. A fresh agent saw one goal and a disposable session through screenshots. Desktop used Chromium with mouse input at 1366 × 768. The other layouts used Chromium touch emulation for taps and mouse input for drags and holds. Portrait was 390 × 844, landscape 844 × 390 and tablet 820 × 1180. This run cannot establish WebKit or physical device behavior. Startup changes after this build do not enter the scores.

Record first predictions before input and save predictions before closing. Read back the installed app offline in a fresh page in the same browser context. Compare synthetic records before closing and after reopening. The action log excludes setup, screenshots and the final readback. Corrections and confirmations are part of the action counts. A partial result earns no completion point. The separate guided checks do not earn points.

## First attempts

| Goal | Layout    | Result | First | Save | Input            | Prediction, outcome and recovery                                                                                                                                                                                                   |
| ---- | --------- | ------ | ----- | ---- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Desktop   | Pass   | Yes   | Yes  | 8 taps, 5 drags  | Expected ready paper. The orange pod with two fins still looked blocky after rounding. Choosing Smooth helped. Expected one unplaced draft. All 215 painted cells matched the source after restart.                                |
| 1    | Portrait  | Pass   | Yes   | Yes  | 13 taps, 2 drags | Expected ready paper. Shape looked active while folded. Smooth moved after applying the rounded body, costing a tap. Expected one orange draft with an opening. All 516 painted cells matched. Neither world contained a resident. |
| 1    | Landscape | Pass   | Yes   | Yes  | 8 taps, 5 drags  | Expected ready paper and an unplaced draft. The two-colour knot retained all 316 marks. Blocky stayed selected after Try round body. One confirmation and one correction before finishing with Smooth.                             |
| 1    | Tablet    | Pass   | Yes   | Yes  | 8 taps, 2 drags  | Expected ready paper. Two crossed strokes, one shape confirmation and Smooth after the rounded body still looked blocky. Expected one unplaced draft. All 81 marks matched after restart.                                          |

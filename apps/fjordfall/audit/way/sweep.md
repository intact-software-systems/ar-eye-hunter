# What the baseline sweep covered

[Open the Atlas locally](README.md#navigation-atlas) · [Observed transitions](observations.tsv) · [Test files by area](owners.tsv) · [Source owners and gaps](inventory.md)

**2,136 scheduled checks, 2,120 passes, ten failures, six skips.** This is the untouched production baseline. An assertion can confirm an outcome once the route is known. It cannot measure whether a player saw a button or understood the next screen.

## Which checks ran?

Each cell shows passed / failed / skipped. The file list assigns each test file to one main subject so totals add up. It is a search aid. One test can exercise many screens. These numbers count checks, not distinct UI states or people. The shared row includes invitation and sharing surfaces. The separate two-client room suite has its own results.

| Main subject     | WebKit phone | Chromium tablet | Files |
| ---------------- | ------------ | --------------- | ----- |
| Shared worlds    | 24 / 0 / 0   | 24 / 0 / 0      | 8     |
| System states    | 68 / 0 / 0   | 67 / 0 / 2      | 12    |
| Personal work    | 61 / 1 / 1   | 62 / 0 / 1      | 19    |
| Adventures       | 80 / 0 / 0   | 81 / 0 / 0      | 25    |
| Building         | 74 / 0 / 0   | 75 / 0 / 0      | 26    |
| Placement        | 60 / 1 / 0   | 60 / 1 / 0      | 16    |
| Arrival          | 152 / 1 / 0  | 153 / 0 / 0     | 32    |
| Bringing to life | 205 / 2 / 0  | 207 / 0 / 0     | 46    |
| Playing          | 121 / 0 / 1  | 120 / 1 / 1     | 48    |
| Making           | 210 / 3 / 0  | 216 / 0 / 0     | 57    |

## Reading the evidence

On the local [baseline build](README.md#reproduction-boundaries), three workers ran copies of the existing browser tests. Default viewports were 390 × 844 and 820 × 1180 with touch. Chromium used Metal. Some checks set their own screen dimensions or switch to mouse or keyboard. The Size column shows the actual starting viewport. Use the project filter to choose the engine, then verify the dimensions.

A temporary browser fixture recorded visible control labels around clicks, changes and selected keys. It sampled again after 160 ms or used the next pre-action observation for more rapid actions. A modal title or a few visible cues supplied a coarse state label. Only passing tests contributed rows. We excluded samples without a second observation and same-label changes. No observer runs in the game. The fixtures used disposable sessions. No account, user drawing or raw storage appears in this table.

| Project | Events | Paired | Changed label | Distinct rows |
| ------- | -----: | -----: | ------------: | ------------: |
| Phone   | 17,383 | 16,215 |         6,736 |           951 |
| Tablet  | 17,612 | 16,379 |         6,812 |         1,013 |

The [table](observations.tsv) has seven fields in order, starting label, control, sampled label, project, viewport, occurrence count and one example file. The 1,964 grouped rows use 81 different screen labels. The unverified view of the Atlas filters these separately from the 44 reviewed routes. Selecting a destination finds other examples with that label. It cannot prove that an exit belonged to the same session. Use the example to reproduce the path, check what settled and inspect the reverse journey before judging it.

A long save can still be pending at the sample time. Different drawers can both look like Editor. A tool could change inside one screen, a gesture could avoid a click entirely, and two browser contexts can send events in close succession. These limitations preclude inferring an exhaustive coverage percentage, dead end or shortest path from the event counts alone.

## Following up the ten failures

| Baseline observation                                          | Uninstrumented follow-up                                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection missing on offline Continue, one failure per engine | Reproduced on both engines, including two of three phone attempts. Held and rejected writes reproduced the cause. [Selection and retry](recovery.md) documents the fix. |
| Touch size in Settings, phone                                 | All three repeats failed. [Hit testing and camera framing](fit.md) records the correction and independent interaction checks.                                           |
| Still walking pose, tablet                                    | The pose comparison passed on three repeats per engine. No confirmed navigation defect.                                                                                 |
| Place a copy missing, phone                                   | Five repeats passed. The saved version was absent in the failing snapshot. That observation remains unexplained.                                                        |
| Paint or export timing, phone                                 | Three repeats each passed for drawing character, finish drawing, shape family and the two fresh paper cases. These reruns do not rule out an intermittent issue.        |

The six exclusions were two account checks requiring a server, two desktop help cases and two tablet runs of phone comparison tests. Server checks and desktop checks run separately. The two projects used here do not establish native Safari gesture handling, background suspension or unaided discovery.

## When Save moves during a press

The original trace recorded no activation of Save creation. Five successful repeats could not explain the miss. To test one possible cause we held the workspace lock in WebKit at 390 × 844. Pressing on [Save creation](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/repeat/shift-before.jpg), letting the autosave list arrive and then releasing [407.5 pixels above the relocated button](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/repeat/shift-after.jpg) saved nothing. Repeating with a failed read and Retry drafts shifted it by 280 pixels. This demonstrates a reproducible failure mechanism. It cannot establish the timing of the original miss.

The controls now say Checking autosaves and wait for that read before enabling Save or jumping to save options. An incomplete result still allows manual saving. Retry invalidates it immediately. The name stays editable and survives the retry. Each path failed a [regression check](../../../../tests/playwright/fjordfall/cross-world-copy.spec.ts) before its correction. The first library run passed 44 cases with two server exclusions. All six focused checks passed after the retry correction. Keyboard focus on the disappearing Retry button is unverified.

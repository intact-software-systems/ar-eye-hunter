# Following the missed steps

[Original run](results.md) · [First attempts](challenge.md) · [Second attempts](repeat.md)

## A companion house before reload

The tablet project ran this case at 390 × 844 in Chromium. The check earned a shell, decorated a companion home and reloaded offline almost immediately after pressing Save home. In the failure recording, the last pre-reload image showed Welcome home and **Saving…** at the same time. The next visit did not offer Welcome home.

Holding the write made the difference visible. [Decorate house and Welcome home](recheck/pending.png) can be used while the change is pending. Neither proves persistence. The [settled profile](recheck/settled.png) says Flying with you and re-enables travel. The app made no claim the change had finished. Reload during a pending write can still lose the new decoration.

Two of four repeats failed before the correction. The [offline check](../../../../tests/playwright/fjordfall/companion-shell.spec.ts) now waits for the visible settled movement state, Welcome home and no save alert before the deliberate reload. All four Chromium repeats passed. The check still requires the shell, trick and welcome after reload. This corrects test timing and leaves gameplay unchanged.

## Fine curves

The WebKit sweep had Fine curves switched off but did not reproduce the original canvas image byte for byte within five seconds. There was no retained comparison image for that failure.

On the original replay build the unchanged [comparison](../../../../tests/playwright/fjordfall/fine-curves.spec.ts) passed eight serial repeats, fifteen repeats across five workers and two repeats alongside the four neighbouring cases. In each of the fifteen captured sets the enabled view was distinct and the restored image matched the original byte for byte. Keep the strict comparison. The original mismatch remains unexplained.

## Drawing while steering

Place a swimmer, steer away, then choose Keep here. Use the top Draw action before the save completes. On WebKit at 390 × 844 and 820 × 1180 the button was enabled while saving. It was also enabled when either the world or workspace write failed. [Pressing it added a refusal](recheck/steer-390failedafter.jpg). This action is separate from Draw another beneath the placement confirmation.

The Play toolbar now waits for a [world write](recheck/postdraw-820heldbefore.jpg) or a [successful retry](recheck/postdraw-390failedbefore.jpg). An ordinary draft write can still accept one tap and open paper when it settles. The [regression tests](../../../../tests/playwright/fjordfall/keep-home.spec.ts) reproduced all three refusals before the fix. The corrected flows exported one swimmer with its new heading. After drawing, Resume play returns to walking. Become fish restores Dive. Home → Continue during a live ride keeps steering directly.

Eighteen checks passed across both sizes including the original home controls and fresh paper. Two additional single-tap checks waited for a held draft and restored it through Resume drawing. Independent touch repeats confirmed Draw was disabled during the world write and a failed write at both widths.

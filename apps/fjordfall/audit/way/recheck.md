# Following the missed steps

[Original run](results.md) · [First attempts](challenge.md) · [Second attempts](repeat.md)

## A companion house before reload

The tablet project ran this case at 390 × 844 in Chromium. The check earned a shell, decorated a companion home and reloaded offline almost immediately after pressing Save home. In the failure recording, the last pre-reload image showed Welcome home and **Saving…** at the same time. The next visit did not offer Welcome home.

Holding the write made the difference visible. [Decorate house and Welcome home](recheck/pending.png) can be used while the change is pending. Neither proves persistence. The [settled profile](recheck/settled.png) says Flying with you and re-enables travel. The app made no claim the change had finished. Reload during a pending write can still lose the new decoration.

Two of four repeats failed before the correction. The [offline check](../../../../tests/playwright/fjordfall/companion-shell.spec.ts) now waits for the visible settled movement state, Welcome home and no save alert before the deliberate reload. All four Chromium repeats passed. The check still requires the shell, trick and welcome after reload. This corrects test timing and leaves gameplay unchanged.

## Fine curves

The WebKit sweep had Fine curves switched off but did not reproduce the original canvas image byte for byte within five seconds. There was no retained comparison image for that failure.

On the original replay build the unchanged [comparison](../../../../tests/playwright/fjordfall/fine-curves.spec.ts) passed eight serial repeats, fifteen repeats across five workers and two repeats alongside the four neighbouring cases. In each of the fifteen captured sets the enabled view was distinct and the restored image matched the original byte for byte. Keep the strict comparison. The original mismatch remains unexplained.

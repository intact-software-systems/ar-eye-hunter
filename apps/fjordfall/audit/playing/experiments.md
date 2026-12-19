# Drawing experiments

## Fit these together

On **Parts → Combine**, each tick means the drawing snaps onto that
side for the chosen size and pivot. The marker shows where. Unticked sides
remain selectable to explain an obstruction. Testing a hinge turns the
copy through 90 degrees. Attach followed by Undo removes it in the draft.
Use Save as new when starting from an existing world drawing.

The [compact phone test](../../../../tests/playwright/fjordfall/attachment-fit.spec.ts)
first found no description on Right. It now reports “Fits here” before
attachment. Side choices reuse the same assembly validation as the
preview, cached while dragging. The
[rescue vessel check](../../../../packages/tests/fjordfall/parts/attachment-fit.test.ts)
fits a hinged crane to a whale and compares both originals. Undo and
Redo are exercised separately with the trout and boot.

35 attachment and invention cases passed. The landscape retest caught
a wheel preview with only 80% visible. The parts editor now uses the
existing fixed preview layout with a scrolling controls column. Ten
WebKit checks passed, including the 95% visibility threshold.

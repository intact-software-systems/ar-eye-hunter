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

## Make together

Host a Build together room with a trusted builder. The visiting builder
chooses **Edit creation → Parts → Offer a copy**. Picking a source or
testing an attachment stays in the dialog. Attaching shows the standard
room preview. Apply changes submits one edited creation to the host.
The gift conversion includes visible blocks and excludes the source
name, rules and hidden parts.

The host reviews every new non-whole part, including hand selections.
The existing review toggle covers other workshop changes. The host
rechecks the lease and permissions on acceptance. A lost lease expires
the offer. The guest can try again. There is no automatic resubmission.

The first [room test](../../../../packages/tests/fjordfall/multiplayer/room-session.test.ts)
found zero pending offers. The repeat covered return, resubmission,
approval and duplicate delivery. Existing expiry and stale grant tests
also passed. The browser test now waits for the editor to open before
choosing Parts. Two [live room journeys](../../../../tests/playwright/fjordfall/multiplayer.spec.ts)
passed with two Chromium pages and the local in-memory server. The host
kept one hinge named Gift and the guest left with an equivalent
world after parsing. 132 focused cases passed. Disconnection during the
new dialog was not exercised in a browser.

## Look how it grew

My library shows the current world's kept experiments together. Tap a
picture to select the drawing in Build. The group uses a shared family
identifier, so it survives renaming and individual deletion. It follows
the current drawings, while saved historical versions remain in their
folders.

The first [phone run](../../../../tests/playwright/fjordfall/variation-family.spec.ts)
found no group after importing four related whales and deleting Red.
After offline reload, First, Sky and Snow all remained accessible. The
selected state belongs to the Build button. The corrected assertion
checks it directly. Ten WebKit journeys passed, including real Keep both,
branch deletion and ordinary copy flows.

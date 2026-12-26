# 7C · Personal spaces

The [Clarity Challenge journey](../../../../tests/playwright/fjordfall/quiet-personal.spec.ts)
checks one visible destination across 390×780, 568×320 and 1366×768.
[My explorer](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/explorer.jpg) stopped 15.6 pixels short of the edge
in portrait. [Decorate house](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/house.jpg) stopped 25.6 pixels short
in landscape. Removing the competing size caps keeps both previews and the
existing editing controls in the shared panel. Back returns to the launcher.

## Postcards and stories

Opening Postcards from Home previously left two visible dialogs. The album
now takes the library's place. Escape restores the Postcards button and the
library scroll position. A Turntable inside that library already owns a modal.
Using the outer panel there left Back to editing inert on the first save.
The nearest dialog now determines where to open a step. The full-album
journey checks eight saves, refusal at capacity and reopening after reload.

| Test                                    | Before                                                                                                                                                                                                  | After                                                                                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save a second postcard at 320×568       | [91.4% of Read story visible](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/clipped.png)                   | [Read story, Add to story and Back fully visible](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/postcards.png) |
| Turn sideways and scroll                | The exit competes with the image                                                                                                                                                                        | [Postcard and exit stay in view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/story.png)                      |
| Choose a page for an offline guest copy | [Caption squeezed to a single letter per line](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/squeezed.png) | [Caption, selection, download and return](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/guest.png)             |

Only a full postcard or pair preview splits the landscape view. Guest
thumbnails stay with their captions. The selection starts empty and the
existing offline export check verifies only the selected pages are included.

## Play and return

Leaving Copy while the favourite was saving tried to focus a disabled
button. A browser probe saw the launcher still attached, disabled and unable
to accept focus. The trick book waits until saving finishes. The Escape
journey verifies the unfinished sequence and focus through both returns.

## Saved work

In the [original Home library](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/files.jpg), file and history
instructions competed with the first drawing even in an empty library.
[My library](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/personal/library.jpg) now groups those controls under
**Import, backup and transfer**. Closing the group unmounts its session.
Worlds already requires opening My library, so that route retains direct
access to file tools after the existing disclosure.

## Verification

The five personal journeys passed across desktop Chromium, touch Chromium
and phone WebKit (15 passes). WebKit did not focus a disclosure on tap.
The file test now opens by tap and checks focus after keyboard closure.

The production build passed. Touch Chromium passed all 16 album, wake
and personal space journeys together. An earlier weather test saw Play
time-lapse stay visible after reduced motion was requested. It passed
again on the rebuilt app. No change to weather behaviour is claimed.
The separate backup suite passed four scenarios, including cancelling
a read and recovering damaged files. Companion and explorer checks
covered teaching, house decoration, saving offline and narrow layouts.

The album keeps the browser privacy warning and eight-card maximum in
view. The detailed storage limit remains in the full-album message.
These scripted checks do not measure unaided discovery or physical phones.

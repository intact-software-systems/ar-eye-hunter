# Finding your way in Fjordfall

The [phone audit](README.md) records the starting points. This page records the decisions and browser evidence for changes. Phone means a browser viewport with touch enabled. Physical devices and unaided player trials are still needed.

## Reachable controls

- [Cover and Me](worlds.md) use the available screen height, including after rotation.
- On a short landscape display, Follow fish overlapped Mute by eight pixels. Swimming controls now wrap below the top controls on narrow landscape displays. The demo still has a direct Back home.
- Editor layout rules reached into nested dialogs. Limiting them to the editor's own navigation row puts Touch, Layout and Offline back above Graphics, just as on Home.
- Phone players see Worlds, Play and Guide. The mountain also identifies Worlds by tooltip on desktop. Tap Draft saved in Create to open the working drafts in My library, then Go to save options for a separate version. Retry retains its save recovery action.

The three wayfinding tests first failed in WebKit on overlap, an offscreen Layout action and the missing Worlds label. All three passed after the changes, including following the fish, opening Workspace layout and finding Save draft at 320 × 568.

## Coming back

- [Home during a mission](continuity.md) pauses one live solo adventure in the current tab. Continue resumes the unchanged project, including a held parcel. Reset, switching projects and reload are separate paths.
- [Play and Worlds](worlds.md) keeps the featured Rescue start and gives Design a visible Back action. Back preserves the working design for this visit. Close clears it.

## Finding a friend and sharing a drawing

The first short-screen checks failed to find Make a friend. It now sits above the immediate moves, including at 480 × 320 and 320 × 568. Choose **Here** for the current ordinary world or **Change world** to focus the list. Swimming still uses the water check. **Launch as… → Companion** is still a local Follow behaviour.

The paw opens care. **Decorate house** builds the cabin, **Send home** lets the friend rest, and **Visit their world** takes the player there. The [discovery checks](../../../../tests/playwright/fjordfall/discovery.spec.ts) reached Meet companion, the house and Tricks on both phone sizes. WebKit also checked returning to the friend choice, naming a friend, changing how it moves, saving a house and visiting another world.

[Make a gift](gift.md) now starts on the chosen drawing in My library. Sharing a file doesn't require starting a live room.

## Postcards in two taps

Home → My library → Postcards opens the local album, including its story and download controls. It has the same browser-profile visibility and no-upload notice as the camera. An empty album explains how to take a picture and links to Play when available. Open Play leaves a live adventure in Play. It checks the destination before closing the library and offers no shortcut during pending placement. The picker beside Continue still sets the cover.

[Phone checks](../../../../tests/playwright/fjordfall/library-postcards.spec.ts) initially found no library button and Save to album offscreen after Freeze. Both cameras now put the album immediately after the preview. Reducing space around the camera controls also brought Focus distance fully into view for a wide square portrait. The first return lost focus on WebKit. The gallery now explicitly focuses Postcards on close. Checks covered Escape, offline retrieval, keeping a gripped parcel and reopening an editor draft.

## Fewer guesses

- The editor says **Create 3D**. Home still offers Create with Start drawing or Draw new. **Guide** filters hints as well as adventures and challenges. Search Worlds for the mountain or try an unknown word for a visible empty result. The quick tour and tool hint yield to search results.
- **Actions → Abilities** puts Advanced rules beside the world effect with a cue to scroll. Build's **View** frames the world. Play's **Map** navigates it.
- In Play, **Build** opens the nearby quick tools, **Edit** returns to the editor and **Tips** shows movement help. **Pause** is beside Photo mode in the menu. The speed selector still supports slow motion.
- The first five discovery checks failed before implementation. A further phone check exposed the ambiguous Create tab. All six passed in touch WebKit, including Change world focus. Browser checks establish visibility and behaviour. Try the [unaided tasks](routes.md) on physical phones to evaluate comprehension.

## Review and retests

Independent review led to explicit gallery focus restoration, a successful Play transition check before leaving the library, search results without unrelated challenge prompts, and coverage of Change world. A repeated Escape check was racing the album read and sometimes closed the library itself. Waiting for the gallery to open before pressing Escape passed twice in each of WebKit and Chromium. The editor position test also caught Draft saved inheriting extra space for a failure label. That space is now reserved only when the label is present.

## A shorter route to a finished model

[Polish 3D and four comparisons](sculpt.md) follow the fox, whale, mug and robot from flat paint to a rounded body. Review added coverage for the second way in from Shape preview at 320 pixels and a check that Use shape cannot commit while looking at the original. The comparison screenshots predate the final Create 3D tab label.

## Combined verification

The production build and app type checks passed. Four tests timed out during concurrent browser work. All 2,295 unit tests passed with four workers and a 30 second ceiling. The three affected files then passed all 21 tests with the usual timeout and one worker. Chromium verified a first visit below 2,000,000 gzip response bytes through offline installation, startup with a stalled worker and offline play after closing the installer. The comparison images live only in the audit. Style review reported warnings across the scanned directories, including file complexity and existing test helper exports. No physical phone, live room or unaided player result is claimed here.

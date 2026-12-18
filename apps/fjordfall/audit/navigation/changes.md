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

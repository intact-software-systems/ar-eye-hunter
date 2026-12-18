# Finding your way in Fjordfall

The [phone audit](README.md) records the starting points. This page records the decisions and browser evidence for changes. Phone means a browser viewport with touch enabled. Physical devices and unaided player trials are still needed.

## Reachable controls

- [Cover and Me](worlds.md) use the available screen height, including after rotation.
- On a short landscape display, Follow fish overlapped Mute by eight pixels. Swimming controls now wrap below the top controls on narrow landscape displays. The demo still has a direct Back home.
- Editor layout rules reached into nested dialogs. Limiting them to the editor's own navigation row puts Touch, Layout and Offline back above Graphics, just as on Home.
- Phone players see Worlds, Play and Guide. The mountain also identifies Worlds by tooltip on desktop. Tap Draft saved in Create to open the working drafts in My library, then Go to save options for a separate version. Retry retains its save recovery action.

The three wayfinding tests first failed in WebKit on overlap, an offscreen Layout action and the missing Worlds label. All three passed after the changes, including following the fish, opening Workspace layout and finding Save draft at 320 × 568.

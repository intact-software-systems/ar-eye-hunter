# Finding your world

## Cover and Me

[Before the change](README.md), rotating the cover picker to 480 × 320 reduced both lists to eight pixels each. With a real postcard, WebKit reported only 14.6% of Automatic visible even after scrolling to it. The initial Me check also found all eight native selectors below the 44 pixel target.

The picture button now says **Cover**. One scrolling body holds the landmark and photo choices together. Close and Use on Continue remain reachable. The empty state describes how to take a postcard. The Me selectors use the same 44 pixel treatment as other workshop controls.

Seven phone WebKit checks passed across cover, home view and explorer. The rotation check uses 480 × 320, 568 × 320, 844 × 390, 390 × 844 and 320 × 568 and confirms the selected image appears on Continue. The tests also cover offline reopening, unavailable photos and name collisions. Physical device reach remains untested.

## Choosing and designing a world

The first two phone checks reproduced the missing **Worlds** destination and browser Back leaving the game from Design. The chooser now starts with featured adventures, preserving direct access to Rescue and landscapes. **Worlds** brings saved places and landscapes forward. **Back to featured** restores the full list even after filtering to My worlds.

**Design** and **My island** each take one step in browser history. Back to worlds, Escape and browser Back return from Design to the prior list, filter, scroll position and launch button. A nested template panel closes first. Reopening Design in this chooser retains the terrain settings and painted map. Close ends the session and the header explains the consequence. No drafts or browser history data are written to world saves.

The first layout pass left only 90% of Rescue visible at 568 × 320 and a narrow strip of landscape preview at 480 × 320. Reducing the chooser margins and putting the landscape beside its settings on short screens recovered the full Rescue button and a 124 pixel preview. The [navigation checks](../../../../tests/playwright/fjordfall/world-navigation.spec.ts) capture the 320 × 568 list and 480 × 320 designer. WebKit and Chromium exercised both Back paths and focus restoration. These are browser checks with emulated viewports.

After isolating chooser history from the other Home panels, 16 focused WebKit checks passed, including island creation, landscape changes, map undo, templates and the returning player's Rescue shortcut. Extending the checks to both visible Back and browser Back from My island, plus the nested template route and a scrolled Blank world card, passed all four WebKit and Chromium cases. At 320 × 568 the first landscape in Worlds starts around y=203 without scrolling.

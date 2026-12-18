# Finding your world

## Cover and Me

[Before the change](README.md), rotating the cover picker to 480 × 320 reduced both lists to eight pixels each. With a real postcard, WebKit reported only 14.6% of Automatic visible even after scrolling to it. The initial Me check also found all eight native selectors below the 44 pixel target.

The picture button now says **Cover**. One scrolling body holds the landmark and photo choices together. Close and Use on Continue remain reachable. The empty state describes how to take a postcard. The Me selectors use the same 44 pixel treatment as other workshop controls.

Seven phone WebKit checks passed across cover, home view and explorer. The rotation check uses 480 × 320, 568 × 320, 844 × 390, 390 × 844 and 320 × 568 and confirms the selected image appears on Continue. The tests also cover offline reopening, unavailable photos and name collisions. Physical device reach remains untested.

# Living gallery, versions and memories

[Imagination Challenge](README.md) · [Product plan](../../../../plans/active/fjordfall-the-magic-is-mine.md)

## 9A Living gallery

The frozen build offered a turntable for a single portrait. The offline
test could save and duplicate a trout but could not find Living gallery.
Open My library after saving a creation or draft. Choose a drawing,
pause it and turn it by hand. Back returns focus to the gallery button.

Only the selected exhibit has a preview canvas. It samples saved clips
on a separate mesh with no simulation, switches or world editor.
It cannot demonstrate a whole delivery line. Reduced motion starts
paused. Review caught a pause that could be lost when moving
between exhibits, so the dialog stays open while the drawing changes.

## 9B Then and now

Selecting a past version used to replace the card picture. The test
could reach version 2 of 3 but found no comparison. Past version now
puts the earliest saved drawing, selected front view and latest view
above Restore as new version. Review checked the single-object validation
for creations and drafts. There is no reconstruction of discarded strokes
before the first save. Versions saved with identical art still look alike.

| Paused motor | Past version at 320 × 568 |
| --- | --- |
| ![Trout on a motor](exhibit.png) | ![Three views beside one another](compare.png) |

WebKit and Chromium touch passed all eight combined gallery, comparison
and turntable checks. These included an unchanged exported home world
after playing a motor and a fourth save with version three recoverable.
Two existing short landscape portrait tests also failed on the frozen
WebKit build. Grouping library controls and keeping the expanded portrait
beside its title restored the first picture and Place a copy to view.
The focused gallery and portrait rerun passed all ten cases.

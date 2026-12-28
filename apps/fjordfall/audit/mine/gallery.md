# Living gallery, versions and memories

[Imagination Challenge](README.md) · [Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-magic-is-mine.md)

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

| Paused motor                                                                                                                                                     | Past version at 320 × 568                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Trout on a motor](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/exhibit.png) | [Three views beside one another](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/compare.png) |

WebKit and Chromium touch passed all eight combined gallery, comparison
and turntable checks. These included an unchanged exported home world
after playing a motor and a fourth save with version three recoverable.
Two existing short landscape portrait tests also failed on the frozen
WebKit build. Grouping library controls and keeping the expanded portrait
beside its title restored the first picture and Place a copy to view.
The focused gallery and portrait rerun passed all ten cases.

## 9C Memories

The baseline let a player save and order postcards, but the offline
story test stopped at Play story. Save photos, choose Add to story,
then arrange the pages. With two or more pages Read story offers Play
story. It replays the chosen frames in order at three seconds per page
and stops on the last. Players can pause, turn a page or go back at
any time. The replay is an opt-in slideshow, without video capture or
a second copy of the drawings. Changes to the pages change the replay.

An independent review checked timer cleanup on navigation and guest
copy. The first pass exposed a clipped warning when rotating the phone
after framing a photo. Bringing that warning into view restored both
browser checks. WebKit and Chromium touch passed all 22 focused album
and library postcard cases including replay, reordering, offline reopening
and deletion. Two more checks filled all eight spaces, rejected a ninth
save and verified both the original drawing and eight postcards after
reloading. The album also has a 24 MiB cap. Device storage pressure
and physical phones remain untested.

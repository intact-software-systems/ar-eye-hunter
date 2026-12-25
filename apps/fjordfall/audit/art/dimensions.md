# Combining outlines and following a path

## 7A and 7B · A second outline and a top view

In Create → Shape → Draw another view, the original painted side stays beside the drawing guide. Right end and Left end share one mirrored stencil. Top has its own history. The previous tool committed only the active stencil. Now each visible block has to pass both outlines, with one Apply and one undo. No new recipe is stored. Open the editor again to start with the saved volume.

Erase a stripe on an end, then narrow a boat from above with Width. Gold on the side shows the affected columns. A lost pixel is red and disables Apply. Undo stroke and Restore only affect the current view, so if a conflict remains, check the other view. Blank, out-of-guide, protected and colour-changing cuts retain the source until corrected.

## 7D · A tail or a ribbon

Choose Draw in space and pick an anchor. Line keeps the original one-block stroke. Ribbon spans three blocks across the drawing plane. Taper starts up to five blocks wide and narrows to one at its tip. Either can follow a bend in the Up or Across depth guide. Change the section after drawing to preview the same stroke again. Every added block and every neighbour goes through the existing part and layer protections. Crossing back through the path or overflowing the grid offers a correction. This is a planar sweep with depth, without a free-floating 3D cursor.

## Evidence

Three new unit cases failed first because the second stencil and both taper orientations were ignored. All 38 focused tests then passed, including a crossing, an overflowing edge and a locked neighbour outside the centre line. Independent reviews prompted clearer conflict recovery and a fix for hidden blocks incorrectly highlighted in a preview. The browser sailboat fixture now chooses Block and six layers explicitly because automatic shaping varied both. A paired Chromium capture of a stationary model while drawing and on release differed by at most two levels per colour channel. The test checks every channel within that tolerance and still verifies the exact saved blocks.

[Bow narrowed from above with the affected columns shown in gold](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/bow.png)
[Changing a two-step path to Taper before Apply](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/taper.png)

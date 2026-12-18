# Shape family · 5A–D

On a new solo drawing, open **Shape → Shape family**. The original trout
previously had no way to compare a fish body with flat vehicle panels.
The new picker starts with one local guess using proportions, occupied
area, openings and mirrored colours. Sparse marks default to Freeform.
Bird remains a manual choice because a wide wing and a tail can have the
same outline. Nothing starts moving. Cancel keeps the draft.

Compare the depth of the same paint under Soft toy, Creature, Bird, Fish
or Plant. Tap a colour to thin just its connected patch. Vehicle narrows
the roof, Robot narrows joints and Building preserves slabs. Vessel needs
a painted rim. It carves an elliptical cavity within sixteen layers and
leaves the handle outside the cut. Start with a straight-sided body and
a separate handle below the rim. A curved vase needs a profile.

The initial missing-control and missing-module tests failed. Review found
that an interior row could leave a cap above the opening. Added a top-edge
check and floor check. Four unit cases cover all ten choices, a separate
handle, a repeated colour, the rim and floor. At 320 × 568 both WebKit and
Chromium cancelled Fish, applied Vehicle, undid it, applied it again and
placed it. The exported object retained the paper grid and crisp panels.
The editor checks existing paint, layers, parts and prior block edits before
offering a rebuild. Undo the body choice before trying another family.

## Spin a profile · 7C

Draw a line down one side of the paper. Choose **Shape family → Spin a
profile** and tap to move the dashed centre line. Each row takes the
outermost mark as its radius and colour. Wide profiles compress to the
available depth. The drawing under the new blocks stays intact. Adjust Wall,
toggle Open rim or turn the preview before applying. The guide is temporary.

The first implementation spun disconnected rings at sharp shoulders. Review
led to a failing stepped-profile case. Adjacent rings now have to share
support. Three unit cases cover support, clipping, gaps, wall thickness,
a sealed base and open or closed tops. WebKit and touch Chromium placed the
vase and exported its original 25 painted cells, opposite wall and hollow
centre. The test reads the placed object's sketch directly because the
world's current paper may have cleared after placement.

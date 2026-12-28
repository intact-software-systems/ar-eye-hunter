# Beautiful Without Trying

[The twelve drawings](README.md) · [The Magic Is Mine](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-magic-is-mine.md)

## A trustworthy first shape

The initial side view showed the fin as thick as the belly. The butterfly
looked like a single solid lozenge. These are automatic first results
before visiting Try shapes, with WebKit at 390 × 844, reduced motion
and the camera settled on Right. See the challenge sheets for the paper,
front and rear markings.

| Before                                                                                                                                                              | After                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Broad fin](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/fish-thick.jpg)        | [Thin fin with flared root](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/fish-taper.jpg)      |
| [Thick wings](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/butterfly-thick.jpg) | [Thin wings around a spine](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/butterfly-taper.jpg) |

1. **Volume.** A broad upper patch with its own ink and a wider body below
   gets a thinner tip. For a narrow central spine between matching lobes
   the two sides taper outwards. This uses the largest connected body.
   A detached dot initially shifted the symmetry axis in a review case.
   The additional failing test now passes. Each original fixture measured
   16 blocks at its sample point and now measures at most four. The tests
   compare the entire projection with the source, including a hole and a
   detached mark. The square-corner guard still protects buildings.
2. **Alternative shapes.** Use Try shapes, Round, My original and Tapered.
   Try Deep band for a chair and Fan out for an octopus. The existing
   choices and offline undo checks passed. These controls also let a maker
   reject an unwanted automatic interpretation.
3. **Proportions.** Shape by touch already permits a local Puff, a sideways
   pull or Curl. The phone checks include dragging a tip, cancelling and
   repeating by keyboard, then unlinking a pair to keep one edge crooked.
   The 12 shape and comparison journeys passed.

## Details and joints

- **Face.** Animate → Face starts an optional preview. Tap to move the
  butterfly or use left and right arrows. Tap the same place again or
  press Enter to release it. The visitor is temporary. Personality and
  fixed gaze still affect how the eyes respond. The still-preview check
  detected a change in the scene with the caption excluded. Cancel and
  Place left the model without a face. No face is automatically assigned.
- **Paint.** Try finishes now offers Jelly and Feathers in Material finish
  alongside glass and metal. Wild remains the shortcut for Feathers.
  Jelly starts on the largest unlocked ink so a small painted eye keeps
  its colour. Choosing a particular colour overrides the suggestion.
  The test turns the trout at dusk and checks one Jelly ink after placement.
  This uses the existing glossy Jelly shader. Transparency remains a
  separate material control.
- **Join.** Shape by touch → Shape gesture → Soft join spans small gaps
  between two painted ends. It flares where the parts meet. Join keeps
  the slimmer, straight connector. Both now work horizontally as well as
  vertically. A test first found a horizontal drag left an empty gap.
  The two results now differ at the shoulders and keep their centre
  narrow. Existing blocks win, including hidden parts. Shape protection
  and the Play pivot check still run before accepting a change.

The first browser probes could neither select Feathers by name nor point
the visitor at a tap. Both passed after the changes. The face and finish
run passed 25 WebKit checks. A final 22 checks in touch Chromium and WebKit
covered pointing, painting, joining across a split, undo, redo and placement.

The shape rules are suggestions. An unmarked fin, radically asymmetric
wings or several disconnected lobes can still need manual shaping.
No physical phone, blind matching by first-time makers or subjective
preference is inferred from these captures.

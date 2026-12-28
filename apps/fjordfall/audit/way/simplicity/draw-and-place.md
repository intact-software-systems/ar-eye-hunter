# Drawing and placement · second pass

The feature freeze stays in place. Real phone, iPad and unaided first-time human sessions remain pending.

## Evidence before changes

[Earlier software attempts](anywhere.md) missed the hand-drawn fish on all four layouts. On the merged build fb79c3753, two more independent players on desktop and portrait phone chose Try the trout and added a stripe. They reached water 6.84 m and 7.34 m from the rock. Ahead remained visible as they tried to get closer. Neither created the requested fish from scratch.

With just the paper change, another portrait attempt drew the fish in five strokes. The player reached nearby water, stalled at 6 m and correctly predicted that swimming did not change home. All three fish attempts needed keys to choose a landmark. The native menu does not appear in the screenshot driver. This is insufficient evidence to replace a device picker.

On the unchanged landscape phone build the bird player chose Choose world and selected the current Archipelago. This opened the same copy preview as Preview here. Two Back actions led to Keep for later, Place preview and Free. The original perched at (4.7, 9.4) and flew at 19 km/h. The player was unsure which pine matched the reference.

## Choices

[Decision FJ181](../../../../../docs/decisions/fjordfall/fj181.md) keeps the direct drawing surface, puts the trout with the other starters and distinguishes a local copy from other destinations. The explicit starter choice costs an extra tap. Swimming to nearby water and guiding towards a landmark now have distinct feedback. Saving a home stays explicit.

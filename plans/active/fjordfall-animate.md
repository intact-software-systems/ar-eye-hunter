# Animate a Fjordfall creation

## Goal

A player with a fresh drawing can make it move in seconds. A player who has already made a tail swing can make the entire fish bob without losing that tail. Keep the three workspaces in FJ17 and offer Animate as a dedicated object tab in Create and Build. Preserve Parts for selecting blocks and the existing numeric timeline for precise edits. Work in draft PR #1181 with no release handoff. The proposed world chooser is a separate design.

## Authoring and playback

1. Add Whole creation and named part targets, six moving preset samples, preview and editable playback controls. Opening the panel and watching a sample never change the object. Applying a preset creates or updates a single target through Studio.update. Make automatic playback the first default. Respect reduced motion. Keep previews local, reset on switching, and preserve Undo.
2. Give the whole creation a non-owning animation track in the existing parts list. Discriminate it explicitly, require an empty block list, validate uniqueness, count it against the existing limit and keep it separate from block selection. Keep old worlds valid. Reuse clip bounds and part ID remapping. Render the parent transform around a block pivot after local part transforms, including mounted camera transforms. Keep collision shapes at rest for cosmetic motion. Preserve the track through reshaping. Test simultaneous movement, invalid inputs, save and copy. Older builds can reject new animation records, so export before downgrading.

## Direct manipulation and triggers

- Let players pick a visible pivot in 3D and see its position. A missed tap or cancellation leaves the previous pivot intact. Offer automatic playback, interaction, contact and approach with clear labels. Use existing animation start ticks and existing player event semantics. Keep manual rule control possible. Test the first trigger, repeated contact and returning to the area.
- Record a mouse or touch drag as timed translation keys with live feedback. Bound duration, offsets and key count, offer review and discard, and save a single undoable clip only on confirmation. Retain key editing, speed, looping and direction. Stop capture on cancellation or leaving the tool. Never persist pointer or temporary preview state.
- In Build draw a path directly over the landscape for a placed creation. Resolve terrain points using scene picking, show the route, allow correction and cancellation, and save through the existing Move ability. Respect the 32-point limit and movement conflicts. Explain in Create that placing first enables world paths. Preview the result in Play with the existing route simulation.

## Review and acceptance

Use strict red, green and refactor cycles, with review and fixes between phases. Test the observable behavior through domain tests and Playwright controls on desktop, tablet and phone. Check clip and path validation, cancellation, first-person play, existing Parts, Try, save/reload, camera and copy behavior. Review ID ownership, cleanup, gesture isolation, responsive fit and compatibility. No new synchronization lane, database write or server authority. Test the affected app, build, formatting, structure and style before publication. Remove this active plan when complete and retain a permanent link to this revision in the PR.

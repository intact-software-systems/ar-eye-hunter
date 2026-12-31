# My First Friend v3 — Living Clay

## Product plan

A player who has never modelled in 3D can make a strange animal, change its body with confidence and discover something the two of them can do together. The best sign of success is that the player goes back to drawing because they have another idea.

This is the final planned standalone generation before an integration decision. Keep My First Friend v2 available as the reference. Keep production frozen. Prototype evaluation does not authorize a migration or release.

## The first five minutes

| Moment        | What the player does                                              | How the game responds                                                                                                            |
| ------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Curiosity     | A little explorer approaches wobbling clay and touches it.        | The camera comes closer. The explorer and shoreline remain recognizable.                                                         |
| Ownership     | Draw a lopsided loop or a crooked line.                           | A forgiving seam preview closes a plausible gap. An open line can puff up by choice. Preserve asymmetry and the original stroke. |
| Confidence    | Pull a tall ear, bend its tip, press a hollow and paint a stripe. | Show the area that will move. Keep the join soft, the paint attached and the far side still. Undo one intention at a time.       |
| Recognition   | Add a mismatched ear and wake the animal.                         | A twitch, blink or hesitant step acknowledges the particular shape. Freeze motion beneath the hand. Let odd anatomy work.        |
| Companionship | Touch the path, then hold the friend to make another change.      | Keep both characters in frame. A short touch shows affection. Holding brings the same friend closer. Offer visible equivalents.  |
| Discovery     | Notice a luminous flower across a narrow channel.                 | The friend looks between the flower and player. Wait for an idea. Reward a successful crossing with a shared discovery.          |

## One creative language

Start with a finger, Pencil or mouse. Draw from open space to make a body. Let a contrasting stroke on the surface paint and a stroke leaving it grow a feature. A deliberate grab stretches existing clay. Show the grab before deformation. A second contact cancels the pending edit and controls the camera. Never move the camera unexpectedly under a drawing hand. Release commits once. Cancellation, interruption and undo must be safe.

If a gesture is ambiguous, preview the smallest reversible interpretation. Keep Undo within reach. A tap or keyboard alternative must exist for actions that depend on holding, pinching or dragging. Keep controls clear of the stroke and safe areas, including compact landscape screens. Respect reduced motion without removing gameplay cues.

| Help             | When it appears     | What the player controls                                                                       |
| ---------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| Quiet assistance | Always              | Close small gaps, steady jitter and blend joins. Preserve deliberate quirks.                   |
| Sparkle          | On request          | Preview one suggestion such as a matching wing directly on the creature. Keep, ignore or undo. |
| Guided making    | Only when requested | Demonstrate one gesture on the current shape. Let the player depart from it at any time.       |

Help runs locally. No model service, account-dependent gameplay, compulsory lesson, currency, tool catalogue or multiplayer expansion.

## The Other Island

Build one short encounter with three independent solutions. A broad pair of wings or fins lets the friend help the explorer travel. A stroke connecting the shores previews a walkable bridge. Pulling patches of water raises stepping stones. Each route must carry both characters across and back. The player may combine ideas, change their mind or walk away. If undo removes support, return both to safe ground without deleting their work.

Use simple environmental reactions to make the consequences legible. A wing catches air, a bridge meets the shore, water recedes around rising land. Let the creature remember the flower across a local reload. No penalty for leaving. Defer a larger ecosystem until the encounter earns it.

## Evidence for an integration decision

Proposed thresholds are design targets. No physical trials have yet been credited. Compare v2 and v3 on real phones and iPads, including the least capable supported device. Counterbalance which build people see first. Record first exposure separately. Include finger, optional Pencil, desktop pointer, keyboard and reduced motion. Observe without coaching or collecting identifying information.

- Recruit at least five first-time players per mobile device class for v3. Give only the invitation “Make a friend and see what you can discover.” Record the first hesitation, wrong gesture, recovery and any request for help.
- Aim for four of five in each group to discover creation within 15 seconds, make a recognizable body within 30 seconds and wake it within two minutes. Check whether they can reshape deliberately and recover a mistake unaided.
- Observe spontaneous return to drawing before prompting a crossing. Aim for four of five to find a crossing without coaching. Separately verify every route, including safe retreat. Ask which feature feels like theirs and what they would make next.
- Treat lost work, trapped players, unusable touch controls or sustained performance below the agreed floor as blockers. Preserve failures and raw counts. A small trial guides iteration and cannot establish universal satisfaction.

After the trial, audit Fjordfall's existing entry points, vocabulary, tools, accessibility, world placement and saved creations. Map each to keep, consolidate, replace or investigate. Prove compatibility and a rollback path in a separate integrated build. Keep a single obvious route into creation. The maintainer decides whether to lift the freeze.

See the [implementation plan](fjordfall-living-clay-implementation.md) for experiments and exit criteria.

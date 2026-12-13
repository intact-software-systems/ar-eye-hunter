# Named items and cosmetic interactions

### GA8

- Date: 2026-12-12
- Status: In force
- Other entries: extends GA7
- Question: How can an explorer hold a light and signal an interaction once during a download or change of detail?
- Options: Move every descendant of a hand and watch rendered poses, or register items on the placement and observe movement through the clip midpoint.
- Decision: A placement owns the items it accepts by joint name. It binds them to the current rig, hiding unresolved items. Each rig keeps its own children. Count each uninterrupted crossing of the Interact midpoint on the motion clock. A rendered light shows the current pulse only. The count can advance even when there is no visible pose.
- Ownership: Shared playback owns the cosmetic count. Game state, commands and replay never read it to make a decision.
- Reason, as the plan states it: A natural hand child can be part of the skeleton. A rendered frame can skip a whole interaction.
- Code and tests: `packages/game-assets/model-placement.ts`, `packages/game-assets/model-motion.ts`, `packages/game-assets/place-explorer.ts`, `packages/tests/game-assets/`
- Source: [Sockets and events plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/756dcebc5a8d2b655df51383ef633ffbca35942d/plans/active/rallar-3d-sockets-and-events.md), [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)

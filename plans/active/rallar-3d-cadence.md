# Adapt rendered detail to sustained frame cost

[Phase four](rallar-3d-product.md) · slices 25 and 26 · draft #1183

The fixed 1280 × 720 Metal route sustained 100 actors at 16.7 ms median p95,
with 109 p95 draws. In a 15-second comparison, Low cut transfer from 3,297,896
to 233,460 bytes. A separate 12-second replay at each of 16.67, 48, 75 and
16.67 ms left AdaptiveModels on Ultra throughout. Neither the camera nor
device hints measure sustained pressure. Use an opt-in policy in game-assets.
No changes to shared timing, motion clocks, player input, networking or simulation.
The controller owns the Studio route integration, changing light along the route,
measurements, guide and decisions. Retain the fixed route as a control by
sampling no frame intervals. Test first for fixes. Revert host integration before
the policy if pacing or gameplay regresses.

## Task 1: Respond to sustained slow and recovered frames

Add a per-collection observation API to AdaptiveModels taking measured render
spacing in milliseconds and a target frame interval. Hosts can opt in by
supplying observations before update. Keep the existing quality/device resolution
as the ceiling. Step down one tier only on sustained missed budgets, step back
up more slowly after headroom, avoid flapping near target. Ignore invalid samples,
avoid isolated stalls or background pauses changing tier. Reset observations
and tier on requested quality change. Do not force expensive effects on Auto.
Keep explicit Ultra effects consistent with the resolved tier including restoration.
Existing callers without samples must stay fixed. Reuse shared timing/statistics
only where the semantics match. Test exact traces, noise, invalid input, manual
caps, GPU ceiling, visible level changes and resource transitions. Scope package
and tests only. Communicate API and thresholds early.

## Task 2: Feed both live game views

On Auto, feed the shared observation API from actual rendered intervals in
the arena and Relic. Use a 30 fps floor (33.33 ms interval) with tolerance for
Relic's deliberate 45 Hz cap, observed 33.4 ms cadence on a 60 Hz display and
jitter. Measure wall time between live draws. Relic motion deltas explicitly
exclude cap skips, so keep that clock separate. Reset on inactivity and ignore
terminal or isolated redraws. Leave explicit game choices fixed. Use shared
sampling semantics across both hosts and avoid a second clock where one
already exists. Do not modify the shared frame loop. Prove ordinary capped
cadence, slow sustained and recovery, idle and terminal cases with controlled
time in focused game tests. Scope game scenes, shared game-assets if necessary
and affected tests. Keep game and replay state independent.

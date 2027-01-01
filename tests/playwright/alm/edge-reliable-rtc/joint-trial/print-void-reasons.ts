import { computeJointTrialVoidReasons } from './compute-joint-trial-void-reasons.ts';
import { readJointTrialRun } from './read-joint-trial-run.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-void-reasons.ts <run files>` prints one JSON
 * line for each run: why it is void, and nothing of the marks, which nobody looks at before the last round.
 */
for (const path of process.argv.slice(2)) {
    const { run, origin: { way } } = readJointTrialRun(path);
    console.log(JSON.stringify({ run: path, way, voidReasons: computeJointTrialVoidReasons(run) }));
}

import { computeAloneFigures } from './compute-alone-figures.ts';
import { readJointTrialRun } from './read-joint-trial-run.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-alone-figures.ts <run files>` prints one
 * JSON line for each run of a room without the server's help. Truth, resends and the busiest page are with
 * `print-joint-trial-figures.ts`, which reads the same files.
 */
for (const path of process.argv.slice(2)) {
    const { run, origin, rowsNotes } = readJointTrialRun(path);
    console.log(JSON.stringify({ run: path, ...origin, alone: computeAloneFigures(run, rowsNotes) }));
}

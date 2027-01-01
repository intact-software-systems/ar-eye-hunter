import { computeJointTrialFigures } from './compute-joint-trial-figures.ts';
import { readJointTrialRun } from './read-joint-trial-run.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-joint-trial-figures.ts <run files>` prints
 * one JSON line of figures for each run and, after it, one for each truth case. It reads what the trial writes or the same
 * packed with Brotli, and what lies beside a run: its `.rows.jsonl`, and the `.origin.json` that says which way it was.
 */
for (const path of process.argv.slice(2)) {
    const { run, origin, rowsNotes } = readJointTrialRun(path);
    const { figures, cases } = computeJointTrialFigures(run, rowsNotes);
    console.log(JSON.stringify({ run: path, ...origin, figures }));
    cases.forEach((truthCase) => console.log(JSON.stringify({ run: path, way: origin.way, truthCase })));
}

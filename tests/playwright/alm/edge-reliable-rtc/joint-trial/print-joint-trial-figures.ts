import { existsSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeJointTrialFigures } from './compute-joint-trial-figures.ts';
import type { RowsNote } from './compute-row-figures.ts';
import type { WayOrigin } from './way-trees.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-joint-trial-figures.ts <run files>` prints
 * one JSON line of figures for each run and, after it, one for each truth case. It reads what the trial writes or the same
 * packed with Brotli, and what lies beside a run: its `.rows.jsonl`, and the `.origin.json` that says which way it was.
 */
const NO_ORIGIN = { way: 'not recorded', commit: 'not recorded', productHash: 'not recorded' };

for (const path of process.argv.slice(2)) {
    const run = JSON.parse(readText(path)) as EdgeTrialRun;
    const toBeside = (ending: string) => path.replace(/\.json(\.br)?$/, `${ending}$1`);
    const origin = existsSync(toBeside('.origin.json'))
        ? JSON.parse(readText(toBeside('.origin.json'))) as WayOrigin
        : NO_ORIGIN;
    const { figures, cases } = computeJointTrialFigures(run, readRowsNotes(toBeside('.rows.jsonl')));
    console.log(JSON.stringify({ run: path, ...origin, figures }));
    cases.forEach((truthCase) => console.log(JSON.stringify({ run: path, way: origin.way, truthCase })));
}

function readRowsNotes(path: string): readonly RowsNote[] | undefined {
    return existsSync(path)
        ? readText(path).trim().split('\n').map((line) => JSON.parse(line) as RowsNote)
        : undefined;
}

function readText(path: string): string {
    const file = readFileSync(path);
    return (path.endsWith('.br') ? brotliDecompressSync(file) : file).toString();
}

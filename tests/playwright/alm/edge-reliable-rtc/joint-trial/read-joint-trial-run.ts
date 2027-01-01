import { existsSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import type { RowsNote } from './compute-row-figures.ts';
import type { WayOrigin } from './way-trees.ts';

export interface RecordedJointTrialRun {
    readonly run: EdgeTrialRun;
    /** Its fields read `not recorded` for a run without its `.origin.json`. */
    readonly origin: Readonly<Record<keyof WayOrigin, string>>;
    /** Undefined when the rows were not counted. */
    readonly rowsNotes: readonly RowsNote[] | undefined;
}

const NO_ORIGIN = {
    way: 'not recorded',
    checkout: 'not recorded',
    commit: 'not recorded',
    productHash: 'not recorded'
};

/** Reads what the trial writes or the same packed with Brotli, and what lies beside a run. */
export function readJointTrialRun(path: string): RecordedJointTrialRun {
    const toBeside = (ending: string) => path.replace(/\.json(\.br)?$/, `${ending}$1`);
    const [originPath, rowsPath] = [toBeside('.origin.json'), toBeside('.rows.jsonl')];
    return {
        run: JSON.parse(readText(path)) as EdgeTrialRun,
        origin: existsSync(originPath) ? JSON.parse(readText(originPath)) as WayOrigin : NO_ORIGIN,
        rowsNotes: existsSync(rowsPath)
            ? readText(rowsPath).trim().split('\n').map((line) => JSON.parse(line) as RowsNote)
            : undefined
    };
}

function readText(path: string): string {
    const file = readFileSync(path);
    return (path.endsWith('.br') ? brotliDecompressSync(file) : file).toString();
}

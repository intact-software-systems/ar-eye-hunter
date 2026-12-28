import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { ControlSnapshotPersistence } from '../control-snapshot-persistence.ts';

const UNENDED_RUN_SWEEP_INTERVAL_MS = 60_000;

export interface UnendedRunSweepInput {
    readonly persistence: Pick<ControlSnapshotPersistence, 'removeUnendedRuns'>;
    readonly timers: Timers;
}

/**
 * The only place that removes a run for its silence. Every agent of a restored run counts as gone, so the first look
 * comes an interval after the start, when the browsers are back. Answers the stop of the sweep.
 */
export function startUnendedRunSweep({ persistence, timers }: UnendedRunSweepInput): () => void {
    return startRepeating({
        timers,
        intervalMs: UNENDED_RUN_SWEEP_INTERVAL_MS,
        firstRun: 'after-interval',
        run: () => persistence.removeUnendedRuns()
    });
}

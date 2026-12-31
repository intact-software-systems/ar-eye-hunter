import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';

import type { StateEventRetention } from './state-event-retention.ts';

export interface StartStateEventRetentionInput {
    readonly enqueue: (command: StateEventRetention.Command) => Promise<void>;
    readonly timers: Timers;
    readonly now: () => number;
    readonly onFailure: (error: Error) => void;
    readonly intervalMs: number;
}

/** One command for each event table and interval; stop cancels the next run and drains the current one. */
export function startStateEventRetention(input: StartStateEventRetentionInput): () => Promise<void> {
    return startDrainableRepeating({
        timers: input.timers,
        intervalMs: input.intervalMs,
        firstRun: 'after-interval',
        retryBackoff: { baseMs: input.intervalMs, maxMs: input.intervalMs * 4 },
        onFailure: input.onFailure,
        run: () => enqueueStateEventRetention(input)
    });
}

async function enqueueStateEventRetention(input: StartStateEventRetentionInput): Promise<void> {
    const nowEpochMs = input.now();
    const observedAtEpochMs = nowEpochMs - nowEpochMs % input.intervalMs;
    await input.enqueue({ table: 'group', observedAtEpochMs });
    await input.enqueue({ table: 'client', observedAtEpochMs });
}

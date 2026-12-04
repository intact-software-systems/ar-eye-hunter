import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

export interface RtcTopologyReplayServiceScheduler {
    /** Elapsed-time clock: the failure log only subtracts its readings, so a wall-clock step must not move it. */
    nowMs(): number;
    repeat(task: () => void, intervalMs: number): () => void;
    yield(): Promise<void>;
}

export function rotateRtcTopologyReplayPublishers<T>(
    values: readonly T[],
    offset: number
): readonly T[] {
    if (values.length < 2 || offset === 0) {
        return values;
    }
    return [...values.slice(offset), ...values.slice(0, offset)];
}

const timers = createDefaultTimers();

export const defaultRtcTopologyReplayScheduler: RtcTopologyReplayServiceScheduler = {
    nowMs: () => performance.now(),
    repeat: (task, intervalMs) => startRepeating({ timers, intervalMs, firstRun: 'after-interval', run: task }),
    yield: () => new Promise<void>((resolve) => timers.schedule(resolve, 0))
};

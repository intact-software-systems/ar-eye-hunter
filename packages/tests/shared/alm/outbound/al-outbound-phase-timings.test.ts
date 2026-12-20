import { describe, expect, it } from 'vitest';

import { ALOutboundPhaseTimings } from '@shared/alm/outbound/al-outbound-commit-phases.ts';

/** A clock each phase moves by its own cost, and a store whose round trips each read phase makes. */
interface TimedStep {
    readonly clock: { nowMs: number; };
    readonly store: { readOperationCount: number; };
}

function createTimedStep(): TimedStep {
    return { clock: { nowMs: 1_000 }, store: { readOperationCount: 0 } };
}

function createPhaseTimings(step: TimedStep): ALOutboundPhaseTimings<'read' | 'write'> {
    return new ALOutboundPhaseTimings({
        nowMs: () => step.clock.nowMs,
        getReadOperationCount: () => step.store.readOperationCount
    });
}

describe('the phase timings of one outbound step', () => {
    it('sums each phase over its runs, a failed run included, and returns each run\'s result unchanged', async () => {
        const step = createTimedStep();
        const timings = createPhaseTimings(step);

        const read = await timings.timeRead('read', async () => {
            step.clock.nowMs += 3;
            step.store.readOperationCount += 2;
            return 'read-result';
        });
        await expect(timings.time('write', async () => {
            step.clock.nowMs += 5;
            throw new Error('write failed');
        })).rejects.toThrow('write failed');
        await timings.time('write', async () => {
            step.clock.nowMs += 7;
            // A round trip outside a read phase is not the step's read.
            step.store.readOperationCount += 1;
        });

        expect(read).toBe('read-result');
        expect(timings.getDurationMs('read')).toBe(3);
        expect(timings.getDurationMs('write')).toBe(12);
        expect(timings.getReadOperationCount()).toBe(2);
    });
});

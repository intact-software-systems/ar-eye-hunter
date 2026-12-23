import type { RallarFacade } from '@shared-web/browser/rallar.ts';

/** Compares a deadline with a server time the test knows exactly, so none overlaps, and refuses what the facade refuses. */
export function compareTestDeadline(readServerEpochMs: () => number): RallarFacade['compareDeadline'] {
    return (deadlineEpochMs) => {
        if (!Number.isSafeInteger(deadlineEpochMs) || deadlineEpochMs < 0) {
            throw new RangeError('Deadline must be a nonnegative safe integer epoch in milliseconds.');
        }
        return readServerEpochMs() >= deadlineEpochMs ? 'at-or-after' : 'before';
    };
}

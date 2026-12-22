import type { RallarFacade } from '@shared-web/browser/rallar.ts';

/** Compares a deadline with a server time the test knows exactly, so no comparison overlaps. */
export function compareTestDeadline(readServerEpochMs: () => number): RallarFacade['compareDeadline'] {
    return (deadlineEpochMs) => readServerEpochMs() >= deadlineEpochMs ? 'at-or-after' : 'before';
}

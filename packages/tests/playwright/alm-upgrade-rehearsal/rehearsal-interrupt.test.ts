import { describe, expect, it } from 'vitest';

import {
    computeRehearsalInterruptStep,
    RehearsalInterrupted,
    toRehearsalInterruptedStart
} from '../../../../tests/playwright/alm-upgrade-rehearsal/rehearsal-interrupt.ts';

describe('the rehearsal\'s interrupt', () => {
    it('stops what was started on the first signal and remembers it', () => {
        expect(computeRehearsalInterruptStep(null, 'SIGINT')).toEqual({ interruptedBy: 'SIGINT', step: 'stop' });
    });

    it('kills what is left on a later signal, keeping the first, so the run still unwinds and drops its database', () => {
        expect(computeRehearsalInterruptStep('SIGINT', 'SIGTERM')).toEqual({ interruptedBy: 'SIGINT', step: 'kill' });
    });

    it('refuses a start once interrupted with a typed abort naming what did not start', () => {
        const refusal = toRehearsalInterruptedStart('SIGTERM', 'the new API');

        expect(refusal).toBeInstanceOf(RehearsalInterrupted);
        expect(refusal?.signal).toBe('SIGTERM');
        expect(refusal?.message).toBe('The rehearsal was interrupted by SIGTERM; the new API does not start.');
    });

    it('lets a start go ahead when not interrupted', () => {
        expect(toRehearsalInterruptedStart(null, 'the new API')).toBeNull();
    });
});

import { describe, expect, it } from 'vitest';

import {
    isOperatorReloadSafePoint,
    type OperatorReloadSafePointInput
} from '../../../apps/rallar-black-box/src/app/is-operator-reload-safe-point.ts';

const IDLE: OperatorReloadSafePointInput = {
    authBusy: false,
    runtimeBusy: false,
    runState: 'waiting',
    connected: false,
    controlState: 'idle'
};

describe('the black-box operator page reload safe point', () => {
    it('is a page with nothing in flight, held or shown that never joined a run as an agent', () => {
        const at = (input: Partial<OperatorReloadSafePointInput>) => isOperatorReloadSafePoint({ ...IDLE, ...input });

        expect(at({})).toBe(true);
        expect(at({ runState: 'reset' })).toBe(true);
        expect(at({ authBusy: true })).toBe(false);
        expect(at({ runtimeBusy: true })).toBe(false);
        for (const controlState of ['connecting', 'registered', 'reconnecting', 'disconnected', 'failed'] as const) {
            expect(at({ controlState })).toBe(false);
        }
    });

    it('is not a page that still holds a finished command\'s connection or shows its run', () => {
        const at = (input: Partial<OperatorReloadSafePointInput>) => isOperatorReloadSafePoint({ ...IDLE, ...input });

        expect(at({ runState: 'passed', connected: true })).toBe(false);
        expect(at({ connected: true })).toBe(false);
        for (const runState of ['running', 'passed', 'failed', 'cancelled'] as const) {
            expect(at({ runState })).toBe(false);
        }
    });
});

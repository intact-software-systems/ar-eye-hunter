import { describe, expect, it } from 'vitest';

import { isOperatorReloadSafePoint } from '../../../apps/rallar-black-box/src/app/is-operator-reload-safe-point.ts';

describe('the black-box operator page reload safe point', () => {
    it('is a page with nothing in flight that never joined a run as an agent', () => {
        const at = (input: Partial<Parameters<typeof isOperatorReloadSafePoint>[0]>) =>
            isOperatorReloadSafePoint({ authBusy: false, runtimeBusy: false, controlState: 'idle', ...input });

        expect(at({})).toBe(true);
        expect(at({ authBusy: true })).toBe(false);
        expect(at({ runtimeBusy: true })).toBe(false);
        for (const controlState of ['connecting', 'registered', 'reconnecting', 'disconnected', 'failed'] as const) {
            expect(at({ controlState })).toBe(false);
        }
    });
});

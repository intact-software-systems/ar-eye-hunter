import { describe, expect, it } from 'vitest';

import { isWorkshopReloadSafePoint } from '../../../../apps/dropworks/src/multiplayer/is-workshop-reload-safe-point.ts';

describe('the Dropworks reload safe point', () => {
    it('is a finished round the seat shows, never a drawing or running one, nor a seat waiting for its round', () => {
        expect(isWorkshopReloadSafePoint({ mode: 'finished' })).toBe(true);
        expect(isWorkshopReloadSafePoint({ mode: 'drawing' })).toBe(false);
        expect(isWorkshopReloadSafePoint({ mode: 'running' })).toBe(false);
        expect(isWorkshopReloadSafePoint(undefined)).toBe(false);
    });
});

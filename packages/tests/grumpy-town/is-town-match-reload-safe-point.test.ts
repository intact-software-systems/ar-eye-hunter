import { describe, expect, it } from 'vitest';

import {
    isTownMatchReloadSafePoint,
    type TownMatchReloadSafePointInput
} from '../../../apps/grumpy-town/src/match/is-town-match-reload-safe-point.ts';

describe('the Grumpy Town reload safe point', () => {
    it('is a settled lobby whose director holds no open round clock, never a countdown, round or its result', () => {
        const at = (input: Partial<TownMatchReloadSafePointInput>) =>
            isTownMatchReloadSafePoint({ settledLobby: true, isDirector: false, roundClockOpen: false, ...input });

        expect(at({})).toBe(true);
        // Only a lobby settles: a countdown, a round and its finished or interrupted result never do.
        expect(at({ settledLobby: false })).toBe(false);
        // A director's rematch opens the lobby while its close of the ended round's clock may still be in flight.
        expect(at({ isDirector: true, roundClockOpen: true })).toBe(false);
        expect(at({ isDirector: true, roundClockOpen: false })).toBe(true);
        expect(at({ isDirector: false, roundClockOpen: true })).toBe(true);
    });
});

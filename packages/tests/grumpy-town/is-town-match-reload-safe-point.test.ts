import { describe, expect, it } from 'vitest';

import {
    isTownMatchReloadSafePoint,
    type TownMatchReloadSafePointInput
} from '../../../apps/grumpy-town/src/match/is-town-match-reload-safe-point.ts';
import { createTownMatch, type TownMatchState } from '../../../apps/grumpy-town/src/match/town-match.ts';

const lobby = createTownMatch('match-one', [
    { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' },
    { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' }
]).right!;

function inPhase(phase: TownMatchState['phase']): TownMatchState {
    return { ...lobby, phase };
}

describe('the Grumpy Town reload safe point', () => {
    it('is a settled lobby, or an ended round whose director closed its round clock', () => {
        const at = (input: Partial<TownMatchReloadSafePointInput>) =>
            isTownMatchReloadSafePoint({
                match: lobby,
                settledLobby: false,
                isDirector: false,
                roundClockOpen: false,
                ...input
            });

        expect(at({ settledLobby: true })).toBe(true);
        expect(at({ settledLobby: false })).toBe(false);
        expect(at({ match: undefined, settledLobby: true })).toBe(false);
        for (const phase of ['countdown', 'playing'] as const) {
            expect(at({ match: inPhase(phase), settledLobby: true })).toBe(false);
        }
        for (const phase of ['finished', 'interrupted'] as const) {
            expect(at({ match: inPhase(phase) })).toBe(true);
            expect(at({ match: inPhase(phase), isDirector: true, roundClockOpen: true })).toBe(false);
            expect(at({ match: inPhase(phase), isDirector: true, roundClockOpen: false })).toBe(true);
        }
    });
});

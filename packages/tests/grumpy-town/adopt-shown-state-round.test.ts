import { expect, it } from 'vitest';

import type { TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { TownMatchRound } from '../../../apps/grumpy-town/src/match/town-match-round.ts';
import { createTownMatch } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { toHostedRoomView } from './hosted-room-view.ts';

const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };
const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };

it('takes over a shown round only once the clock can tell whether its own seat has expired', () => {
    let deadline: 'overlaps' | 'at-or-after' = 'overlaps';
    const view = toHostedRoomView(bob, [alice, bob], 2);
    const round = new TownMatchRound(
        {
            browser: {
                deadlineAfter: (durationMs) => durationMs,
                compareDeadline: () => deadline,
                session: () => ({ sessionId: bob.sessionId, clientId: bob.id, username: 'Bob', accessToken: '', expiresAtEpochMs: 1 })
            },
            timers: { nowMs: () => 0 },
            newMatchId: () => 'empty'
        },
        { getView: () => view },
        new AbortController().signal
    );
    round.reconcileAuthority(view);
    const lobby = createTownMatch('round', [alice, bob]).right!;
    const shown: TownCheckpoint = {
        epoch: 1,
        sequence: 9,
        digest: 'a'.repeat(64),
        state: {
            ...lobby,
            phase: 'playing',
            tick: 300,
            remainingTicks: lobby.remainingTicks - 300,
            seats: lobby.seats.map((seat) => seat.id === bob.id ? { ...seat, status: 'away', expiresAtEpochMs: 10_000 } : seat)
        }
    };

    expect(round.adoptShownState(shown, alice.sessionId)).toBe(false);
    expect(round.checkpoints?.getState().committed).toBeUndefined();

    deadline = 'at-or-after';
    expect(round.adoptShownState(shown, alice.sessionId)).toBe(true);
    expect(round.simulation?.getState()).toMatchObject({ matchId: 'round', tick: 300 });
});

import { expect, it } from 'vitest';

import type { TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { TOWN_MATCH_BUILD, TOWN_MATCH_PROTOCOL, type TownMatchFrame } from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { TownMatchRound } from '../../../apps/grumpy-town/src/match/town-match-round.ts';
import { createTownMatch, type TownMatchState } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { toHostedRoomView } from './hosted-room-view.ts';

const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };
const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };

const staleProposal: TownMatchFrame = {
    protocol: TOWN_MATCH_PROTOCOL,
    build: TOWN_MATCH_BUILD,
    roomRef: { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'town' },
    epoch: 2,
    matchId: 'empty',
    sequence: 3,
    action: { kind: 'proposal', digest: 'b'.repeat(64), snapshot: '{}' }
};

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
    const generation = round.generation;
    round.lastProposal = staleProposal;
    round.committedProposal = staleProposal;
    round.controls = { x: 1, z: 0, dash: 4 };
    expect(round.adoptShownState(shown, alice.sessionId)).toBe(true);
    expect(round.simulation?.getState()).toMatchObject({ matchId: 'round', tick: 300 });
    expect(round).toMatchObject({ lastProposal: undefined, committedProposal: undefined });
    expect(round.generation).toBeGreaterThan(generation);
    expect(round.controls).toEqual({ x: 0, z: 0, dash: 0 });
});

it('shows live positions again after it followed the host back to an earlier moment', () => {
    const view = toHostedRoomView(alice, [alice, bob], 1);
    const round = new TownMatchRound(
        {
            browser: {
                deadlineAfter: (durationMs) => durationMs,
                compareDeadline: () => 'before',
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
    const confirmAt = (sequence: number, tick: number): TownMatchState => {
        const state: TownMatchState = { ...lobby, phase: 'playing', tick, remainingTicks: lobby.remainingTicks - tick };
        const checkpoint = { epoch: 1, sequence, digest: sequence.toString(16).padStart(64, '0'), state };
        round.checkpoints?.propose(checkpoint, alice.sessionId);
        round.checkpoints?.acknowledge(checkpoint, alice.sessionId);
        round.checkpoints?.acknowledge(checkpoint, bob.sessionId);
        round.checkpoints?.commit(checkpoint, alice.sessionId);
        return state;
    };
    const showPosesAt = (sequence: number, match: TownMatchState): boolean =>
        round.livePoses.accept({
            frame: { ...staleProposal, epoch: 1, matchId: 'round', sequence, action: { kind: 'poses', tick: match.tick, players: match.players } },
            match,
            now: 0,
            transport: 'ws'
        });

    const ahead = confirmAt(5, 300);
    expect(showPosesAt(6, ahead)).toBe(true);
    round.checkpoints?.propose({ epoch: 1, sequence: 7, digest: 'c'.repeat(64), state: { ...ahead, tick: 310 } }, alice.sessionId);
    round.checkpoints?.observeWait(10_000);
    round.checkpoints?.observeWait(14_500);
    const earlier = confirmAt(8, 200);
    expect(round.checkpoints?.getState().committed?.state).toBe(earlier);
    round.followBack(ahead);
    expect(showPosesAt(9, earlier)).toBe(true);
});

import { expect, it } from 'vitest';

import type { TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import {
    TOWN_MATCH_BUILD,
    TOWN_MATCH_PROTOCOL,
    type TownMatchFrame
} from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import type { TownMatchRoom } from '../../../apps/grumpy-town/src/match/town-match-room.ts';
import { TownMatchRound } from '../../../apps/grumpy-town/src/match/town-match-round.ts';
import { createTownMatch, type TownMatchState } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { seatDeadlineClock } from './seat-deadline-clock.ts';

const HOST_EPOCH = 2;
const ROOM = { applicationId: 'game', workspaceId: 'friends', groupId: 'square' };
const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };
const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };

function toRoomView(members: TownMatchRoom.View['members']): TownMatchRoom.View {
    return {
        director: {
            role: 'director',
            state: 'fresh',
            isDirector: true,
            isFresh: true,
            active: true,
            freshness: 'fresh',
            nowEpochMs: 0,
            appointment: {
                version: 1,
                mode: 'appointed-spa',
                heartbeatTtlMs: 11_000,
                epoch: HOST_EPOCH,
                sessionId: bob.sessionId,
                principalId: bob.id,
                appointedAtEpochMs: 0
            }
        },
        members,
        departedIds: [],
        appointmentEligibility: { allowed: true, status: 'allowed' }
    };
}

/** Bob hosts and both players have confirmed the given phase. */
function createConfirmedRound(phase: TownMatchState['phase']): TownMatchRound {
    const round = new TownMatchRound(
        {
            browser: {
                ...seatDeadlineClock(0),
                session: () => ({
                    sessionId: bob.sessionId,
                    clientId: bob.id,
                    username: bob.displayName,
                    accessToken: 'unused',
                    expiresAtEpochMs: 1
                })
            },
            timers: { nowMs: () => 0 },
            newMatchId: () => 'round-1'
        },
        { getView: () => toRoomView([bob, alice]) },
        new AbortController().signal
    );
    round.reconcileAuthority(toRoomView([bob, alice]));
    const checkpoint: TownCheckpoint = {
        epoch: HOST_EPOCH,
        sequence: 5,
        digest: 'a'.repeat(64),
        state: { ...createTownMatch('round-1', [bob, alice]).right!, phase }
    };
    round.checkpoints!.propose(checkpoint, bob.sessionId);
    round.checkpoints!.acknowledge(checkpoint, bob.sessionId);
    round.checkpoints!.acknowledge(checkpoint, alice.sessionId);
    round.checkpoints!.commit(checkpoint, bob.sessionId);
    return round;
}

function toHostFrame(action: TownMatchFrame['action']): TownMatchFrame {
    return {
        protocol: TOWN_MATCH_PROTOCOL,
        build: TOWN_MATCH_BUILD,
        roomRef: ROOM,
        epoch: HOST_EPOCH,
        sequence: 6,
        matchId: 'round-1',
        action
    };
}

function leaveAndReturn(round: TownMatchRound): void {
    round.reconcileAuthority(toRoomView([bob]));
    round.reconcileAuthority(toRoomView([bob, alice]));
}

it.each(['interrupted', 'finished'] as const)(
    'still opens the new round a host asked for when a round ended as %s and a player leaves and returns',
    (phase) => {
        const round = createConfirmedRound(phase);
        const frame = toHostFrame({ kind: 'rematch', nextMatchId: 'round-2' });
        round.intent = { frame, sessionId: bob.sessionId };

        leaveAndReturn(round);

        expect(round.intent?.frame).toBe(frame);
        round.simulation!.accept(round.intent!.frame, bob.sessionId, 0);
        expect(round.simulation!.getState()).toMatchObject({ phase: 'lobby', matchId: 'round-2' });
    }
);

it('still asks for the new round after the host itself was briefly disconnected', () => {
    const round = createConfirmedRound('interrupted');
    const frame = toHostFrame({ kind: 'rematch', nextMatchId: 'round-2' });
    round.intent = { frame, sessionId: bob.sessionId };

    round.interruptTransport();

    expect(round.intent?.frame).toBe(frame);
});

it('drops a start when the host itself was briefly disconnected', () => {
    const round = createConfirmedRound('lobby');
    round.intent = { frame: toHostFrame({ kind: 'start' }), sessionId: bob.sessionId };

    round.interruptTransport();

    expect(round.intent).toBeUndefined();
});

it('drops a request for a new round once a later host is appointed', () => {
    const round = createConfirmedRound('interrupted');
    round.intent = { frame: toHostFrame({ kind: 'rematch', nextMatchId: 'round-2' }), sessionId: bob.sessionId };
    const view = toRoomView([bob, alice]);
    const appointment = { ...view.director.appointment!, epoch: HOST_EPOCH + 1, sessionId: alice.sessionId };

    round.reconcileAuthority({ ...view, director: { ...view.director, appointment } });

    expect(round.intent).toBeUndefined();
});

it('drops a start when the players change, so nobody starts a round with a list the host did not see', () => {
    const round = createConfirmedRound('lobby');
    round.intent = { frame: toHostFrame({ kind: 'start' }), sessionId: bob.sessionId };

    leaveAndReturn(round);

    expect(round.intent).toBeUndefined();
});

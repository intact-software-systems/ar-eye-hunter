import {
    applyRelicCommand,
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    toRelicPlannedRound,
    type RelicGameState,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';

import { requireRelicCommandApplied } from './require-relic-command-applied.ts';

export interface TimedOutRoundSnapshots {
    readonly timedOut: RelicPublicSnapshot;
    readonly resolved: RelicPublicSnapshot;
}

export function createTimedOutRoundSnapshots(): TimedOutRoundSnapshots {
    const now = Date.now();
    const roundStartedAt = now - 90_000;
    const state = submitAliceTimeoutAction(
        createStartedTimeoutRound(roundStartedAt),
        roundStartedAt + 1
    );
    return {
        timedOut: toPublicRelicSnapshot(state),
        resolved: toPublicRelicSnapshot(
            requireRelicCommandApplied(applyRelicCommand(state, {
                protocolVersion: RELIC_PROTOCOL_VERSION,
                kind: 'force-resolve-round',
                gameId: 'room-1',
                username: 'Alice'
            }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: now })).state
        )
    };
}

function createStartedTimeoutRound(roundStartedAt: number): RelicGameState {
    let state = createRelicGame('room-1', 'room-1', roundStartedAt - 5);
    state = requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'join-expedition',
        gameId: 'room-1',
        username: 'Alice',
        characterId: 'kael-ironstride'
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: roundStartedAt - 4 })).state;
    state = requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'join-expedition',
        gameId: 'room-1',
        username: 'Bob',
        characterId: 'nyra-vale'
    }, { presentPlayerIds: ['bob-session'], senderId: 'bob-session', now: roundStartedAt - 3 })).state;
    return requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'start-expedition',
        gameId: 'room-1',
        username: 'Alice'
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: roundStartedAt })).state;
}

function submitAliceTimeoutAction(
    state: RelicGameState,
    now: number
): RelicGameState {
    return requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'submit-action',
        ...toRelicPlannedRound(state),
        gameId: 'room-1',
        username: 'Alice',
        action: { kind: 'move', targetRoomId: 'hallway' }
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: now })).state;
}

import {
    computeWsSessionConnectGuard,
    computeWsSessionGenerationClosed,
    isWsSessionGenerationRecordedClosed,
    isWsSessionObservedAtClosed,
    toWsSessionLifecycleKey,
    type WsSessionCloseHighWaterState,
    type WsSessionGenerationLifecycleRead,
    type WsSessionGenerationStart,
    type WsSessionHighWaterIdentity,
    type WsSessionObservation
} from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import { describe, expect, it } from 'vitest';

const IDENTITY: WsSessionHighWaterIdentity = {
    scope: {
        kind: 'group',
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId: 'principal-1'
    },
    sessionId: 'session-1'
};

const G1_STARTED_AT_EPOCH_MS = 1_000;
const G2_STARTED_AT_EPOCH_MS = 2_000;
// A survivor dates a lost server's close at the lapse, which can come after the client reconnected elsewhere.
const G1_LOST_AT_EPOCH_MS = 3_000;

const G1_CLOSE = {
    ...IDENTITY,
    generationId: 'ws-generation-1',
    generationStartedAtEpochMs: G1_STARTED_AT_EPOCH_MS,
    disconnectedAtEpochMs: G1_LOST_AT_EPOCH_MS,
    reason: 'server-lost',
    expireAtEpochMs: 10_000
} as const;
const G1_CLOSED = readOf({ version: 3, status: 'closed', ...G1_CLOSE });

describe('WebSocket session generation guard', () => {
    // A session holds one guard and may hold a socket per client instance: a close overwriting a newer instance's open
    // guard is the only record its own late presence can be refused by.
    it.each([
        { guard: 'an older', generationId: 'ws-generation-0', startedAtEpochMs: 500 },
        { guard: 'its own', generationId: 'ws-generation-1', startedAtEpochMs: 1_050 },
        { guard: 'a newer', generationId: 'ws-generation-2', startedAtEpochMs: 2_500 }
    ])('records a close over $guard generation\'s open guard', ({ generationId, startedAtEpochMs }) => {
        const computed = computeWsSessionGenerationClosed(G1_CLOSE, readOf(openGuard(generationId, startedAtEpochMs)));

        expect(computed.outcome).toBe('update');
        expect(computed.state).toEqual({ version: 3, status: 'closed', ...G1_CLOSE });
    });

    // The maintainer's ruling "Already closed = no-op": a clean close and a survivor's close of one generation are two
    // closes of it, and the one that runs second leaves the first's instant, reason and expiry.
    it.each([
        { close: 'later', disconnectedAtEpochMs: G1_LOST_AT_EPOCH_MS + 500, expireAtEpochMs: 15_000 },
        { close: 'earlier', disconnectedAtEpochMs: G1_LOST_AT_EPOCH_MS - 500, expireAtEpochMs: 5_000 }
    ])('leaves a closed guard as it is for a $close close of its own generation', ({ disconnectedAtEpochMs, expireAtEpochMs }) => {
        const computed = computeWsSessionGenerationClosed(
            { ...G1_CLOSE, disconnectedAtEpochMs, reason: 'socket-closed', expireAtEpochMs },
            G1_CLOSED
        );

        expect(computed.outcome).toBe('none');
        expect(computed.row).toBeNull();
        expect(computed.state).toEqual(G1_CLOSED.state);
    });

    it('records a close of a newer generation over a closed guard', () => {
        const g2Close = {
            ...G1_CLOSE,
            generationId: 'ws-generation-2',
            generationStartedAtEpochMs: G2_STARTED_AT_EPOCH_MS,
            disconnectedAtEpochMs: G1_LOST_AT_EPOCH_MS + 500,
            reason: 'socket-closed'
        };

        const computed = computeWsSessionGenerationClosed(g2Close, G1_CLOSED);

        expect(computed.outcome).toBe('update');
        expect(computed.state).toEqual({ version: 3, status: 'closed', ...g2Close });
    });

    it('does not refuse an observation of a generation that started after the closed one', () => {
        const g2 = { generationId: 'ws-generation-2', generationStartedAtEpochMs: G2_STARTED_AT_EPOCH_MS };

        expect(isWsSessionObservedAtClosed(observedAt(2_050, g2), G1_CLOSED)).toBe(false);
        expect(isWsSessionObservedAtClosed(observedAt(G1_LOST_AT_EPOCH_MS, g2), G1_CLOSED)).toBe(false);
    });

    it('refuses an observation of the closed generation at or before its close, and not after it', () => {
        const g1 = { generationId: 'ws-generation-1', generationStartedAtEpochMs: G1_STARTED_AT_EPOCH_MS };

        expect(isWsSessionObservedAtClosed(observedAt(1_050, g1), G1_CLOSED)).toBe(true);
        expect(isWsSessionObservedAtClosed(observedAt(G1_LOST_AT_EPOCH_MS, g1), G1_CLOSED)).toBe(true);
        expect(isWsSessionObservedAtClosed(observedAt(G1_LOST_AT_EPOCH_MS + 1, g1), G1_CLOSED)).toBe(false);
    });

    it('refuses an observation of a generation that started before the closed one', () => {
        const g0 = { generationId: 'ws-generation-0', generationStartedAtEpochMs: 500 };

        expect(isWsSessionObservedAtClosed(observedAt(2_500, g0), G1_CLOSED)).toBe(true);
    });

    it('refuses an observation whose generation start is unknown at or before the close', () => {
        expect(isWsSessionObservedAtClosed(observedAt(2_050, null), G1_CLOSED)).toBe(true);
        expect(isWsSessionObservedAtClosed(observedAt(G1_LOST_AT_EPOCH_MS + 1, null), G1_CLOSED)).toBe(false);
    });

    it('orders two generations that started at one instant by their ids', () => {
        const later = { generationId: 'ws-generation-2', generationStartedAtEpochMs: G1_STARTED_AT_EPOCH_MS };
        const earlier = { generationId: 'ws-generation-0', generationStartedAtEpochMs: G1_STARTED_AT_EPOCH_MS };

        expect(isWsSessionObservedAtClosed(observedAt(2_050, later), G1_CLOSED)).toBe(false);
        expect(isWsSessionObservedAtClosed(observedAt(2_050, earlier), G1_CLOSED)).toBe(true);
    });

    it('does not refuse an observation of a session whose guard is open', () => {
        const read = readOf(openGuard('ws-generation-1', G1_STARTED_AT_EPOCH_MS));

        expect(isWsSessionObservedAtClosed(observedAt(1_050, null), read)).toBe(false);
    });

    // The row names its closed generation and no instant a command could compare: the id alone decides.
    it('finds the generation its close row records as closed', () => {
        expect(isWsSessionGenerationRecordedClosed(G1_CLOSE.generationId, G1_CLOSED)).toBe(true);
    });

    it('finds no recorded close of another generation, of a session with no close row, or under an open guard', () => {
        expect(isWsSessionGenerationRecordedClosed('ws-generation-0', G1_CLOSED)).toBe(false);
        expect(isWsSessionGenerationRecordedClosed(G1_CLOSE.generationId, readOfNone())).toBe(false);
        expect(isWsSessionGenerationRecordedClosed(
            G1_CLOSE.generationId,
            readOf(openGuard(G1_CLOSE.generationId, G1_STARTED_AT_EPOCH_MS))
        )).toBe(false);
    });

    it('keeps a closed guard closed when a newer generation connects', () => {
        const computed = computeWsSessionConnectGuard({
            ...IDENTITY,
            generationId: 'ws-generation-2',
            generationStartedAtEpochMs: G2_STARTED_AT_EPOCH_MS,
            expireAtEpochMs: 20_000
        }, G1_CLOSED);

        expect(computed.state).toEqual({ version: 3, status: 'closed', ...G1_CLOSE, expireAtEpochMs: 20_000 });
    });
});

function observedAt(observedAtEpochMs: number, generation: WsSessionGenerationStart | null): WsSessionObservation {
    return { ...IDENTITY, observedAtEpochMs, generation };
}

function openGuard(generationId: string, generationStartedAtEpochMs: number): WsSessionCloseHighWaterState {
    return {
        version: 3,
        status: 'open',
        ...IDENTITY,
        generationId,
        generationStartedAtEpochMs,
        expireAtEpochMs: 10_000
    };
}

function readOfNone(): WsSessionGenerationLifecycleRead {
    return { identity: IDENTITY, key: toWsSessionLifecycleKey(IDENTITY), revision: null, persistedExpireAtEpochMs: null, state: null };
}

function readOf(state: WsSessionCloseHighWaterState): WsSessionGenerationLifecycleRead {
    return {
        identity: IDENTITY,
        key: toWsSessionLifecycleKey(IDENTITY),
        revision: 4,
        persistedExpireAtEpochMs: state.expireAtEpochMs,
        state
    };
}

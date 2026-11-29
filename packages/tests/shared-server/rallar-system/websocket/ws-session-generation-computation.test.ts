import {
    computeWsSessionConnectGuard,
    computeWsSessionGenerationClosed,
    isWsSessionObservedAtClosed,
    toWsSessionLifecycleKey,
    type WsSessionCloseHighWaterState,
    type WsSessionGenerationLifecycleRead,
    type WsSessionHighWaterIdentity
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

// A group guard dates a generation at its presence's time, which comes after the socket the close dates by its start.
const G1_SOCKET_STARTED_AT_EPOCH_MS = 1_000;
const G1_PRESENCE_AT_EPOCH_MS = 1_050;
const G2_SOCKET_STARTED_AT_EPOCH_MS = 2_000;
const G2_PRESENCE_AT_EPOCH_MS = 2_050;
// A survivor dates a lost server's close at the lapse, which can come after the client reconnected elsewhere.
const G1_LOST_AT_EPOCH_MS = 3_000;

const G1_CLOSE = {
    ...IDENTITY,
    generationId: 'ws-generation-1',
    generationStartedAtEpochMs: G1_SOCKET_STARTED_AT_EPOCH_MS,
    disconnectedAtEpochMs: G1_LOST_AT_EPOCH_MS,
    reason: 'server-lost',
    expireAtEpochMs: 10_000
} as const;

describe('WebSocket session generation guard', () => {
    it('leaves an open guard of a newer generation as it is when an older generation closes', () => {
        const read = readOf(openGuard('ws-generation-2', G2_PRESENCE_AT_EPOCH_MS));

        const computed = computeWsSessionGenerationClosed(G1_CLOSE, read);

        expect(computed.outcome).toBe('none');
        expect(computed.row).toBeNull();
        expect(computed.state).toEqual(read.state);
    });

    it('closes its own generation\'s open guard, though the guard is dated after the socket started', () => {
        const read = readOf(openGuard('ws-generation-1', G1_PRESENCE_AT_EPOCH_MS));

        const computed = computeWsSessionGenerationClosed(G1_CLOSE, read);

        expect(computed.outcome).toBe('update');
        expect(computed.state).toEqual({ version: 3, status: 'closed', ...G1_CLOSE });
    });

    it('closes an open guard of an older generation', () => {
        const read = readOf(openGuard('ws-generation-0', 500));

        expect(computeWsSessionGenerationClosed(G1_CLOSE, read).state.status).toBe('closed');
    });

    it('does not refuse an observation of a newer generation dated at or before the close', () => {
        const read = readOf({ version: 3, status: 'closed', ...G1_CLOSE });
        const g2 = { ...IDENTITY, generationId: 'ws-generation-2', generationStartedAtEpochMs: G2_PRESENCE_AT_EPOCH_MS };

        expect(isWsSessionObservedAtClosed(g2, G2_PRESENCE_AT_EPOCH_MS, read)).toBe(false);
        expect(isWsSessionObservedAtClosed(g2, G1_LOST_AT_EPOCH_MS, read)).toBe(false);
    });

    it('refuses an observation of the closed generation at or before its close, though dated after it started', () => {
        const read = readOf({ version: 3, status: 'closed', ...G1_CLOSE });
        const g1 = { ...IDENTITY, generationId: 'ws-generation-1', generationStartedAtEpochMs: G1_PRESENCE_AT_EPOCH_MS };

        expect(isWsSessionObservedAtClosed(g1, G1_PRESENCE_AT_EPOCH_MS, read)).toBe(true);
        expect(isWsSessionObservedAtClosed(g1, G1_LOST_AT_EPOCH_MS, read)).toBe(true);
        expect(isWsSessionObservedAtClosed(g1, G1_LOST_AT_EPOCH_MS + 1, read)).toBe(false);
    });

    it('refuses an observation of an older generation at or before the close', () => {
        const read = readOf({ version: 3, status: 'closed', ...G1_CLOSE });
        const g0 = { ...IDENTITY, generationId: 'ws-generation-0', generationStartedAtEpochMs: 500 };

        expect(isWsSessionObservedAtClosed(g0, 500, read)).toBe(true);
    });

    it('keeps a closed guard closed when a newer generation connects', () => {
        const read = readOf({ version: 3, status: 'closed', ...G1_CLOSE });

        const computed = computeWsSessionConnectGuard({
            ...IDENTITY,
            generationId: 'ws-generation-2',
            generationStartedAtEpochMs: G2_SOCKET_STARTED_AT_EPOCH_MS,
            expireAtEpochMs: 20_000
        }, read);

        expect(computed.state).toEqual({ version: 3, status: 'closed', ...G1_CLOSE, expireAtEpochMs: 20_000 });
    });
});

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

function readOf(state: WsSessionCloseHighWaterState): WsSessionGenerationLifecycleRead {
    return {
        identity: IDENTITY,
        key: toWsSessionLifecycleKey(IDENTITY),
        revision: 4,
        persistedExpireAtEpochMs: state.expireAtEpochMs,
        state
    };
}

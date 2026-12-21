import {
    computeWsSessionConnectGuard,
    computeWsSessionGenerationClosed,
    isWsSessionGenerationClosed,
    isWsSessionObservedAtClosed,
    toWsSessionLifecycleKey,
    type WsSessionCloseHighWaterState,
    type WsSessionGenerationLifecycleRead,
    type WsSessionHighWaterIdentity
} from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import { describe, expect, it } from 'vitest';

// Scratch evidence: each start is minted by the process the browser reached, from that process's own clock. Process A
// runs ahead of process B. The browser connects to A, its socket ends, and it reconnects later to B, whose clock mints
// an earlier start. These tests assert that the later connection wins; they fail on main.

const IDENTITY: WsSessionHighWaterIdentity = {
    scope: { kind: 'group', applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'principal-1' },
    sessionId: 'session-1'
};

const A_STARTED_AT_EPOCH_MS = 10_000; // on A's clock
const A_CLOSED_AT_EPOCH_MS = 10_400; // on A's clock
const B_STARTED_AT_EPOCH_MS = 9_800; // later in real time, on B's clock (A is ≥ 600 ms ahead)

const A = { generationId: 'aaaa-generation-on-a', generationStartedAtEpochMs: A_STARTED_AT_EPOCH_MS };
const B_SKEWED = { generationId: 'bbbb-generation-on-b', generationStartedAtEpochMs: B_STARTED_AT_EPOCH_MS };
// Equal starts on two processes: the later generation's random id sorts before the earlier one's.
const A_HIGH_ID = { generationId: 'f0000000-generation-on-a', generationStartedAtEpochMs: A_STARTED_AT_EPOCH_MS };
const B_SAME_START_LOW_ID = { generationId: '00000000-generation-on-b', generationStartedAtEpochMs: A_STARTED_AT_EPOCH_MS };

describe.each([
    { case: 'cross-process clock skew (B behind A)', older: A, newer: B_SKEWED },
    { case: 'equal starts, newer id sorts first', older: A_HIGH_ID, newer: B_SAME_START_LOW_ID }
])('SCRATCH generation order across processes: $case', ({ older, newer }) => {
    it('SCRATCH does not refuse the newer generation\'s connect after the older one closed', () => {
        const closed = readOf(closedState(older));

        // computeAuthorisedWsConnectOperation refuses with 'generation-closed' when this is true.
        expect(isWsSessionGenerationClosed({ ...IDENTITY, ...newer }, closed)).toBe(false);
    });

    it('SCRATCH keeps the newer generation\'s open guard when it connects while the older guard is open', () => {
        const computed = computeWsSessionConnectGuard(
            { ...IDENTITY, ...newer, expireAtEpochMs: 30_000 },
            readOf(openState(older))
        );

        expect(computed.state.generationId).toBe(newer.generationId);
    });

    it('SCRATCH does not refuse the newer generation\'s presence after the older one\'s late close', () => {
        const closedAfterOlderClose = computeWsSessionGenerationClosed(
            { ...IDENTITY, ...older, disconnectedAtEpochMs: A_CLOSED_AT_EPOCH_MS, reason: 'socket-closed', expireAtEpochMs: 20_000 },
            readOf(openState(newer))
        );
        const read = readOf(closedAfterOlderClose.state);

        expect(isWsSessionObservedAtClosed({ ...IDENTITY, observedAtEpochMs: 10_100, generation: newer }, read)).toBe(false);
    });
});

function openState(generation: typeof A): WsSessionCloseHighWaterState {
    return { version: 3, status: 'open', ...IDENTITY, ...generation, expireAtEpochMs: 20_000 };
}

function closedState(generation: typeof A): WsSessionCloseHighWaterState {
    return {
        version: 3,
        status: 'closed',
        ...IDENTITY,
        ...generation,
        disconnectedAtEpochMs: A_CLOSED_AT_EPOCH_MS,
        reason: 'socket-closed',
        expireAtEpochMs: 20_000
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

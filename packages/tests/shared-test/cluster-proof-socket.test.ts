import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    ClusterProofSocket,
    PlainClusterProofSocket,
    writeClusterProofSocketTarget
} from '@shared-test/black-box-runner/cluster-proofs/cluster-proof-socket.mts';
import type { ProofSession } from '@shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';

import { newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALSlimWireText } from '../shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import { TestWebSocket } from '../shared/websocket/test-web-socket.ts';

const session: ProofSession = {
    label: 'recipient-B',
    principal: 'alice',
    clientId: 'alice',
    sessionId: 'session/one',
    accessToken: 'unused-test-token',
    apiBaseUrl: 'http://localhost',
    wsBaseUrl: 'ws://localhost'
};
const scope = { applicationId: 'proof-app', workspaceId: 'proof-workspace' };
const api = { issueWebSocketTicket: async () => 'ticket?&=+' };
const policy: ClusterProofSocket.Policy = {
    label: 'recipient-B',
    closeReason: 'proof-complete',
    timeoutMs: 10_000,
    now: () => Date.now()
};

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('ClusterProofSocket', () => {
    it('opens the session ticket socket for the scope and closes with the proof reason', async () => {
        const { socket, native } = await openProofSocket();

        const url = new URL(native.url);
        expect(url.pathname).toBe('/api/ws/session%2Fone');
        expect(url.searchParams.get('ticket')).toBe('ticket?&=+');
        expect(url.searchParams.get('applicationId')).toBe('proof-app');
        expect(url.searchParams.get('workspaceId')).toBe('proof-workspace');
        socket.close();
        expect(native.closedWith).toEqual({ code: 1000, reason: 'proof-complete' });
    });

    it('records every decoded frame in arrival order and finds one recorded before the wait began', async () => {
        const { socket, native } = await openProofSocket();
        const first = toFrame('auth.session.logout');
        const second = toFrame('view.invalidated');
        native.receive(JSON.stringify(first));
        native.receive(JSON.stringify(second));

        expect(socket.frames.map((frame) => frame.id.msgId)).toEqual([first.id.msgId, second.id.msgId]);
        expect(await socket.waitForFrame((frame) => frame.route.topicId === 'auth.session.logout')).toEqual(first);
        socket.assertOpen();
    });

    it('records a frame in the slim form as the message it holds', async () => {
        const { socket, native } = await openProofSocket();
        const frame = toFrame('view.resync');
        native.receive(toALSlimWireText(frame));

        expect(socket.frames).toEqual([JSON.parse(JSON.stringify(frame))]);
    });

    it('waits for a frame that arrives later and skips the frames before the given index', async () => {
        const { socket, native } = await openProofSocket();
        native.receive(JSON.stringify(toFrame('view.resync')));
        const after = socket.frames.length;
        const waiting = socket.waitForFrame((frame) => frame.route.topicId === 'view.resync', after);
        const later = toFrame('view.resync');
        native.receive(JSON.stringify(later));

        expect(await waiting).toEqual(later);
    });

    it('fails the socket on a frame that is not an AL message, and every later wait rethrows it', async () => {
        const { socket, native } = await openProofSocket();
        native.receive(JSON.stringify({ route: { topicId: 'auth.session.logout' } }));

        await expect(socket.waitForFrame(() => true)).rejects.toThrow();
        expect(socket.frames).toEqual([]);
        expect(() => socket.assertOpen()).toThrow();
    });

    it.each(['blob', 'arraybuffer'] as const)('fails the socket on a binary frame delivered as %s', async (binaryType) => {
        const { socket, native } = await openProofSocket();
        native.binaryType = binaryType;
        native.receive(new TextEncoder().encode(JSON.stringify(toFrame('view.resync'))).buffer);

        await expect(socket.waitForFrame(() => true)).rejects.toThrow('received a frame that is not text');
        expect(socket.frames).toEqual([]);
    });

    it('fails the socket on a text frame over the AL envelope byte limit before decoding it', async () => {
        const { socket, native } = await openProofSocket();
        native.receive('x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes + 1));

        await expect(socket.waitForFrame(() => true)).rejects.toThrow('AL envelope exceeds the byte limit');
        expect(socket.frames).toEqual([]);
    });

    it('never reconnects: a close fails the pending wait with its code', async () => {
        const { socket, native } = await openProofSocket();
        const waiting = socket.waitForFrame(() => false);
        native.disconnect(1006, 'server stopped');

        await expect(waiting).rejects.toThrow('closed with code 1006');
        expect(socket.closeCodes).toEqual([1006]);
    });

    it('answers a wait for the close with its code and reason, after the frames that arrived before it', async () => {
        const { socket, native } = await openProofSocket();
        const closing = socket.waitForClose();
        const notice = toFrame('auth.session.logout');
        native.receive(JSON.stringify(notice));
        native.disconnect(1000, 'auth-logout');

        expect(await closing).toEqual({ code: 1000, reason: 'auth-logout' });
        expect(socket.closes).toEqual([{ code: 1000, reason: 'auth-logout' }]);
        expect(await socket.waitForFrame((frame) => frame.id.msgId === notice.id.msgId)).toEqual(notice);
    });

    it('rejects a wait for the close once the socket failed on a refused frame', async () => {
        const { socket, native } = await openProofSocket();
        native.receive(JSON.stringify({ route: { topicId: 'auth.session.logout' } }));

        await expect(socket.waitForClose()).rejects.toThrow();
        expect(socket.closes).toEqual([]);
    });

    it('rejects a wait at the policy timeout measured by its own clock', async () => {
        vi.useFakeTimers();
        let now = 0;
        const { socket } = await openProofSocket({ ...policy, now: () => now });
        let failure: Error | undefined;
        const waiting = socket.waitForFrame(() => false).catch((error: Error) => {
            failure = error;
        });

        await vi.advanceTimersByTimeAsync(10_000);
        expect(failure).toBeUndefined();
        now = 10_000;
        await vi.advanceTimersByTimeAsync(10_000);
        await waiting;
        expect(failure?.message).toContain('recipient-B');
        expect(failure?.message).toContain('10000ms');
    });

    it('closes a socket that does not open within the policy timeout and rejects the open', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', TestWebSocket);
        let failure: Error | undefined;
        const existing = TestWebSocket.instances.length;
        void writeClusterProofSocketTarget({ api, session, scope }).then((target) => PlainClusterProofSocket.open(target, policy)).catch((error: Error) => {
            failure = error;
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(TestWebSocket.instances).toHaveLength(existing + 1);
        const native = TestWebSocket.instances.at(-1)!;

        await vi.advanceTimersByTimeAsync(9_999);
        expect(failure).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);

        expect(failure?.message).toContain('10000ms');
        expect(native.closedWith).toEqual({ code: 1000, reason: 'proof-complete' });
    });
});

async function openProofSocket(
    socketPolicy: ClusterProofSocket.Policy = policy
): Promise<{ socket: PlainClusterProofSocket; native: TestWebSocket; }> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const existing = TestWebSocket.instances.length;
    const opening = PlainClusterProofSocket.open(await writeClusterProofSocketTarget({ api, session, scope }), socketPolicy);
    await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(existing + 1));
    const native = TestWebSocket.instances.at(-1)!;
    native.open();
    return { socket: await opening, native };
}

function toFrame(topicId: string): ALMessage {
    return newALUntargetedMessage({
        senderId: 'api-v1',
        createdAtEpochMs: Date.now(),
        route: newALRoute(topicId, 'proof-context', 'proof-resource'),
        typeId: topicId,
        resource: { proof: topicId }
    });
}

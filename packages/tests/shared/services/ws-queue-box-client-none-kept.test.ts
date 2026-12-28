import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { readALNoneKeptReport, type ALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const START_MS = 1_760_000_000_000;

describe('a session\'s none-kept reports', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        TestWebSocket.instances.length = 0;
    });

    it('go over the session\'s socket for copies refused on either carrier, as one stream', async () => {
        const { service, native } = await createSession();
        for (let elapsedMs = 0; elapsedMs <= 3_000; elapsedMs += 1_000) {
            vi.setSystemTime(START_MS + elapsedMs);
            const value = toExpiredValue(`value-${elapsedMs}`);
            if (elapsedMs % 2_000 === 0) {
                expect((await service.acceptIncomingMessage(value)).right).toEqual({ kind: 'not-admitted', reason: 'expired' });
            }
            else {
                service.recordDataAdmission(value, { kind: 'not-admitted', reason: 'expired' });
            }
        }

        const reports = native.sent.map(decodePersistedALMessage).map(readALNoneKeptReport);
        expect(reports).toEqual([
            expect.objectContaining({ toPeerId: 'origin', observedAtEpochMs: START_MS + 3_000 })
        ]);
    });

    it('that fell due while the socket was closed go once it is open, not 30 s later', async () => {
        const { service, native, open } = await createClosedSession();
        for (let elapsedMs = 0; elapsedMs <= 5_000; elapsedMs += 1_000) {
            vi.setSystemTime(START_MS + elapsedMs);
            if (elapsedMs === 5_000) {
                await open();
            }
            service.recordDataAdmission(toExpiredValue(`value-${elapsedMs}`), { kind: 'not-admitted', reason: 'expired' });
        }

        expect(native.sent.map(decodePersistedALMessage).map((report) => readALNoneKeptReport(report)?.observedAtEpochMs)).toEqual([START_MS + 5_000]);
    });

    it('are none, and no frame is sent, while a value a second is kept', async () => {
        const { service, native } = await createSession();
        service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
        for (let elapsedMs = 0; elapsedMs <= 9_000; elapsedMs += 500) {
            vi.setSystemTime(START_MS + elapsedMs);
            const value = toExpiredValue(`value-${elapsedMs}`);
            await service.acceptIncomingMessage(
                elapsedMs % 1_000 === 0 ? { ...value, constraints: { expiresAtMs: START_MS + 60_000 } } : value
            );
        }

        expect(native.sent).toEqual([]);
    });

    it('are none for second copies of kept values that come after their deadline', async () => {
        const { service, native } = await createSession();
        service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
        const values = Array.from({ length: 40 }, (_, index) => toLiveValue(`value-${index}`, START_MS + index * 100));
        for (let elapsedMs = 0; elapsedMs <= 7_400; elapsedMs += 100) {
            vi.setSystemTime(START_MS + elapsedMs);
            const [first, second] = [values[elapsedMs / 100], values[elapsedMs / 100 - 35]];
            if (first !== undefined) {
                expect((await service.acceptIncomingMessage(first)).right).toEqual({ kind: 'admitted' });
            }
            if (second !== undefined) {
                expect((await service.acceptIncomingMessage(second)).right).toMatchObject({ kind: 'not-admitted', reason: 'expired' });
            }
        }

        expect(native.sent).toEqual([]);
    });

    it('are none for values that come after their deadline and after a newer one was kept', async () => {
        const { service, native } = await createSession();
        service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
        expect((await service.acceptIncomingMessage(toLiveValue('newest', START_MS))).right).toEqual({ kind: 'admitted' });
        for (let elapsedMs = 100; elapsedMs <= 4_000; elapsedMs += 100) {
            vi.setSystemTime(START_MS + elapsedMs);
            expect((await service.acceptIncomingMessage(toLiveValue(`older-${elapsedMs}`, START_MS - 5_000 + elapsedMs))).right)
                .toMatchObject({ kind: 'not-admitted', reason: 'expired' });
        }

        expect(native.sent).toEqual([]);
    });

    it('from other sessions reach the listener, and one for another session is refused', async () => {
        const { service, native } = await createSession();
        const heard: ALNoneKeptReport[] = [];
        service.onNoneKeptDo((report) => heard.push(report));

        expect((await service.acceptIncomingMessage(toReport('self'))).right).toEqual({ kind: 'control', handled: true });
        expect((await service.acceptIncomingMessage(toReport('someone-else'))).left?.code).toBe('unauthorized');

        expect(heard.map((report) => [report.fromPeerId, report.msgId])).toEqual([['receiver', 'my-value']]);
        expect(native.sent).toEqual([]);
    });

    it('of a reason this session does not know are refused, and the next value is still kept', async () => {
        const { service } = await createSession();
        const report = toReport('self');
        const unfamiliar = { ...report, payload: { ...report.payload, resource: report.payload.resource.replace('none-kept', 'made-up') } };

        expect((await service.acceptIncomingMessage(unfamiliar)).left?.code).toBe('malformed');
        expect((await service.acceptIncomingMessage({ ...toExpiredValue('next'), constraints: { expiresAtMs: START_MS + 60_000 } })).right)
            .toEqual({ kind: 'admitted' });
    });
});

interface NoneKeptSession {
    readonly service: WsQueueBoxClientService;
    readonly native: TestWebSocket;
}

async function createSession(): Promise<NoneKeptSession> {
    const { open, ...session } = await createClosedSession();
    await open();
    return session;
}

async function createClosedSession(): Promise<NoneKeptSession & Readonly<{ open: () => Promise<void>; }>> {
    vi.useFakeTimers({ toFake: ['Date'], now: START_MS });
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient('ws://none-kept-test', createPassThroughTransportFaultPort());
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: 'self',
        serverPeerId: 'server',
        outbox: new InMemoryQueueBox()
    });
    onTestFinished(() => service.close());
    const connected = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances.at(-1)!;
    return {
        service,
        native,
        open: async () => {
            native.open();
            await connected;
        }
    };
}

function toExpiredValue(msgId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: START_MS - 1_000, senderId: 'origin', traceId: 'trace-client-none-kept' },
        route: { topicId: 'room.live', resourceId: 'avatar', contextId: ROOM.groupId },
        targets: { mode: 'multicast', groupRef: ROOM },
        constraints: { expiresAtMs: START_MS - 750 },
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: msgId } } },
        payload: { typeId: 'pose', contentType: 'application/json', resource: '{}' }
    };
}

/** One of its sender's latest-wins values, good for 250 ms. */
function toLiveValue(msgId: string, sentAtMs: number): ALMessage {
    const value = toExpiredValue(msgId);
    return {
        ...value,
        id: { ...value.id, ts: sentAtMs },
        constraints: { expiresAtMs: sentAtMs + 250 },
        qos: { ...value.qos, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'avatar' } } }
    };
}

function toReport(toPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `report-${toPeerId}`, ts: START_MS, senderId: 'receiver', traceId: 'trace-client-none-kept' },
        toTestALNackPayload({
            msgId: 'my-value',
            fromPeerId: 'receiver',
            toPeerId,
            reason: 'none-kept',
            refusedChannel: { groupRef: ROOM, topicId: 'room.live', typeId: 'pose', origins: [{ peerId: toPeerId, lateByMs: 110 }] }
        })
    );
}

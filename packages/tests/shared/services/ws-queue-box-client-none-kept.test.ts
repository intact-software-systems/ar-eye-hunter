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
        service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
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

    it('are none while the values of a sender are kept though second copies come late, and one once those trailed in for 3 s after it stopped', async () => {
        const { service, native } = await createSession();
        expect(await receiveTwice(service, { values: 100, secondCopyLagMs: 3_500 })).toEqual({ kept: 100, refused: 100 });

        // The last value is kept at 9.9 s, and the late copy that comes after it at the same time begins the 3 s.
        expect(native.sent.map((frame) => readALNoneKeptReport(decodePersistedALMessage(frame))?.observedAtEpochMs)).toEqual([START_MS + 12_900]);
    });

    it('are none for second copies that trail in for less than 3 s after their sender stopped', async () => {
        const { service, native } = await createSession();
        expect(await receiveTwice(service, { values: 40, secondCopyLagMs: 2_900 })).toEqual({ kept: 40, refused: 40 });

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

    it('end with the session', async () => {
        const { service, native } = await createSession();
        const refuse = (elapsedMs: number) => {
            vi.setSystemTime(START_MS + elapsedMs);
            service.recordDataAdmission(toExpiredValue(`value-${elapsedMs}`), { kind: 'not-admitted', reason: 'expired' });
        };
        [0, 1_000, 2_000].forEach(refuse);
        await service.close();
        [3_000, 4_000].forEach(refuse);

        expect(native.sent).toEqual([]);
    });

    it('of a reason this session does not know are refused, and the next value is still kept', async () => {
        const { service } = await createSession();
        service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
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

/** Values sent 100 ms apart that each come in time, and again `secondCopyLagMs` later, when they have expired. */
async function receiveTwice(
    service: WsQueueBoxClientService,
    input: Readonly<{ values: number; secondCopyLagMs: number; }>
): Promise<Readonly<{ kept: number; refused: number; }>> {
    service.onAnyInboxMessageDo('test', { onMessage: async () => {} });
    const values = Array.from({ length: input.values }, (_, index) => toLiveValue(`value-${index}`, START_MS + index * 100));
    const outcome = { kept: 0, refused: 0 };
    for (let step = 0; step < values.length + input.secondCopyLagMs / 100; step += 1) {
        vi.setSystemTime(START_MS + step * 100);
        for (const value of [values[step], values[step - input.secondCopyLagMs / 100]]) {
            const answer = value === undefined ? undefined : (await service.acceptIncomingMessage(value)).right;
            outcome.kept += answer?.kind === 'admitted' ? 1 : 0;
            outcome.refused += answer?.kind === 'not-admitted' && answer.reason === 'expired' ? 1 : 0;
        }
    }
    return outcome;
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

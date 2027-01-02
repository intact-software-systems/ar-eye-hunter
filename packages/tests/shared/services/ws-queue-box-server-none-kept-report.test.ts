import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage, newALNackControlMessage, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALInboundRuntimeStores, createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsServerInboundAuthorization } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { settleQueueEngine } from './ws-queue-box-server-receipt-fixture.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const CHANNEL = { groupRef: ROOM, topicId: 'room.live', typeId: 'pose' };
const NAMED = [{ peerId: 'origin', lateByMs: 110 }, { peerId: 'other', lateByMs: 230 }] as const;
const TRACE_ID = 'trace-none-kept-report';
const HANDED_ON = { kind: 'control', handled: true };
const DROPPED = { kind: 'control', handled: false };

interface ReportFixture {
    readonly service: WsQueueBoxServerService;
    readonly socketServer: JsonWebSocketServer;
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<'origin' | 'receiver' | 'other', SimulatedWebSocket>>;
    /** The sockets of the input's further `reporters`. */
    readonly reporterSockets: ReadonlyMap<string, SimulatedWebSocket>;
    readonly capacityCounts: WsQueueBoxServerCapacityCounts;
    /** Every row the server's two admission stores and two queues hold, so any write shows. */
    readonly readRows: () => Promise<string>;
    readonly authorized: ALMessage[];
}

describe('a receiver\'s none-kept report at the WS server', () => {
    it('reaches the origin\'s socket as it was sent, and no one else\'s', async () => {
        const fixture = await createReportFixture();

        expect((await fixture.service.acceptIncomingMessage(toReport(), 'receiver')).right).toEqual(HANDED_ON);

        expect(readFrames(fixture.sockets.origin)).toEqual([toReport()]);
        expect([...readFrames(fixture.sockets.receiver), ...readFrames(fixture.sockets.other)]).toEqual([]);
    });

    it('that names several origins reaches each, and names nobody else to any of them', async () => {
        const fixture = await createReportFixture();
        const report = toNack({ refusedChannel: { ...CHANNEL, origins: NAMED } });

        expect((await fixture.service.acceptIncomingMessage(report, 'receiver')).right).toEqual(HANDED_ON);

        const [toOrigin, toOther] = NAMED.map((origin) =>
            toNack({ toPeerId: origin.peerId, originPeerId: origin.peerId, refusedChannel: { ...CHANNEL, origins: [origin] } })
        );
        expect(readFrames(fixture.sockets.origin)).toEqual([toOrigin]);
        expect(readFrames(fixture.sockets.other)).toEqual([toOther]);
        expect(readFrames(fixture.sockets.receiver)).toEqual([]);
        expect(fixture.authorized).toEqual([report]);
    });

    it('counts as handed on when only the first of its origins has a socket here', async () => {
        const fixture = await createReportFixture();
        fixture.sockets.other.close();

        expect((await fixture.service.acceptIncomingMessage(toNack({ refusedChannel: { ...CHANNEL, origins: NAMED } }), 'receiver')).right).toEqual(HANDED_ON);
    });

    it.each<[string, WsServerInboundAuthorization | undefined, (fixture: ReportFixture) => Promise<void>]>([
        [
            'the authority does not permit',
            { authorized: true, roomAudience: { recipientPeerIds: ['other'], snapshotVersion: 1 } },
            async () => {}
        ],
        ['has no socket here', undefined, async (fixture) => fixture.sockets.origin.close()],
        ['was written ten reports already', undefined, async (fixture) => {
            for (let index = 0; index < 10; index += 1) {
                const reporter = `earlier-${index}`;
                await fixture.service.acceptIncomingMessage(toNack({ fromPeerId: reporter }), reporter);
            }
            fixture.sockets.origin.sent.length = 0;
        }]
    ])('reaches the origins named after one that %s, and not that one', async (_, authorization, arrange) => {
        const fixture = await createReportFixture({ authorization, reporters: Array.from({ length: 10 }, (_, index) => `earlier-${index}`) });
        await arrange(fixture);

        const answer = await fixture.service.acceptIncomingMessage(toNack({ refusedChannel: { ...CHANNEL, origins: NAMED } }), 'receiver');

        expect(answer.right).toEqual(HANDED_ON);
        expect(readFrames(fixture.sockets.other)).toHaveLength(1);
        expect([...readFrames(fixture.sockets.origin), ...readFrames(fixture.sockets.receiver)]).toEqual([]);
    });

    it('is decoded once by the server before the room authority reads it', async () => {
        const fixture = await createReportFixture({ authorization: { authorized: false, reason: 'unauthorized', logMessage: 'refused', sendNack: false } });
        const report = toReport();
        const parse = vi.spyOn(JSON, 'parse');
        onTestFinished(() => parse.mockRestore());
        const countParses = () => parse.mock.calls.splice(0).filter(([text]) => text === report.payload.resource).length;
        decodeALMessageValue(report);
        decodeALControlMessage(report);
        const onceDecoded = countParses();

        await fixture.service.acceptIncomingMessage(report, 'receiver');

        expect(fixture.authorized).toEqual([report]);
        expect(countParses()).toBe(onceDecoded);
    });

    it.each([
        ['passed on live', 'live'],
        ['fanned out through the outbox', 'outbox']
    ])('writes no row about a value the server %s', async (_, fanout) => {
        const fixture = await createReportFixture({ fanout: fanout === 'outbox' ? 'outbox' : 'live' });
        await fixture.service.acceptIncomingMessage(toValue(), 'origin');
        await expect.poll(() => readFrames(fixture.sockets.receiver).map(({ id }) => id.msgId)).toEqual(['value-1']);
        await settleQueueEngine(fixture.engine);
        const before = await fixture.readRows();

        await fixture.service.acceptIncomingMessage(toNack({ refusedChannel: { ...CHANNEL, origins: NAMED } }), 'receiver');
        await settleQueueEngine(fixture.engine);

        expect(await fixture.readRows()).toBe(before);
        expect(readFrames(fixture.sockets.origin).at(-1)).toEqual(toReport());
        expect(readFrames(fixture.sockets.other)).toHaveLength(1);
    });

    it('leaves an ordinary expired NACK about a fanned-out value to the receipt path, which does write', async () => {
        const fixture = await createReportFixture({ fanout: 'outbox' });
        await fixture.service.acceptIncomingMessage(toValue(), 'origin');
        await expect.poll(() => readFrames(fixture.sockets.receiver)).toHaveLength(1);
        await settleQueueEngine(fixture.engine);
        const before = await fixture.readRows();

        await fixture.service.acceptIncomingMessage(toNack({ reason: 'expired', refusedChannel: undefined }), 'receiver');
        await settleQueueEngine(fixture.engine);

        expect(await fixture.readRows()).not.toBe(before);
        expect(readFrames(fixture.sockets.origin)).toEqual([]);
    });

    it('is refused when it claims to come from another session than its connection\'s', async () => {
        const fixture = await createReportFixture();

        expect((await fixture.service.acceptIncomingMessage(toReport(), 'other')).left?.code).toBe('unauthorized');

        expect(readFrames(fixture.sockets.origin)).toEqual([]);
    });

    it('is refused, unanswered, for a room of another scope than its connection\'s', async () => {
        const fixture = await createReportFixture();
        const foreign = toNack({ refusedChannel: { ...CHANNEL, groupRef: { ...ROOM, workspaceId: 'elsewhere' }, origins: NAMED } });

        expect((await fixture.service.acceptIncomingMessage(foreign, 'receiver')).left?.code).toBe('unauthorized');

        expect([...readFrames(fixture.sockets.origin), ...readFrames(fixture.sockets.receiver)]).toEqual([]);
        expect(fixture.authorized).toEqual([]);
    });

    it.each<[string, WsServerInboundAuthorization, string | object]>([
        [
            'names no origin among those it may be handed to',
            { authorized: true, roomAudience: { recipientPeerIds: ['other'], snapshotVersion: 1 } },
            DROPPED
        ],
        ['reads no room for it', { authorized: true }, DROPPED],
        ['refuses it', { authorized: false, reason: 'unauthorized', logMessage: 'no common room', sendNack: false }, 'unauthorized']
    ])('is refused, unanswered, when the room authority %s', async (_, authorization, expected) => {
        const fixture = await createReportFixture({ authorization });

        const answer = await fixture.service.acceptIncomingMessage(toReport(), 'receiver');

        expect(answer.left?.code ?? answer.right).toEqual(expected);
        expect([...readFrames(fixture.sockets.origin), ...readFrames(fixture.sockets.receiver)]).toEqual([]);
    });

    it('is dropped when no socket here is the origin\'s, and its sender is not told', async () => {
        const fixture = await createReportFixture();
        fixture.sockets.origin.close();
        const rows = await fixture.readRows();

        expect((await fixture.service.acceptIncomingMessage(toReport(), 'receiver')).right)
            .toEqual(DROPPED);

        expect(readFrames(fixture.sockets.receiver)).toEqual([]);
        expect(await fixture.readRows()).toBe(rows);
    });

    it('is withheld past the rate of one stream, before the room is read', async () => {
        const fixture = await createReportFixture();
        const connection = fixture.socketServer.connections.get('receiver')!;

        for (let index = 0; index < 10; index += 1) {
            const report = toNack({ toPeerId: index % 2 === 0 ? 'origin' : 'other' }, `report-${index}`);
            await fixture.socketServer.dispatchConnectionMessage(connection, JSON.stringify(report));
        }

        expect([readFrames(fixture.sockets.origin).length, readFrames(fixture.sockets.other).length]).toEqual([2, 2]);
        expect(fixture.authorized).toHaveLength(4);
        expect(readFrames(fixture.sockets.receiver)).toEqual([]);
    });

    it('of 199 receivers at once reaches the origin ten times, and ten times more a second later', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const reporters = Array.from({ length: 199 }, (_, index) => `receiver-${index}`);
        const fixture = await createReportFixture({ reporters });
        const reportAll = async () => {
            const answers = [];
            for (const reporter of reporters) {
                answers.push((await fixture.service.acceptIncomingMessage(toNack({ fromPeerId: reporter }), reporter)).right);
            }
            return answers;
        };

        const answers = await reportAll();
        expect(readFrames(fixture.sockets.origin)).toHaveLength(10);
        expect(answers).toEqual([...Array(10).fill(HANDED_ON), ...Array(189).fill(DROPPED)]);

        vi.setSystemTime(Date.now() + 1_000);
        await reportAll();
        expect(readFrames(fixture.sockets.origin)).toHaveLength(20);
        expect(reporters.flatMap((reporter) => readFrames(fixture.reporterSockets.get(reporter)!))).toEqual([]);
    });

    it('finds the origin\'s rate unspent on a new connection of its session, and nothing is held for the old one', async () => {
        const reporters = Array.from({ length: 12 }, (_, index) => `receiver-${index}`);
        const fixture = await createReportFixture({ reporters });
        const reportTwelveTimes = async () => {
            for (const reporter of reporters) {
                await fixture.service.acceptIncomingMessage(toNack({ fromPeerId: reporter }), reporter);
            }
        };
        await reportTwelveTimes();
        expect(readFrames(fixture.sockets.origin)).toHaveLength(10);
        expect(fixture.capacityCounts.getCounts().held.connections).toBe(1);

        await fixture.sockets.origin.receiveClose(1006, '');
        await reportTwelveTimes();
        expect(fixture.capacityCounts.getCounts().held.connections).toBe(0);

        const reconnected = new SimulatedWebSocket('ws://origin');
        await reconnected.open();
        attachTestWebSocket(fixture.socketServer, new ConnectionContext({ id: 'origin', socket: reconnected }));
        await reportTwelveTimes();
        expect(readFrames(reconnected)).toHaveLength(10);
    });

    it('reaches the origin while five other members report about it as often as their connections may', async () => {
        const startMs = 1_760_000_000_000;
        vi.useFakeTimers({ toFake: ['Date'], now: startMs });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const frequent = ['frequent-0', 'frequent-1', 'frequent-2', 'frequent-3', 'frequent-4'];
        const single = Array.from({ length: 20 }, (_, index) => `single-${index}`);
        const fixture = await createReportFixture({ reporters: [...frequent, ...single] });
        const report = async (elapsedMs: number, reporter: string) => {
            vi.setSystemTime(startMs + elapsedMs);
            const connection = fixture.socketServer.connections.get(reporter)!;
            await fixture.socketServer.dispatchConnectionMessage(connection, JSON.stringify(toNack({ fromPeerId: reporter }, `${reporter}-${elapsedMs}`)));
        };

        for (let elapsedMs = 0; elapsedMs <= 21_000; elapsedMs += 100) {
            // The first time each may send four at once, and then one every 500 ms.
            for (let copy = 0; copy < (elapsedMs < 500 ? 4 : 1); copy += 1) {
                await report(elapsedMs, frequent[elapsedMs / 100 % 5]!);
            }
            if (elapsedMs % 1_000 === 0 && elapsedMs > 0 && elapsedMs <= 20_000) {
                await report(elapsedMs + 50, single[elapsedMs / 1_000 - 1]!);
            }
        }

        const heardFrom = readFrames(fixture.sockets.origin).map(({ id }) => id.senderId);
        expect(single.filter((reporter) => !heardFrom.includes(reporter))).toEqual([]);
        // Three at once, and one more every two seconds.
        expect(frequent.map((reporter) => heardFrom.filter((senderId) => senderId === reporter).length)).toEqual([13, 13, 13, 13, 13]);
    });

    it('of one session reach the origin three times at once and once more every two seconds, on a new connection too', async () => {
        const startMs = 1_760_000_000_000;
        vi.useFakeTimers({ toFake: ['Date'], now: startMs });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const fixture = await createReportFixture();
        const reportAt = async (elapsedMs: number) => {
            vi.setSystemTime(startMs + elapsedMs);
            for (let index = 0; index < 5; index += 1) {
                await fixture.service.acceptIncomingMessage(toReport(`report-${elapsedMs}-${index}`), 'receiver');
            }
            return readFrames(fixture.sockets.origin).length;
        };
        expect([await reportAt(0), await reportAt(1_999)]).toEqual([3, 3]);

        await fixture.sockets.receiver.receiveClose(1006, '');
        const reconnected = new SimulatedWebSocket('ws://receiver');
        await reconnected.open();
        attachTestWebSocket(fixture.socketServer, new ConnectionContext({ id: 'receiver', socket: reconnected }));

        expect([await reportAt(1_999), await reportAt(2_000), await reportAt(4_000), await reportAt(60_000)]).toEqual([3, 4, 5, 8]);
    });

    it('of several flooding connections reaches the origin ten times, and one origin\'s flood costs another nothing', async () => {
        const reporters = ['hostile-1', 'hostile-2', 'hostile-3', 'hostile-4', 'hostile-5'];
        const fixture = await createReportFixture({ reporters });
        await Promise.all(reporters.map(async (reporter) => {
            const connection = fixture.socketServer.connections.get(reporter)!;
            for (let index = 0; index < 20; index += 1) {
                const report = toNack({ fromPeerId: reporter }, `${reporter}-${index}`);
                await fixture.socketServer.dispatchConnectionMessage(connection, JSON.stringify(report));
            }
        }));
        await fixture.service.acceptIncomingMessage(toNack({ toPeerId: 'other' }), 'receiver');

        expect(readFrames(fixture.sockets.origin)).toHaveLength(10);
        expect(readFrames(fixture.sockets.other)).toHaveLength(1);
        expect(reporters.flatMap((reporter) => readFrames(fixture.reporterSockets.get(reporter)!))).toEqual([]);
    });
});

describe('a NACK reason the server does not know', () => {
    it('is refused, changes no row and reaches nobody', async () => {
        const fixture = await createReportFixture({ fanout: 'outbox' });
        await fixture.service.acceptIncomingMessage(toValue(), 'origin');
        await expect.poll(() => readFrames(fixture.sockets.receiver)).toHaveLength(1);
        await settleQueueEngine(fixture.engine);
        const before = await fixture.readRows();
        const report = toNack({ reason: 'expired', refusedChannel: undefined });
        const unfamiliar: ALMessage = {
            ...report,
            payload: { ...report.payload, resource: report.payload.resource.replace('"expired"', '"made-up-reason"') }
        };

        expect((await fixture.service.acceptIncomingMessage(unfamiliar, 'receiver')).left?.code).toBe('malformed');
        await settleQueueEngine(fixture.engine);

        expect(await fixture.readRows()).toBe(before);
        expect(readFrames(fixture.sockets.origin)).toEqual([]);
        expect(readFrames(fixture.sockets.receiver)).toHaveLength(1);
    });
});

interface ReportFixtureInput {
    readonly authorization?: WsServerInboundAuthorization;
    readonly fanout?: 'live' | 'outbox';
    /** Further receivers with a socket of their own; absent, none. */
    readonly reporters?: readonly string[];
}

async function createReportFixture(input: ReportFixtureInput = {}): Promise<ReportFixture> {
    const socketServer = new JsonWebSocketServer();
    const sockets = {
        origin: new SimulatedWebSocket('ws://origin'),
        receiver: new SimulatedWebSocket('ws://receiver'),
        other: new SimulatedWebSocket('ws://other')
    };
    const reporterSockets = new Map((input.reporters ?? []).map((peerId) => [peerId, new SimulatedWebSocket(`ws://${peerId}`)]));
    for (const [peerId, socket] of [...Object.entries(sockets), ...reporterSockets]) {
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
    }
    const engine = new InboxOutboxEngine();
    engine.start();
    const outbox = new InMemoryQueueBox();
    const inbox = new InMemoryQueueBox();
    const outboundState = createInMemoryALAdmissionState(outbox);
    const inboundState = createInMemoryALAdmissionState(inbox);
    const authorized: ALMessage[] = [];
    const capacityCounts = new WsQueueBoxServerCapacityCounts(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS);
    const service = createDefaultWsQueueBoxServerService({
        capacityCounts,
        inboundVolatileStores: undefined,
        inboundStores: createDefaultInMemoryALInboundRuntimeStores({ inboundBackend: new InMemoryAdmissionBackend(inboundState, Date.now) }),
        outbox,
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            outboundBackend: new InMemoryAdmissionBackend(outboundState, Date.now)
        }),
        socket: socketServer,
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        name: 'server',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => socketServer.connections.get(peerId)?.isOpen ? [{ peerId, connectionId: peerId }] : [],
            resolveGroupRecipients: () => [{ peerId: 'receiver', connectionId: 'receiver' }]
        }
    });
    service.authorizeInboundMessagesWith({
        sendNacks: true,
        authorize: async (message) => {
            authorized.push(message);
            return input.authorization ??
                { authorized: true, roomAudience: { recipientPeerIds: ['origin', 'receiver', 'other'], snapshotVersion: 1 } };
        }
    });
    service.onAnyInboxMessageDo('router', {
        onMessage: async (message) => {
            if (input.fanout === 'outbox') {
                await service.enqueueOutboxIfAbsent(message, {
                    admittedAudience: ['receiver'],
                    admittedConnectionGenerationIds: undefined,
                    recipientScope: undefined
                });
                return;
            }
            service.sendToTargets(message);
        }
    });
    onTestFinished(async () => {
        await service.dispose();
        await engine.stop();
    });
    return {
        service,
        socketServer,
        engine,
        sockets,
        reporterSockets,
        capacityCounts,
        readRows: async () =>
            JSON.stringify([
                [...outboundState.data],
                [...inboundState.data],
                await readQueueRows(outbox),
                await readQueueRows(inbox)
            ]),
        authorized
    };
}

async function readQueueRows(queue: InMemoryQueueBox): Promise<readonly string[]> {
    return await Promise.all((await queue.getAllKeys()).map(async (key) => JSON.stringify(await queue.getItem(key))));
}

function toValue(): ALMessage {
    const nowMs = Date.now();
    return {
        id: { v: 4, msgId: 'value-1', ts: nowMs, senderId: 'origin', traceId: TRACE_ID },
        route: { topicId: CHANNEL.topicId, resourceId: 'avatar', contextId: ROOM.groupId },
        targets: { mode: 'multicast', groupRef: ROOM },
        constraints: { expiresAtMs: nowMs + 30_000 },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: { typeId: CHANNEL.typeId, contentType: 'application/json', resource: '{}' }
    };
}

function toNack(fields: Partial<ALNackPayload>, msgId = 'report-1'): ALMessage {
    const { refusedChannel, ...payload } = toTestALNackPayload({
        msgId: 'value-1',
        fromPeerId: 'receiver',
        toPeerId: 'origin',
        reason: 'none-kept',
        refusedChannel: { ...CHANNEL, origins: [{ peerId: fields.toPeerId ?? 'origin', lateByMs: 110 }] },
        ...fields
    });
    return newALNackControlMessage(
        { v: 4, msgId, senderId: payload.fromPeerId, ts: 1, traceId: TRACE_ID },
        refusedChannel === undefined ? payload : { ...payload, refusedChannel }
    );
}

function toReport(msgId = 'report-1'): ALMessage {
    return toNack({}, msgId);
}

function readFrames(socket: SimulatedWebSocket): readonly ALMessage[] {
    return socket.sent.map(decodeSentALMessage);
}

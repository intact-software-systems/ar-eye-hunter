import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import { toALPublicationStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import {
    connect,
    createCapacityService,
    dispatchFrame,
    DURABLE_EFFECT_TTL_MS,
    flushTurns,
    holdAdmissions,
    PEER_ID,
    readNacks,
    readOwner,
    toMessage,
    toRoomMessage,
    TWO_FRAME_LIMITS,
    VOLATILE_EFFECT_TTL_MS,
    type CapacityServiceFixture
} from './socket-ingress-capacity-fixture.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

const KIB = 1024;
const OVER_ID_LIMIT = 'k'.repeat(129);
/** About 50 KiB of payload, within the 64 KiB a payload may hold: three of them pass a 128 KiB byte figure, two do not. */
const LARGE_RESOURCE = JSON.stringify({ text: 'x'.repeat(50 * KIB) });

interface SenderLimitCase {
    readonly limit: string;
    readonly sender: Partial<WsQueueBoxServerCapacityLimits['sender']>;
    /** The messages the gate admits first, which the limit needs held; then the refused one. */
    readonly toMessages: (fixture: CapacityServiceFixture) => readonly [readonly ALMessage[], ALMessage];
}

const SENDER_LIMIT_CASES: readonly SenderLimitCase[] = [
    {
        limit: 'send-bytes',
        sender: { sendBytes: { perSecond: 128 * KIB, burst: 128 * KIB } },
        toMessages: () => [[toLargeMessage('first'), toLargeMessage('second')], toLargeMessage('refused')]
    },
    {
        limit: 'live-messages',
        sender: { liveMessages: 1 },
        toMessages: () => [[toMessage('first')], toMessage('refused')]
    },
    {
        limit: 'live-bytes',
        sender: { liveBytes: 128 * KIB },
        toMessages: () => [[toLargeMessage('first'), toLargeMessage('second')], toLargeMessage('refused')]
    },
    {
        limit: 'tracks',
        sender: { tracks: 1 },
        toMessages: () => [[toOrderedMessage('first', 'track-a')], toOrderedMessage('refused', 'track-b')]
    },
    {
        limit: 'track-rate, at the shipped 2 a second, burst 4',
        sender: {},
        toMessages: () => [
            [1, 2, 3, 4].map((seq) => toOrderedMessage(`admitted-${seq}`, 'track', seq)),
            toOrderedMessage('refused', 'track', 5)
        ]
    },
    {
        limit: 'deadline-horizon',
        sender: {},
        toMessages: (fixture) => [[], {
            ...toMessage('refused'),
            constraints: { expiresAtMs: fixture.clock.epochMs + 31 * 60_000 }
        }]
    },
    {
        limit: 'id-length, message id',
        sender: {},
        toMessages: () => [[], toMessage(OVER_ID_LIMIT)]
    },
    {
        limit: 'id-length, ordering key',
        sender: {},
        toMessages: () => [[], toOrderedMessage('refused', OVER_ID_LIMIT)]
    },
    {
        limit: 'id-length, supersedence key',
        sender: {},
        toMessages: () => [[], toSupersedingMessage('refused', { supersedenceKey: OVER_ID_LIMIT })]
    },
    {
        limit: 'id-length, replaced message id',
        sender: {},
        toMessages: () => [[], toSupersedingMessage('refused', { supersedenceKey: 'stream', replacesMsgId: OVER_ID_LIMIT })]
    }
];

describe('the WS server enforcing its capacity gates', () => {
    it('refuses the 45th data send of one stream at one instant, stores nothing for it, NACKs it, and admits it 50 ms later', async () => {
        const fixture = await createCapacityService({});

        for (let index = 0; index < 45; index += 1) {
            await dispatchFrame(fixture, toMessage(`burst-${index}`));
        }

        await expect(readOwner(fixture, 'burst-43')).resolves.toBeDefined();
        await expect(readOwner(fixture, 'burst-44')).resolves.toBeUndefined();
        expect(readNacks(fixture.socket)).toEqual([toCapacityNack(fixture, 'burst-44')]);
        expect(fixture.counts.getCounts()).toMatchObject({
            refused: {
                frameRate: 0,
                frameBytes: 0,
                framesInFlight: 0,
                bytesInFlight: 0,
                sendRate: 1,
                sendBytes: 0,
                liveMessages: 0,
                liveBytes: 0,
                tracks: 0,
                deadlineHorizon: 0,
                idLength: 0
            },
            refusalNacks: { sent: 1, withheld: 0, unaddressed: 0 },
            peaks: { liveMessages: 44, streams: 1 },
            held: { senders: 1 }
        });

        fixture.clock.epochMs += 50;
        await dispatchFrame(fixture, toMessage('burst-44'));

        await expect(readOwner(fixture, 'burst-44')).resolves.toBeDefined();
        expect(readNacks(fixture.socket)).toHaveLength(1);
    });

    it('stores a quiet stream\'s sends from its own floor while a busy stream of the same sender is refused overloaded', async () => {
        const fixture = await createCapacityService({});

        for (let index = 0; index < 50; index += 1) {
            await dispatchFrame(fixture, toMessage(`busy-${index}`));
        }
        for (const msgId of ['quiet-1', 'quiet-2']) {
            await dispatchFrame(fixture, toTypedMessage(msgId, 'quiet.v1'));
        }

        for (const msgId of ['quiet-1', 'quiet-2']) {
            await expect(readOwner(fixture, msgId)).resolves.toBeDefined();
        }
        expect(readNacks(fixture.socket).map(({ msgId, reason }) => [msgId, reason]))
            .toEqual(Array.from({ length: 6 }, (_, index) => [`busy-${44 + index}`, 'overloaded']));
        expect(fixture.counts.getCounts()).toMatchObject({ refused: { sendRate: 6 }, peaks: { streams: 2 } });
    });

    it.each(SENDER_LIMIT_CASES)('refuses a send past $limit the same way', async ({ sender, toMessages }) => {
        const limits = { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS, sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, ...sender } };
        const fixture = await createCapacityService({ limits });
        const [admitted, refused] = toMessages(fixture);

        for (const message of admitted) {
            expect((await fixture.service.acceptIncomingMessage(message, PEER_ID)).right?.kind).toBe('admitted');
        }
        const result = await fixture.service.acceptIncomingMessage(refused, PEER_ID);

        expect(result.left).toEqual({ code: 'capacity', message: expect.any(String) });
        await expect(readOwner(fixture, refused.id.msgId)).resolves.toBeUndefined();
        expect(readNacks(fixture.socket)).toEqual([toCapacityNack(fixture, refused.id.msgId)]);
        expect(Object.values(fixture.counts.getCounts().refused).reduce((sum, count) => sum + count, 0)).toBe(1);
    });

    it('answers a retained send past a limit with no pending row and one overloaded NACK, not the room\'s', async () => {
        const fixture = await createCapacityService({});
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: true,
            authorize: async () => ({
                authorized: false,
                reason: 'not-yet-in-sync',
                logMessage: 'Room snapshot is catching up',
                sendNack: true,
                serverSnapshotVersion: 1
            })
        });
        const refused = toSupersedingMessage('retained-refused', { supersedenceKey: OVER_ID_LIMIT }, toRoomMessage('retained-refused'));

        await dispatchFrame(fixture, refused);
        const result = await fixture.service.acceptIncomingMessage(
            toSupersedingMessage(
                'retained-refused-direct',
                { supersedenceKey: OVER_ID_LIMIT },
                toRoomMessage('retained-refused-direct')
            ),
            PEER_ID
        );

        expect(result.left?.code).toBe('capacity');
        expect(await fixture.workQueue.getAllKeys()).toEqual([]);
        expect(readNacks(fixture.socket)).toEqual([
            toCapacityNack(fixture, 'retained-refused'),
            toCapacityNack(fixture, 'retained-refused-direct')
        ]);
        expect(fixture.counts.getCounts().held.senders).toBe(1);
    });

    it('keeps four messages of a sender that wait for their room and answers the fifth overloaded, with no row', async () => {
        const fixture = await createCapacityService({});
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async () => ({
                authorized: false,
                reason: 'not-yet-in-sync',
                logMessage: 'Room snapshot is catching up',
                sendNack: false,
                serverSnapshotVersion: 1
            })
        });

        for (let index = 0; index < 5; index += 1) {
            await dispatchFrame(fixture, toRoomMessage(`waiting-${index}`));
        }

        expect(await fixture.workQueue.getAllKeys()).toHaveLength(4);
        expect(readNacks(fixture.socket)).toEqual([toCapacityNack(fixture, 'waiting-4')]);
    });

    it('keeps four rows that wait for their room in both stores together', async () => {
        const fixture = await createCapacityService({ volatileStores: 'with-volatile-lane' });
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async () => ({
                authorized: false,
                reason: 'not-yet-in-sync',
                logMessage: 'Room snapshot is catching up',
                sendNack: false,
                serverSnapshotVersion: 1
            })
        });
        const results = [];
        for (const algo of ['local-inbox', 'volatile'] as const) {
            for (let index = 0; index < 3; index += 1) {
                const message: ALMessage = { ...toRoomMessage(`waiting-${index}`), qos: { durability: { algo } } };
                results.push(await fixture.service.acceptIncomingMessage(message, PEER_ID));
            }
        }

        expect(results.map((result) => result.right?.kind ?? result.left?.code))
            .toEqual([...Array<string>(4).fill('pending-admission'), 'capacity', 'capacity']);
    });

    it('answers the public message entry as the socket: the sender gate refuses with a capacity rejection', async () => {
        const fixture = await createCapacityService({});

        const results = [];
        for (let index = 0; index < 45; index += 1) {
            results.push(await fixture.service.acceptIncomingMessage(toMessage(`direct-${index}`), PEER_ID));
        }

        expect(results.slice(0, 44).every((result) => result.right?.kind === 'admitted')).toBe(true);
        expect(results[44]?.left).toEqual({
            code: 'capacity',
            message: 'The send-rate limit does not hold a cost of 1 now; it does in 50 ms.'
        });
        expect(Object.keys(results[44]?.left ?? {})).toEqual(['code', 'message']);
        expect(readNacks(fixture.socket)).toEqual([toCapacityNack(fixture, 'direct-44')]);
    });

    it('refuses a data frame past the frame burst before any authority reads it, and NACKs it', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        const authorized: string[] = [];
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async (message) => {
                authorized.push(message.id.msgId);
                return { authorized: true };
            }
        });

        for (const msgId of ['first', 'second', 'refused-frame']) {
            await dispatchFrame(fixture, toRoomMessage(msgId));
        }

        expect(authorized).toEqual(['first', 'second']);
        await expect(readOwner(fixture, 'refused-frame')).resolves.toBeUndefined();
        expect(readNacks(fixture.socket)).toEqual([toCapacityNack(fixture, 'refused-frame')]);
        expect(fixture.counts.getCounts().refused).toMatchObject({ frameRate: 1, sendRate: 0 });
        expect(fixture.counts.getCounts().held.senders).toBe(1);
    });

    it('drops a control, an undecodable frame and a frame claiming another sender past the frame burst, NACKing none', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        await dispatchFrame(fixture, toMessage('first'));
        await dispatchFrame(fixture, toMessage('second'));
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'ack-1', senderId: PEER_ID, ts: fixture.clock.epochMs, traceId: 'trace-capacity-ack' },
            toTestALAckPayload({ ackedMsgId: 'first', fromPeerId: PEER_ID, toPeerId: 'origin' })
        );
        const foreign: ALMessage = { ...toMessage('foreign'), id: { ...toMessage('foreign').id, senderId: 'another-session' } };

        await dispatchFrame(fixture, ack);
        await fixture.server.dispatchConnectionMessage(fixture.connection, '{"not":"a message"}');
        await dispatchFrame(fixture, foreign);

        expect(readNacks(fixture.socket)).toEqual([]);
        expect(fixture.counts.getCounts().refused.frameRate).toBe(3);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 0, withheld: 0, unaddressed: 3 });
    });

    it('releases a frame\'s hold in flight once the sender gate refuses its message, and keeps an admitted one\'s', async () => {
        // A one-byte stream floor holds no message, so every send takes the session's one token.
        const limits: WsQueueBoxServerCapacityLimits = {
            ...TWO_FRAME_LIMITS,
            sender: {
                ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
                sendRate: { perSecond: 1, burst: 1 },
                streamSendRate: { perSecond: 1, burst: 1 },
                streamSendBytes: { perSecond: 1, burst: 1 }
            }
        };
        const fixture = await createCapacityService({ limits });
        const releaseAdmissions = holdAdmissions(fixture.admissionStore);

        const dispatched: Promise<void>[] = [];
        try {
            dispatched.push(dispatchFrame(fixture, toMessage('admitted')));
            dispatched.push(dispatchFrame(fixture, toMessage('refused-send')));
            await expect.poll(() => fixture.counts.getCounts().refused.sendRate).toBe(1);
            fixture.clock.epochMs += 1_000;
            dispatched.push(dispatchFrame(fixture, toMessage('after-release')));
            expect(fixture.counts.getCounts().refused.framesInFlight).toBe(0);
            fixture.clock.epochMs += 1_000;
            dispatched.push(dispatchFrame(fixture, toMessage('over-limit')));
            expect(fixture.counts.getCounts().refused.framesInFlight).toBe(1);
        }
        finally {
            releaseAdmissions();
        }
        await Promise.all(dispatched);
        await expect(readOwner(fixture, 'admitted')).resolves.toBeDefined();
        await expect(readOwner(fixture, 'refused-send')).resolves.toBeUndefined();
        await expect(readOwner(fixture, 'after-release')).resolves.toBeDefined();
        await expect(readOwner(fixture, 'over-limit')).resolves.toBeUndefined();
        expect(readNacks(fixture.socket).map(({ msgId }) => msgId)).toEqual(['refused-send', 'over-limit']);
    });

    it('holds a frame in flight until its admission resolves, and refuses one past the frames in flight (wiring condition 3)', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        let releaseAuthorization: () => void = () => undefined;
        const authorized = new Promise<void>((resolve) => {
            releaseAuthorization = resolve;
        });
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async () => {
                await authorized;
                return { authorized: true };
            }
        });

        const held = ['held-1', 'held-2'].map((msgId) => dispatchFrame(fixture, toRoomMessage(msgId)));
        await flushTurns();
        fixture.clock.epochMs += 1_000;
        await dispatchFrame(fixture, toRoomMessage('over-limit'));

        expect(fixture.counts.getCounts().refused).toMatchObject({ frameRate: 0, framesInFlight: 1 });
        expect(fixture.counts.getCounts().peaks.framesInFlight).toBe(2);
        releaseAuthorization();
        await Promise.all(held);
        await dispatchFrame(fixture, toRoomMessage('after-release'));
        expect(fixture.counts.getCounts().refused.framesInFlight).toBe(1);
        for (const msgId of ['held-1', 'held-2', 'after-release']) {
            await expect(readOwner(fixture, msgId)).resolves.toBeDefined();
        }
        await expect(readOwner(fixture, 'over-limit')).resolves.toBeUndefined();
    });

    it('drops a closed connection\'s gate state and keeps its sender\'s state across the reconnect', async () => {
        const fixture = await createCapacityService({});
        for (let index = 0; index < 44; index += 1) {
            await dispatchFrame(fixture, toMessage(`before-${index}`));
        }
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });

        fixture.server.dispatchConnectionClose(fixture.connection, 1000, 'reconnect');
        expect(fixture.counts.getCounts().held).toEqual({ connections: 0, senders: 1 });
        const reconnected = await connect(fixture.server);
        await fixture.server.dispatchConnectionMessage(reconnected.connection, JSON.stringify(toMessage('after-reconnect')));

        expect(fixture.counts.getCounts().refused.sendRate).toBe(1);
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });
        await expect(readOwner(fixture, 'after-reconnect')).resolves.toBeUndefined();
        expect(readNacks(reconnected.socket)).toEqual([toCapacityNack(fixture, 'after-reconnect')]);
    });

    it('dates a deadline on the inbound admission\'s clock, not the outbound one (wiring condition 1)', async () => {
        const fixture = await createCapacityService({});
        const message: ALMessage = { ...toMessage('named-deadline'), constraints: { expiresAtMs: fixture.clock.epochMs + 10_000 } };

        expect((await fixture.service.acceptIncomingMessage(message, PEER_ID)).right?.kind).toBe('admitted');

        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(10_000);
    });

    it('gives a message that names no deadline the retention of the store its lane writes it to (wiring condition 2)', async () => {
        const fixture = await createCapacityService({ volatileStores: 'with-volatile-lane' });

        await fixture.service.acceptIncomingMessage(toMessage('volatile'), PEER_ID);
        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(VOLATILE_EFFECT_TTL_MS);

        const durable: ALMessage = { ...toMessage('durable'), qos: { durability: { algo: 'local-inbox' } } };
        expect((await fixture.service.acceptIncomingMessage(durable, PEER_ID)).right?.kind).toBe('admitted');
        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(DURABLE_EFFECT_TTL_MS);
    });

    it('judges a socket frame whose room authority is behind on the retain path, and retains one within the limits', async () => {
        const fixture = await createCapacityService({});
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async () => ({
                authorized: false,
                reason: 'not-yet-in-sync',
                logMessage: 'Room snapshot is catching up',
                sendNack: false,
                serverSnapshotVersion: 1
            })
        });
        const message: ALMessage = { ...toRoomMessage('retained'), constraints: { expiresAtMs: fixture.clock.epochMs + 60_000 } };

        await dispatchFrame(fixture, message);

        expect(fixture.counts.getCounts().peaks).toMatchObject({ liveMessages: 1, farthestDeadlineAheadMs: { data: 60_000 } });
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });
        expect(await fixture.workQueue.getAllKeys()).toHaveLength(1);
    });

    it('keeps a replacing connection\'s state when the connection it replaced closes after it', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        await dispatchFrame(fixture, toMessage('on-replaced'));
        const replacement = await connect(fixture.server);
        for (const msgId of ['on-replacement-1', 'on-replacement-2']) {
            await fixture.server.dispatchConnectionMessage(replacement.connection, JSON.stringify(toMessage(msgId)));
        }
        expect(fixture.counts.getCounts().held.connections).toBe(2);

        fixture.server.dispatchConnectionClose(fixture.connection, 1000, 'connection-replaced');
        await fixture.server.dispatchConnectionMessage(replacement.connection, JSON.stringify(toMessage('on-replacement-3')));

        expect(fixture.counts.getCounts().held.connections).toBe(1);
        expect(fixture.counts.getCounts().refused.frameRate).toBe(1);
    });

    it('refuses no live channel\'s send to the two other sessions of a three-agent room for its key\'s length', async () => {
        const fixture = await createCapacityService({});
        fixture.service.authorizeInboundMessagesWith({ sendNacks: false, authorize: async () => ({ authorized: true }) });
        const room = toRoomMessage('live-pose');
        const narrowed: ALMessage = {
            ...room,
            targets: {
                mode: 'broadcast',
                scope: 'room',
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' },
                recipientPeerIds: ['0f8fad5b-d9cb-469f-a165-70867728950e', '7c9e6679-7425-40de-944b-e07fc1f90ae7']
            }
        };
        const live: ALMessage = {
            ...narrowed,
            qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: toALPublicationStreamKey(narrowed) } } }
        };

        await dispatchFrame(fixture, live);

        expect(fixture.counts.getCounts().held.senders).toBe(1);
        expect(fixture.counts.getCounts().refused.idLength).toBe(0);
        await expect(readOwner(fixture, 'live-pose')).resolves.toBeDefined();
    });

    it('judges no control at the sender gate, so a control holds no sender state', async () => {
        const fixture = await createCapacityService({});
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'ack-1', senderId: PEER_ID, ts: fixture.clock.epochMs, traceId: 'trace-capacity-ack' },
            toTestALAckPayload({ ackedMsgId: 'unknown-message', fromPeerId: PEER_ID, toPeerId: 'origin' })
        );

        await fixture.service.acceptIncomingMessage(ack, PEER_ID);

        expect(fixture.counts.getCounts().held.senders).toBe(0);
    });

    it('drops every gate state when the service is disposed', async () => {
        const fixture = await createCapacityService({});
        await dispatchFrame(fixture, toMessage('before-dispose'));
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });

        await fixture.dispose();

        expect(fixture.counts.getCounts().held).toEqual({ connections: 0, senders: 0 });
    });
});

function toCapacityNack(fixture: CapacityServiceFixture, msgId: string): ALNackPayload {
    return {
        fromPeerId: 'server',
        toPeerId: PEER_ID,
        logicalRecipientPeerId: 'server',
        originPeerId: PEER_ID,
        msgId,
        reason: 'overloaded',
        observedAtEpochMs: fixture.clock.epochMs,
        proof: null
    };
}

function toLargeMessage(msgId: string): ALMessage {
    const message = toMessage(msgId);
    return { ...message, payload: { ...message.payload, resource: LARGE_RESOURCE } };
}

function toOrderedMessage(msgId: string, orderingKey: string, seq = 1): ALMessage {
    return { ...toMessage(msgId), ordering: { orderingKey, seq } };
}

function toSupersedingMessage(
    msgId: string,
    opts: Readonly<{ supersedenceKey: string; replacesMsgId?: string; }>,
    message: ALMessage = toMessage(msgId)
): ALMessage {
    return { ...message, qos: { supersedence: { algo: 'latest-wins', opts } } };
}

function toTypedMessage(msgId: string, typeId: string): ALMessage {
    const message = toMessage(msgId);
    return { ...message, payload: { ...message.payload, typeId } };
}

import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    DIRECT_MESSAGE_MAX_PENDING_BYTES,
    DIRECT_MESSAGE_MAX_PENDING_PER_TURN_KEY,
    DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES,
    type DirectMessageDelivery
} from '@shared-server/rallar-system/communication/direct-message-delivery.ts';
import {
    installRtcSignalDelivery,
    toRtcSignalPairKey
} from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import { isRtcSignalingMessage } from '@shared-server/rallar-system/communication/is-rtc-signaling-message.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { ReplicaLinkReceivedDirectMessage } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { REPLICA_LINK_MAX_UNANSWERED_BYTES, REPLICA_LINK_SENDER_SHARE } from '@shared-server/rallar-system/replica-link/replica-link-unanswered-bytes.ts';
import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { toSafeApiTimingRecord } from '../../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { createServerIngressFixture, type ServerIngressFixture } from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import {
    A,
    addProcess,
    advance,
    B,
    C,
    createCluster,
    freeze,
    startAll,
    type TestCluster as LinkCluster
} from '../replica-link/replica-link-test-cluster.ts';
import { SESSION, TestCluster, TestProcess } from '../websocket/session-route/session-route-test-cluster.ts';
import {
    admitRoomNamingSignals,
    createRoomCheckOfMembers,
    createRtcSignalingMessage,
    NO_DIRECT_MESSAGE_COUNTS
} from './rtc-signaling-fixture.ts';

interface ApiProcess {
    readonly fixture: ServerIngressFixture;
    readonly delivery: DirectMessageDelivery;
    readonly turns: KeyedSerialRuns<string>;
    readonly timing: RallarTimingEvent[];
}

/** An API process of the cluster: its sender's socket is `sender`, and its links reach the processes added beside it. */
async function addApiProcess(
    cluster: LinkCluster,
    streamId: string,
    decideDelivery: DecideSessionRouteDelivery = deliverToOpenSocket,
    options: Parameters<typeof createServerIngressFixture>[2] = {}
): Promise<ApiProcess> {
    const fixture = await createServerIngressFixture(undefined, 'sender', { isExemptSignal: isRtcSignalingMessage, ...options });
    admitRoomNamingSignals(fixture.service);
    const turns = new KeyedSerialRuns<string>();
    const timing: RallarTimingEvent[] = [];
    const delivery = installRtcSignalDelivery({
        service: fixture.service,
        links: addProcess(cluster, streamId).service,
        decideDelivery,
        roomCheck: createRoomCheckOfMembers('sender', 'receiver', 'other', 'nobody', SESSION),
        turns,
        nowEpochMs: () => Date.now(),
        timing: (event) => timing.push(event),
        ownStreamId: streamId
    });
    return { fixture, delivery, turns, timing };
}

async function connectReceiver({ fixture }: ApiProcess): Promise<SimulatedWebSocket> {
    const receiver = new SimulatedWebSocket('ws://receiver');
    await receiver.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: receiver }));
    return receiver;
}

async function send(process: ApiProcess, message: ALMessage): Promise<void> {
    expect((await process.fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
}

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

/** A signal as it comes over a link from process B: JSON this process still has to decode. */
const fromLink = (message: ALMessage, scope: StateScope = SCOPE): ReplicaLinkReceivedDirectMessage => ({
    peerStreamId: B,
    scope,
    recipientSessionIds: ['receiver'],
    message: JSON.parse(JSON.stringify(message))
});

const textsOf = (messages: readonly ALMessage[]): string[] => messages.map((message) => toALWireText(message));

describe('an RTC signal whose recipient is connected here', () => {
    it('is written once by the time its arrival is answered, and kept in no store', async () => {
        const cluster = createCluster();
        const process = await addApiProcess(cluster, A);
        const receiver = await connectReceiver(process);
        const message = createRtcSignalingMessage('offer-1');

        await send(process, message);

        expect(receiver.sent).toEqual(textsOf([message]));
        expect(process.fixture.delivered).toEqual([]);
        expect(process.fixture.admission.data.size).toBe(0);
        expect(process.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 1, written: 1 });
        expect(process.timing.map((row) => toSafeApiTimingRecord(JSON.stringify(row)))).toMatchObject([
            { component: 'rtc-signaling-relay', operation: 'local-send', status: 'ok', details: { sentCount: 1 } }
        ]);
    });

    it('is dropped while this process\'s own lease is not valid, and sent to no other process', async () => {
        const cluster = createCluster();
        const process = await addApiProcess(cluster, A, () => 'refuse');
        const other = await addApiProcess(cluster, B);
        const receiver = await connectReceiver(process);
        await startAll(cluster);

        await send(process, createRtcSignalingMessage('offer-1'));
        await cluster.sockets.settle();

        expect(receiver.sent).toEqual([]);
        expect(process.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            accepted: 1,
            dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'lease-not-valid': 1 }
        });
        expect(other.delivery.getCounts()).toEqual(NO_DIRECT_MESSAGE_COUNTS);
    });

    it('is dropped when its socket drops the frame, and the signals after it are written', async () => {
        const process = await addApiProcess(createCluster(), A);
        const written: string[] = [];
        let isFull = true;
        const socket = {
            readyState: 1,
            send: (text: string): number => {
                if (isFull) {
                    return 0;
                }
                written.push(text);
                return text.length;
            },
            close: () => {}
        };
        process.fixture.server.connections.set('receiver', new ConnectionContext({ id: 'receiver', socket }));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await send(process, createRtcSignalingMessage('refused'));
        isFull = false;
        const next = createRtcSignalingMessage('taken');
        await send(process, next);

        expect(written).toEqual(textsOf([next]));
        expect(process.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            accepted: 2,
            written: 1,
            dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'not-written': 1 }
        });
    });

    it('is not written to a recipient that authenticated in another scope', async () => {
        const process = await addApiProcess(createCluster(), A, deliverToOpenSocket, {
            readAuthenticatedConnectionScope: (connection) => ({
                scope: { applicationId: connection.id === 'receiver' ? 'other' : 'app', workspaceId: 'workspace' },
                expiresAtEpochMs: Date.now() + 60_000
            })
        });
        const receiver = await connectReceiver(process);

        await send(process, createRtcSignalingMessage('offer-1'));

        expect(receiver.sent).toEqual([]);
        expect(process.delivery.getCounts().dropped['not-written']).toBe(1);
    });
});

describe('an RTC signal whose recipient is connected to another process', () => {
    it('reaches it once and in order in bursts of 400, the most a connection may have in flight, from three processes, and is kept in no store', async () => {
        const cluster = createCluster();
        const a = await addApiProcess(cluster, A);
        const b = await addApiProcess(cluster, B);
        const c = await addApiProcess(cluster, C);
        const receiver = await connectReceiver(b);
        await startAll(cluster);
        const messages = Array.from({ length: 1_200 }, (_, index) => createRtcSignalingMessage(`offer-${index}`));

        for (const burst of [messages.slice(0, 400), messages.slice(400, 800), messages.slice(800)]) {
            await Promise.all(burst.map((message) => send(a, message)));
            await cluster.sockets.settle();
        }
        await expect.poll(() => receiver.sent.length).toBe(1_200);

        expect(receiver.sent).toEqual(textsOf(messages));
        expect(a.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 1_200, forwarded: 2_400 });
        expect(b.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, received: 1_200, written: 1_200 });
        expect(c.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, received: 1_200, notHere: 1_200 });
        expect([a, b, c].map(({ fixture }) => fixture.admission.data.size)).toEqual([0, 0, 0]);
        expect([a, b, c].map(({ timing }) => toSafeApiTimingRecord(JSON.stringify(timing[0])))).toMatchObject([
            { component: 'rtc-signaling-relay', operation: 'link-send' },
            { component: 'rtc-signaling-receiver', operation: 'local-send', details: { publisherId: A, receiverId: B } },
            { component: 'rtc-signaling-receiver', operation: 'no-local-socket', details: { publisherId: A, receiverId: C } }
        ]);
    });

    it('crosses however large its sender may send it', async () => {
        const cluster = createCluster();
        const a = await addApiProcess(cluster, A);
        const receiver = await connectReceiver(await addApiProcess(cluster, B));
        await startAll(cluster);
        const message = createRtcSignalingMessage('large', { sdp: 'x'.repeat(60_000) });

        await send(a, message);
        await cluster.sockets.settle();
        await expect.poll(() => receiver.sent).toEqual(textsOf([message]));

        expect(a.fixture.admission.data.size).toBe(0);
    });

    it('is dropped and counted while the other process does not answer, and is not kept for its return', async () => {
        const cluster = createCluster();
        const a = await addApiProcess(cluster, A);
        const receiver = await connectReceiver(await addApiProcess(cluster, B));
        await startAll(cluster);
        freeze(cluster, cluster.processes[1]!);
        await advance(cluster, 1_000);

        await send(a, createRtcSignalingMessage('to-the-dead'));

        expect(a.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 1, dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'link-down': 1 } });
        expect(receiver.sent).toEqual([]);
    });

    it('is dropped on a process with no other', async () => {
        const process = await addApiProcess(createCluster(), A);

        await send(process, createRtcSignalingMessage('nobody'));

        expect(process.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            accepted: 1,
            dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'recipient-not-here': 1 }
        });
    });

    it('is dropped on arrival when the recipient\'s process does not hold a valid lease', async () => {
        const cluster = createCluster();
        const a = await addApiProcess(cluster, A);
        const b = await addApiProcess(cluster, B, () => 'refuse');
        const receiver = await connectReceiver(b);
        await startAll(cluster);

        await send(a, createRtcSignalingMessage('offer-1'));
        await cluster.sockets.settle();

        await expect.poll(() => b.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            received: 1,
            dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'lease-not-valid': 1 }
        });
        expect(receiver.sent).toEqual([]);
    });

    it('is dropped alone when this process\'s build does not take it, and the link stays up', async () => {
        const cluster = createCluster();
        const process = await addApiProcess(cluster, A);
        const receiver = await connectReceiver(process);
        const message = createRtcSignalingMessage('offer-1');
        const { targets: _targets, ...unaddressed } = JSON.parse(JSON.stringify(message));

        await process.delivery.receive({ peerStreamId: B, scope: SCOPE, recipientSessionIds: ['receiver'], message: { kind: 'from a later build' } });
        await process.delivery.receive({ peerStreamId: B, scope: SCOPE, recipientSessionIds: ['receiver'], message: unaddressed });
        await process.delivery.receive(fromLink({ ...message, route: { ...message.route, topicId: 'app.notes' } }));
        await process.delivery.receive(fromLink(message));

        expect(receiver.sent).toEqual(textsOf([message]));
        expect(process.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            received: 4,
            written: 1,
            dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, invalid: 3 }
        });
    });

    it('is dropped and counted once its sender holds its share of what the other process has not answered', async () => {
        const cluster = createCluster();
        const a = await addApiProcess(cluster, A);
        await addApiProcess(cluster, B);
        await startAll(cluster);
        freeze(cluster, cluster.processes[1]!);

        const sdp = 'x'.repeat(60_000);
        const signalCount = Math.ceil(REPLICA_LINK_MAX_UNANSWERED_BYTES * REPLICA_LINK_SENDER_SHARE / sdp.length) + 1;
        for (let index = 0; index < signalCount; index += 1) {
            await send(a, createRtcSignalingMessage(`large-${index}`, { sdp }));
        }

        const { forwarded, dropped } = a.delivery.getCounts();
        expect(forwarded).toBeGreaterThan(0);
        expect(dropped).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'link-full': signalCount - forwarded });
        expect(dropped['link-full']).toBeGreaterThan(0);
    });

    it('is counted as expired when its deadline passed on the way', async () => {
        const process = await addApiProcess(createCluster(), A);
        const receiver = await connectReceiver(process);
        const message = createRtcSignalingMessage('late');

        await process.delivery.receive(fromLink({ ...message, constraints: { ...message.constraints, expiresAtMs: Date.now() - 1 } }));

        expect(receiver.sent).toEqual([]);
        expect(process.delivery.getCounts().dropped).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS.dropped, expired: 1 });
    });

    it('is not written to a recipient that authenticated in another scope than its sender', async () => {
        const process = await addApiProcess(createCluster(), A);
        const receiver = await connectReceiver(process);
        const other = { applicationId: 'other', workspaceId: 'workspace' };
        const message = createRtcSignalingMessage('offer-1');
        const groupRef = { ...SCOPE, groupId: 'group' };

        await process.delivery.receive(fromLink(message, other));
        // The scope its sender proved decides, also where the message names a group of the recipient's scope.
        await process.delivery.receive(fromLink({ ...message, targets: { mode: 'unicast', toPeerId: 'receiver', groupRef } }, other));

        expect(receiver.sent).toEqual([]);
        expect(process.delivery.getCounts().dropped).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'not-written': 2 });
    });
});

describe('an RTC signal whose delivery throws', () => {
    it('is counted, and the next one is written', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => error.mockRestore());
        let throws = true;
        const process = await addApiProcess(createCluster(), A, (connection) => {
            if (throws) {
                throws = false;
                throw new Error('broken');
            }
            return deliverToOpenSocket(connection);
        });
        const receiver = await connectReceiver(process);
        const next = createRtcSignalingMessage('next');

        await send(process, createRtcSignalingMessage('broken'));
        await send(process, next);

        expect(receiver.sent).toEqual(textsOf([next]));
        expect(process.delivery.getCounts().dropped).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS.dropped, failed: 1 });
    });
});

describe('an RTC signal for a session that reconnects to another process', () => {
    it('follows the session by each process\'s own view, and reads nothing', async () => {
        const links = createCluster();
        const sessions = new TestCluster();
        const processes: { readonly api: ApiProcess; readonly session: TestProcess; }[] = [];
        for (const [holderId, streamId] of [['a', A], ['b', B], ['c', C]] as const) {
            const decide: { delivery: DecideSessionRouteDelivery; } = { delivery: () => 'not-here' };
            const api = await addApiProcess(links, streamId, (connection) => decide.delivery(connection));
            const session = new TestProcess(sessions, holderId, api.fixture.server);
            decide.delivery = session.handover.decideDelivery;
            processes.push({ api, session });
        }
        const [a, b, c] = processes;
        await startAll(links);
        const sendFrom = async ({ api }: typeof processes[number], name: string): Promise<string> => {
            const message = createRtcSignalingMessage(name, { toId: SESSION });
            await send(api, message);
            await links.sockets.settle();
            return toALWireText(message);
        };
        const older = await a!.session.connect(1);
        const newer = await b!.session.connect(2);
        expect(b!.session.route(2)).toBe('awaiting-holders');

        const whileAwaiting = await sendFrom(b!, 'while-awaiting');
        // The stated limit (D1254): the process that has not heard of the reconnect still writes its old socket.
        const unheard = await sendFrom(a!, 'unheard');
        const toBoth = await sendFrom(c!, 'to-both');
        await expect.poll(() => [older!.sent, newer!.sent]).toEqual([[unheard, toBoth], [whileAwaiting, toBoth]]);

        await sessions.deliverAll();
        expect(older!.readyState).toBe(TestWebSocket.CLOSED);
        const heard = await sendFrom(a!, 'heard');
        c!.session.isOwnLeaseValid = false;
        const fromLapsed = await sendFrom(c!, 'from-lapsed');
        await expect.poll(() => newer!.sent).toEqual([whileAwaiting, toBoth, heard, fromLapsed]);
        expect(older!.sent).toEqual([unheard, toBoth]);

        b!.session.isOwnLeaseValid = false;
        await sendFrom(a!, 'refused');
        await expect.poll(() => b!.api.delivery.getCounts().dropped['lease-not-valid']).toBe(1);
        expect(newer!.sent).toHaveLength(4);
        expect(sessions.heldReads).toEqual([]);
    });
});

describe('the ingress limits of a connection that sends RTC signals', () => {
    it('refuses the frames past 200 a second and a burst of 400, of which delivery sees nothing', async () => {
        const process = await addApiProcess(createCluster(), A);
        const receiver = await connectReceiver(process);
        const startedAtMs = performance.now();

        for (let index = 0; index < 600; index += 1) {
            await process.fixture.socket.receive(JSON.stringify(createRtcSignalingMessage(`offer-${index}`)));
        }

        const { accepted, written } = process.delivery.getCounts();
        const refilled = Math.ceil((performance.now() - startedAtMs) * 0.2) + 1;
        expect(accepted).toBeGreaterThanOrEqual(400);
        expect(accepted).toBeLessThanOrEqual(400 + refilled);
        expect([written, receiver.sent.length]).toEqual([accepted, accepted]);
    });

    it('counts a signal that waits for its turn as a frame in flight', async () => {
        const limits = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
        const process = await addApiProcess(createCluster(), A, deliverToOpenSocket, {
            // The rate gate has one frame of its burst back every 100 ms.
            capacityLimits: {
                ...limits,
                connection: { ...limits.connection, framesInFlight: 10, frameRate: { perSecond: 10, burst: 10 } }
            }
        });
        const receiver = await connectReceiver(process);
        const step = Promise.withResolvers<void>();
        void process.turns.run(toRtcSignalPairKey(createRtcSignalingMessage('any')), () => step.promise);

        const receive = (length: number) =>
            Array.from(
                { length },
                () => process.fixture.socket.receive(JSON.stringify(createRtcSignalingMessage(crypto.randomUUID())))
            );
        const inFlight = receive(10);
        await expect.poll(() => process.delivery.getCounts().accepted).toBe(10);
        // The rate has a frame for each of these again, so only the frames in flight can refuse them.
        await sleep(250);
        await Promise.all(receive(2));
        expect(process.delivery.getCounts()).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS,
            accepted: 10,
            waiting: { messages: 10, bytes: expect.any(Number) }
        });
        step.resolve();
        await Promise.all(inFlight);

        expect(process.delivery.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 10, written: 10 });
        expect(receiver.sent).toHaveLength(10);
    });
});

describe('the turns of the signals of one sender to one recipient', () => {
    it('keep their order behind a step that waits, while another recipient is served', async () => {
        const process = await addApiProcess(createCluster(), A);
        const receiver = await connectReceiver(process);
        const other = new SimulatedWebSocket('ws://other');
        await other.open();
        attachTestWebSocket(process.fixture.server, new ConnectionContext({ id: 'other', socket: other }));
        const step = Promise.withResolvers<void>();
        void process.turns.run(toRtcSignalPairKey(createRtcSignalingMessage('any')), () => step.promise);
        const messages = Array.from({ length: 20 }, (_, index) => createRtcSignalingMessage(`offer-${index}`));
        const sent = messages.map((message) => send(process, message));

        await send(process, createRtcSignalingMessage('to-other', { toId: 'other' }));
        expect([other.sent.length, receiver.sent.length]).toEqual([1, 0]);
        step.resolve();
        await Promise.all(sent);

        expect(receiver.sent).toEqual(textsOf(messages));
    });

    it('are bounded: a signal past the bound is dropped, and one whose deadline passed while it waited is not written', async () => {
        const process = await addApiProcess(createCluster(), A);
        const receiver = await connectReceiver(process);
        const step = Promise.withResolvers<void>();
        void process.turns.run(toRtcSignalPairKey(createRtcSignalingMessage('any')), () => step.promise);
        const waiting = Array.from(
            { length: DIRECT_MESSAGE_MAX_PENDING_PER_TURN_KEY },
            (_, index) => send(process, createRtcSignalingMessage(`offer-${index}`))
        );
        await expect.poll(() => process.delivery.getCounts().dropped['pair-full']).toBe(1);

        const nowMs = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(nowMs + 31_000);
        step.resolve();
        await Promise.all(waiting);

        expect(receiver.sent).toEqual([]);
        expect(process.delivery.getCounts().dropped).toEqual({
            ...NO_DIRECT_MESSAGE_COUNTS.dropped,
            'pair-full': 1,
            expired: DIRECT_MESSAGE_MAX_PENDING_PER_TURN_KEY - 1
        });
    });

    it('are bounded over all pairs by the memory they take: past it a signal is dropped, and once they are gone none is', async () => {
        const process = await addApiProcess(createCluster(), A);
        await connectReceiver(process);
        const step = Promise.withResolvers<void>();
        const sdp = 'x'.repeat(60_000);
        const signals = Array.from({ length: 1_100 }, (_, index) => createRtcSignalingMessage('offer', { sdp, toId: `other-${1_000 + index}` }));
        const pendingBytes = JSON.stringify(signals[0]).length + DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES;
        const roomFor = Math.floor(DIRECT_MESSAGE_MAX_PENDING_BYTES / pendingBytes);
        const scope = { applicationId: 'app', workspaceId: 'workspace' };
        const waiting = signals.map((signal) => {
            void process.turns.run(toRtcSignalPairKey(signal), () => step.promise);
            return process.delivery.accept(signal, scope);
        });

        expect(process.delivery.getCounts().dropped['process-full']).toBe(signals.length - roomFor);
        expect(process.delivery.getCounts().waiting).toEqual({ messages: roomFor, bytes: roomFor * pendingBytes });
        step.resolve();
        await Promise.all(waiting);
        await process.delivery.accept(createRtcSignalingMessage('after', { sdp }), scope);

        expect(process.delivery.getCounts().dropped['process-full']).toBe(signals.length - roomFor);
        expect(process.delivery.getCounts().written).toBe(1);
    });
});

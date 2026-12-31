import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { GroupPublicationAuthority } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle, RallarTypedMessageSendStrategy } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    type ALAckMode,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { AL_ORDERING_REPORT_WAIT_MS } from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupPublicationGrant } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { createSharedHeadCarrierStores } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { createRtcRelayOverlayFixture } from '../../shared/multicast/rtc-relay-overlay-fixture.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { signTestALReceiptControl, toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { createRtcGrantedTopicsFixture } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectingWebSocket, SimulatedWebSocket } from '../../shared/native-websocket-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { attachTestWebSocket } from '../../shared/websocket/attach-test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createAuditStampFixture } from '../authoritative-group-fixtures.ts';

type Access = 'members' | 'granted';
type Strategy = Extract<RallarTypedMessageSendStrategy, 'ws' | 'rtc' | 'rtc-with-ws-fallback'>;
type ReceiptName = Extract<ALAckMode, 'receiver' | 'all-logical-recipients'>;

/** Whom a send is addressed to, as its sender stated it; a `list` alone states chosen sessions. */
type Audience =
    | { readonly kind: 'list'; readonly recipientPeerIds: readonly string[]; readonly exceptPeerIds?: readonly string[]; }
    | { readonly kind: 'room'; readonly exceptPeerIds?: readonly string[]; }
    | { readonly kind: 'rtc-room'; }
    | { readonly kind: 'principal'; readonly principalId: string; };

interface RoomViews {
    /** The sessions the sending page's cached room holds. */
    readonly page: readonly string[];
    /** The sessions the server's room holds, each of them connected. */
    readonly server: readonly string[];
}

interface RoomFixture {
    readonly origin: RtcOriginOverlayFixture;
    /** The messages the server's own handler of the topic took. */
    readonly serverTook: readonly string[];
    /** The messages the application of each session took over WS. */
    readonly deliveredTo: Readonly<Record<'b' | 'c', readonly string[]>>;
    /** The application frames the sending page put on its WebSocket. */
    readonly readWsFrames: () => readonly ALMessage[];
    readonly send: (strategy: Strategy, message: ALMessage) => RallarMessageHandle;
}

const SENDER = 'a';
const TOPIC_ID = 'room.unreachable-list';
const EVERYONE: RoomViews = { page: ['a', 'b', 'c'], server: ['a', 'b', 'c'] };
const ALONE: RoomViews = { page: ['a'], server: ['a'] };

const ACCESSES: readonly Access[] = ['members', 'granted'];
const RECEIPTS: readonly ReceiptName[] = ['receiver', 'all-logical-recipients'];
const STRATEGIES: readonly Strategy[] = ['ws', 'rtc', 'rtc-with-ws-fallback'];

/** Lists that leave nobody who is in the room, though no list and exclusion alone says so at the call. */
const UNREACHABLE_LISTS: readonly { readonly name: string; readonly audience: Audience; }[] = [
    { name: 'the sender alone', audience: { kind: 'list', recipientPeerIds: ['a'] } },
    { name: 'absent sessions alone', audience: { kind: 'list', recipientPeerIds: ['x', 'y'] } },
    { name: 'the sender, an absent and a skipped session', audience: { kind: 'list', recipientPeerIds: ['a', 'x', 'b'], exceptPeerIds: ['b'] } }
];

const UNREACHABLE_SENDS = ACCESSES.flatMap((access) =>
    RECEIPTS.flatMap((ack) => UNREACHABLE_LISTS.map(({ name, audience }) => ({ access, ack, name, audience })))
);

/** Receipted sends that reach nobody and state no chosen sessions, or state one that is there. */
const WHOLE_AUDIENCES: readonly { readonly name: string; readonly audience: Audience; readonly views: RoomViews; }[] = [
    { name: 'a whole room the sender is alone in', audience: { kind: 'room' }, views: ALONE },
    { name: 'a whole room with everyone else skipped', audience: { kind: 'room', exceptPeerIds: ['b', 'c'] }, views: EVERYONE },
    { name: 'a principal with no other session', audience: { kind: 'principal', principalId: SENDER }, views: EVERYONE },
    { name: 'a principal who is not there', audience: { kind: 'principal', principalId: 'x' }, views: EVERYONE }
];

describe('a receipted send whose stated list leaves nobody who is in the room (D1433)', () => {
    beforeEach(() => {
        vi.stubGlobal('WebSocket', SimulatedWebSocket);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        SimulatedWebSocket.instances.length = 0;
    });

    it.each(UNREACHABLE_SENDS)(
        'on ws ends rejected on the server\'s unauthorized after one attempt: $access topic, $ack, $name',
        async ({ access, ack, audience }) => {
            const room = await createRoomFixture(access, EVERYONE);

            const handle = room.send('ws', createSend(audience, ack));

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: {
                    failure: { kind: 'relay-rejected' },
                    relayRejection: { relay: 'trusted-server', reason: 'unauthorized' },
                    attempts: [{ carrier: 'ws', outcome: 'sent' }],
                    expectedRecipientPeerIds: []
                }
            });
            expect(room.deliveredTo).toEqual({ b: [], c: [] });
            expect(room.serverTook).toEqual([]);
        }
    );

    it.each(UNREACHABLE_SENDS)(
        'on rtc ends rejected refused/unauthorized with no attempt, and nothing stored or sent: $access topic, $ack, $name',
        async ({ access, ack, audience }) => {
            const room = await createRoomFixture(access, EVERYONE);

            const handle = room.send('rtc', createSend(audience, ack));

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: {
                    failure: { kind: 'refused', reason: 'unauthorized' },
                    relayRejection: undefined,
                    carrierFallback: undefined,
                    attempts: []
                }
            });
            expect(await room.origin.resources.workQueue.getAllKeys()).toEqual([]);
            expect(await room.origin.resources.admissionStore.readStoredMessage(handle.msgId)).toBeUndefined();
            expect(Object.values(room.origin.channels).flatMap(({ sent }) => sent)).toEqual([]);
            expect(room.readWsFrames()).toEqual([]);
        }
    );

    it.each(UNREACHABLE_SENDS)(
        'on rtc-with-ws-fallback hands the list it stated to WS and ends on the server\'s unauthorized: $access topic, $ack, $name',
        async ({ access, ack, audience }) => {
            const room = await createRoomFixture(access, EVERYONE);
            const message = createSend(audience, ack);

            const handle = room.send('rtc-with-ws-fallback', message);

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: {
                    failure: { kind: 'relay-rejected' },
                    relayRejection: { relay: 'trusted-server', reason: 'unauthorized' },
                    attempts: [
                        { carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' },
                        { carrier: 'ws', outcome: 'sent' }
                    ]
                }
            });
            expect(room.readWsFrames().map(({ targets, proof }) => ({ targets, proof }))).toEqual([{ targets: message.targets, proof: undefined }]);
            expect(Object.values(room.origin.channels).flatMap(({ sent }) => sent)).toEqual([]);
        }
    );

    it.each(ACCESSES)(
        'on rtc-with-ws-fallback still reaches a listed session the page does not know yet, and ends acknowledged over WS (%s topic)',
        async (access) => {
            const room = await createRoomFixture(access, { page: ['a', 'c'], server: ['a', 'b', 'c'] });

            const handle = room.send('rtc-with-ws-fallback', createSend({ kind: 'list', recipientPeerIds: ['b'] }, 'receiver'));

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'acknowledged',
                evidence: {
                    failure: undefined,
                    attempts: [
                        { carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' },
                        { carrier: 'ws', outcome: 'sent' }
                    ],
                    expectedRecipientPeerIds: ['b'],
                    confirmedRecipientPeerIds: ['b']
                }
            });
            expect(room.deliveredTo).toEqual({ b: [handle.msgId], c: [] });
        }
    );
});

describe('an ordered conversation that holds a list nobody of is there (D1433)', () => {
    beforeEach(() => {
        vi.stubGlobal('WebSocket', SimulatedWebSocket);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        SimulatedWebSocket.instances.length = 0;
    });

    // The next send waits out the recipients' gap renewals, as after any list that skips them, so the four run at once.
    it('on ws and on the fallback the list ends rejected and the next send still arrives, whoever numbers the sends', async () => {
        const conversations: Promise<ConversationEnd>[] = [];
        for (const strategy of ['ws', 'rtc-with-ws-fallback'] as const) {
            for (const statesNumbers of [false, true]) {
                // The page holds no layout, so every leg of the fallback takes WS, the one path a real recipient reads here.
                const room = await createRoomFixture('members', EVERYONE, 'no layout');
                conversations.push(readConversationEnd(room, strategy, statesNumbers));
            }
        }

        const ended: ConversationEnd = {
            states: ['acknowledged', 'rejected', 'acknowledged'],
            listRejection: 'unauthorized',
            deliveredTo: { b: ['first', 'next'], c: ['first', 'next'] },
            serverTook: ['first', 'next']
        };
        expect(await Promise.all(conversations)).toEqual([ended, ended, ended, ended]);
    }, 30_000);

    // Pins two numberings of one conversation: RTC answers, hands the list over, and falls silent two sends later.
    it('on rtc-with-ws-fallback the sends after the list still arrive over WS once RTC stops answering', async () => {
        const room = await createRoomFixture('members', EVERYONE);
        const sendWhole = async (): Promise<RallarMessageHandle> =>
            await sendPastTrackRate(() => room.send('rtc-with-ws-fallback', createOrderedSend({ kind: 'rtc-room' }, undefined)));
        const answered = [await sendWhole()];
        await acknowledgeOnRtc(room, answered[0]!);
        await sendPastTrackRate(() => room.send('rtc-with-ws-fallback', createOrderedSend({ kind: 'list', recipientPeerIds: ['x'] }, undefined)));
        answered.push(await sendWhole());
        await acknowledgeOnRtc(room, answered[1]!);

        const silent = [await sendWhole(), await sendWhole()];
        const ends = await Promise.all(silent.map(async (handle) => await handle.wait({ timeoutMs: 25_000 })));

        expect(answered.map((handle) => handle.lifecycle().state)).toEqual(['acknowledged', 'acknowledged']);
        expect(ends.map(({ lifecycle }) => lifecycle.state)).toEqual(['acknowledged', 'acknowledged']);
        expect(room.deliveredTo.b).toEqual(silent.map(({ msgId }) => msgId));
        const numbers = new Map([...room.origin.channels.b!.sent, ...room.readWsFrames()].map(({ id, ordering }) => [id.msgId, ordering?.seq]));
        expect([...numbers.values()].toSorted()).toEqual([1, 2, 3, 4, 5]);
    }, 40_000);

    // Pins both waits a list refused without a word on its number costs: its origin's, and then its recipients' (D1433).
    it('on rtc-with-ws-fallback neither the next RTC send nor its recipient waits for the number of the refused list', async () => {
        const room = await createRoomFixture('members', EVERYONE);
        const recipient = createRtcRelayOverlayFixture({ selfPeerId: 'b', snapshot: createRoomSnapshot(EVERYONE.page, 4), neighbourPeerIds: [SENDER] });
        const readCopy = (msgId: string): ALMessage | undefined => room.origin.channels.b!.sent.find(({ id }) => id.msgId === msgId);
        const passToRecipient = async (handle: RallarMessageHandle): Promise<number> => {
            const askedAtMs = Date.now();
            await expect.poll(() => readCopy(handle.msgId), { timeout: 5_000 }).toBeDefined();
            const leftAfterMs = Date.now() - askedAtMs;
            await recipient.receive(readCopy(handle.msgId)!, SENDER);
            return leftAfterMs;
        };
        await passToRecipient(room.send('rtc-with-ws-fallback', createOrderedSend({ kind: 'rtc-room' }, undefined)));
        const list = room.send('rtc-with-ws-fallback', createOrderedSend({ kind: 'list', recipientPeerIds: ['x'] }, undefined));
        await list.wait({ timeoutMs: 5_000 });

        const leftAfterMs = await sendPastTrackRate(() =>
            passToRecipient(room.send('rtc-with-ws-fallback', createOrderedSend({ kind: 'rtc-room' }, undefined)))
        );

        expect(list.lifecycle().state).toBe('rejected');
        expect({ originWaited: leftAfterMs >= AL_ORDERING_REPORT_WAIT_MS, heard: recipient.heard }).toEqual({ originWaited: false, heard: ['1', '3'] });
    }, 15_000);

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'on %s the next send follows the last one its recipients were sent, with no number missing between',
        async (strategy) => {
            const room = await createRoomFixture('members', EVERYONE);
            const orders = room.origin.channels.b!.sent;

            const first = room.send(strategy, createOrderedSend({ kind: 'rtc-room' }, undefined));
            await expect.poll(() => orders.length).toBe(1);
            const list = room.send(strategy, createOrderedSend({ kind: 'list', recipientPeerIds: ['x'] }, undefined));
            await list.wait({ timeoutMs: 5_000 });
            const next = await sendPastTrackRate(() => room.send(strategy, createOrderedSend({ kind: 'rtc-room' }, undefined)));
            await expect.poll(() => orders.filter(({ id }) => id.msgId === next.msgId).length).toBeGreaterThan(0);

            const [firstCopy, nextCopy] = [first, next].map(({ msgId }) => orders.find(({ id }) => id.msgId === msgId)!);
            expect(list.lifecycle().state).toBe('rejected');
            // Under `rtc` the refused list takes no number; handed to WS it takes the next, which no recipient waits for.
            expect(room.readWsFrames().filter(({ id }) => id.msgId === list.msgId).map(({ ordering }) => ordering?.seq))
                .toEqual(strategy === 'rtc' ? [] : [2]);
            expect(firstCopy?.ordering).toMatchObject({ seq: 1, priorSeqByRecipient: {} });
            expect(nextCopy?.ordering).toMatchObject(
                strategy === 'rtc' ? { seq: 2, priorSeqByRecipient: {} } : { seq: 3, priorSeqByRecipient: { b: 1, c: 1 } }
            );
        }
    );
});

describe('the sends beside it, which keep their ends (D1433)', () => {
    beforeEach(() => {
        vi.stubGlobal('WebSocket', SimulatedWebSocket);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        SimulatedWebSocket.instances.length = 0;
    });

    it.each(STRATEGIES.flatMap((strategy) => RECEIPTS.flatMap((ack) => WHOLE_AUDIENCES.map((whole) => ({ strategy, ack, ...whole })))))(
        'on $strategy a $ack send to $name ends acknowledged with nobody expected',
        async ({ strategy, ack, audience, views }) => {
            const room = await createRoomFixture('members', views);

            const handle = room.send(strategy, createSend(audience, ack));

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'acknowledged',
                evidence: { failure: undefined, expectedRecipientPeerIds: [] }
            });
        }
    );

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'on %s the room send without a list a sender alone in its room makes ends acknowledged on RTC',
        async (strategy) => {
            const room = await createRoomFixture('members', ALONE);

            const handle = room.send(strategy, createSend({ kind: 'rtc-room' }, 'receiver'));

            expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'acknowledged',
                evidence: { attempts: [], expectedRecipientPeerIds: [] }
            });
            expect(room.readWsFrames()).toEqual([]);
        }
    );

    it.each(ACCESSES)('on ws a list with one session there ends acknowledged by that one (%s topic)', async (access) => {
        const room = await createRoomFixture(access, EVERYONE);

        const handle = room.send('ws', createSend({ kind: 'list', recipientPeerIds: ['a', 'b', 'x'] }, 'receiver'));

        expect((await handle.wait({ timeoutMs: 5_000 })).lifecycle).toMatchObject({
            state: 'acknowledged',
            evidence: { expectedRecipientPeerIds: ['b'], confirmedRecipientPeerIds: ['b'] }
        });
        expect(room.deliveredTo).toEqual({ b: [handle.msgId], c: [] });
    });

    it.each(ACCESSES.flatMap((access) => (['rtc', 'rtc-with-ws-fallback'] as const).map((strategy) => ({ access, strategy }))))(
        'on $strategy a list with one session there goes out on RTC and expects that one ($access topic)',
        async ({ access, strategy }) => {
            const room = await createRoomFixture(access, EVERYONE);

            const handle = room.send(strategy, createSend({ kind: 'list', recipientPeerIds: ['a', 'b', 'x'] }, 'receiver'));

            expect((await handle.wait({ until: ['transport-accepted'], timeoutMs: 5_000 })).lifecycle).toMatchObject({
                state: 'transport-accepted',
                evidence: { failure: undefined }
            });
            expect(room.origin.channels.b!.sent.map(({ id, targets }) => [id.msgId, targets])).toEqual([
                [handle.msgId, expect.objectContaining({ mode: 'multicast', recipientPeerIds: ['b'] })]
            ]);
            expect(room.readWsFrames()).toEqual([]);
        }
    );
});

/** The page `a` of one room: its real browser dispatch and RTC and WS carriers, and the real WS server and its router. */
async function createRoomFixture(access: Access, views: RoomViews, layout: 'accepted' | 'no layout' = 'accepted'): Promise<RoomFixture> {
    const snapshots = { page: createRoomSnapshot(views.page, 4), server: createRoomSnapshot(views.server, 5) };
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    onTestFinished(() => registry.releaseAll());
    const settle = (settlement: ALDeliverySettlement): void => registry.record(settlement);
    const { sockets: serverSockets, serverTook } = await createRoomServer(access, snapshots.server);
    // As the browser composition builds them: one memory backend, and one ordering head that numbers both carriers' sends.
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox()), Date.now);
    const stores = createSharedHeadCarrierStores(SENDER, backend);
    const page = await connectPage({ sessionId: SENDER, serverSocket: serverSockets[SENDER], settle, outboundStores: stores.ws });
    const deliveredTo = { b: await connectRecipient('b', serverSockets.b), c: await connectRecipient('c', serverSockets.c) };
    const origin = createRtcOriginOverlayFixture({
        snapshot: snapshots.page,
        nextHopPeerIds: views.page.filter((peerId) => peerId !== SENDER),
        stores: stores.rtc,
        grantedTopics: createRtcGrantedTopicsFixture(access === 'granted' ? [TOPIC_ID] : []),
        onSettlement: settle
    });
    if (layout === 'no layout') {
        origin.groups.accept('room', { ...snapshots.page, group: { ...snapshots.page.group, acceptedLayoutIdentity: null } });
    }
    return {
        origin,
        serverTook,
        deliveredTo,
        readWsFrames: () => page.socket.sent.map(decodePersistedALMessage).filter(({ payload }) => !payload.typeId.startsWith('al.control.')),
        send: createStrategySend(access, { registry, origin, ws: page.ws })
    };
}

interface StrategySendOwners {
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly origin: RtcOriginOverlayFixture;
    readonly ws: WsQueueBoxClientService;
}

function createStrategySend(access: Access, { registry, origin, ws }: StrategySendOwners): RoomFixture['send'] {
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SENDER, clientId: SENDER },
        middleware: {
            wsTopicPolicy: { topics: access === 'granted' ? [{ topicId: TOPIC_ID, participation: 'granted', fanout: 'live-only' }] : [] },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => ws.enqueueOutboxIfAbsent(message),
                enqueueHandedOverIfAbsent: (message) => ws.enqueueHandedOverIfAbsent(message)
            },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message, carrierGap) => origin.manager.enqueueLegIfAbsent(message, carrierGap),
                handOverOutbox: (msgId) => origin.manager.handOver(msgId)
            }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries: registry,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readPublicationPermissions: () => ({ publish: true, subscribe: true }),
        readRoomSessions: (roomRef) => origin.groups.read(roomRef.groupId)?.activeSessions
    });
    return (strategy, message) => {
        const carrier = strategy === 'ws' ? 'ws' : 'rtc';
        const handle = registry.open({ message, carrier, readDeadlineEpochMs: Date.now });
        dispatch.send({
            requestedConfiguration: undefined,
            rtcCapture: { status: 'unavailable', reason: 'absent' },
            context,
            carrier,
            message,
            canFallback: strategy === 'rtc-with-ws-fallback',
            admittedCopy: false,
            payloadIssues: [],
            access,
            onStorageUnavailable: 'refuse',
            publication: undefined
        });
        return handle;
    };
}

interface RoomServer {
    readonly sockets: Readonly<Record<'a' | 'b' | 'c', SimulatedWebSocket>>;
    readonly serverTook: readonly string[];
}

/** The WS server of the room, its router deciding from `snapshot`; answers the server's end of each session's socket. */
async function createRoomServer(access: Access, snapshot: GroupSnapshot): Promise<RoomServer> {
    const socketServer = new JsonWebSocketServer();
    const sockets = { a: new SimulatedWebSocket('ws://server/a'), b: new SimulatedWebSocket('ws://server/b'), c: new SimulatedWebSocket('ws://server/c') };
    for (const [peerId, socket] of Object.entries(sockets)) {
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
    }
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const grantedTopics = new WsGrantedTopicSet();
    const toRecipients = (peerIds: readonly string[]) => peerIds.map((peerId) => ({ peerId, connectionId: peerId }));
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(),
        socket: socketServer,
        name: 'server',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        targetResolver: {
            requiresFrozenAudience: (message) => grantedTopics.has(message.route.topicId),
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => toRecipients([peerId]),
            resolveGroupRecipients: () => toRecipients(Object.keys(sockets)),
            resolveBroadcastRecipients: () => toRecipients(Object.keys(sockets))
        },
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? {
                    scope: { applicationId: ORIGIN_ROOM.applicationId, workspaceId: ORIGIN_ROOM.workspaceId },
                    expiresAtEpochMs: Number.MAX_SAFE_INTEGER
                }
                : undefined
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, {
        grantedTopics,
        authorizeRoomMessage: createGroupRoomWsAuthorizer({
            readPublicationAuthority: () => toSubscribedAuthority(snapshot),
            readGroupSnapshot: () => snapshot,
            readPreActivationAppData: () => 'allowed',
            nowEpochMs: Date.now
        }),
        fastMessages: NO_FAST_MESSAGES,
        nowEpochMs: Date.now
    }).install();
    if (access === 'granted') {
        router.defineTopic({ topicId: TOPIC_ID, scope: 'room', participation: 'granted', serverProducerIds: [], fanout: 'live-only' });
    }
    const serverTook: string[] = [];
    router.on({ topicId: TOPIC_ID }, async (message) => {
        serverTook.push(message.raw.id.msgId);
    });
    engine.start();
    return { sockets, serverTook };
}

/** Every session of the room holds a live subscription to the topic. */
function toSubscribedAuthority(snapshot: GroupSnapshot): GroupPublicationAuthority {
    return {
        snapshot,
        subscriptions: snapshot.activeSessions.map(({ sessionId, principalId }) => ({
            sessionId,
            principalId,
            topicId: TOPIC_ID,
            connectionGenerationId: `client-${sessionId}`,
            leaseExpiresAtEpochMs: Number.MAX_SAFE_INTEGER
        })),
        liveSessionGenerations: Object.fromEntries(snapshot.activeSessions.map(({ sessionId }) => [sessionId, [`client-${sessionId}`]]))
    };
}

interface ConnectedPage {
    readonly ws: WsQueueBoxClientService;
    readonly socket: SimulatedWebSocket;
}

interface ConnectedPageInput {
    readonly sessionId: string;
    readonly serverSocket: SimulatedWebSocket;
    readonly settle: (settlement: ALDeliverySettlement) => void;
    /** The WS pair of the page's session; absent for a page that only receives. */
    readonly outboundStores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
}

/** A page's WS client whose frames and its server socket's frames each reach the other end. */
async function connectPage({ sessionId, serverSocket, settle, outboundStores }: ConnectedPageInput): Promise<ConnectedPage> {
    const client = new JsonWebSocketClient(`ws://client/${sessionId}`, createPassThroughTransportFaultPort());
    onTestFinished(() => client.close());
    const socket = await openConnectingWebSocket(client, client.connect());
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const ws = createDefaultWsQueueBoxClientService({
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket: client,
        sessionId,
        serverPeerId: 'server',
        queueEngine: engine,
        onOrderingSkip: () => {},
        outboundSettlements: settle,
        outboundStores
    });
    onTestFinished(() => ws.close());
    ws.enableDefaultCallbacks();
    engine.start();
    relayFrames(socket, serverSocket);
    relayFrames(serverSocket, socket);
    return { ws, socket };
}

/** The ids the session's application takes, as they arrive. */
async function connectRecipient(sessionId: 'b' | 'c', serverSocket: SimulatedWebSocket): Promise<readonly string[]> {
    const delivered: string[] = [];
    const { ws } = await connectPage({ sessionId, serverSocket, settle: () => {} });
    ws.onAnyInboxMessageDo('application', {
        onMessage: async (message) => {
            delivered.push(message.id.msgId);
        }
    });
    return delivered;
}

/** Each frame `from` sends reaches `to` on a later task, as a network delivers it. */
function relayFrames(from: SimulatedWebSocket, to: SimulatedWebSocket): void {
    const send = from.send.bind(from);
    from.send = (data) => {
        const length = send(data);
        setTimeout(() => void to.receive(String(data)), 0);
        return length;
    };
}

function createRoomSnapshot(sessionIds: readonly string[], snapshotVersion: number): GroupSnapshot {
    const snapshot = createOriginSnapshot(sessionIds, snapshotVersion);
    return {
        ...snapshot,
        publicationGrants: sessionIds.map((principalId): GroupPublicationGrant => ({
            ...ORIGIN_ROOM,
            principalId,
            topics: { [TOPIC_ID]: { publish: true, subscribe: true } },
            updated: createAuditStampFixture(2, 'creator')
        }))
    };
}

/** Both recipients answer the send's RTC copy, as pages that took it do. */
async function acknowledgeOnRtc({ origin }: RoomFixture, { msgId }: RallarMessageHandle): Promise<void> {
    for (const peerId of ['b', 'c']) {
        await expect.poll(() => origin.channels[peerId]!.sent.some(({ id }) => id.msgId === msgId)).toBe(true);
        const signed = await signTestALReceiptControl(ROOM_PUBLICATION_CRYPTO, {
            type: 'ack',
            payload: toTestALAckPayload({
                ackedMsgId: msgId,
                fromPeerId: peerId,
                toPeerId: SENDER,
                originPeerId: SENDER,
                logicalRecipientPeerId: peerId,
                carrier: 'rtc',
                status: 'delivered',
                observedAtEpochMs: Date.now()
            })
        });
        const envelope = { v: 4, msgId: `ack-${msgId}-${peerId}`, senderId: peerId, ts: Date.now(), traceId: 'trace-unreachable-list' } as const;
        await origin.manager.acceptControlMessage(newALAckControlMessage(envelope, signed.payload));
    }
}

interface ConversationEnd {
    readonly states: readonly string[];
    readonly listRejection: string | undefined;
    readonly deliveredTo: Readonly<Record<'b' | 'c', readonly string[]>>;
    readonly serverTook: readonly string[];
}

/** A whole room send, a list of an absent session, a whole room send, each sent once the one before it ended. */
async function readConversationEnd(room: RoomFixture, strategy: Strategy, statesNumbers: boolean): Promise<ConversationEnd> {
    const sendAt = async (audience: Audience, seq: number): Promise<RallarMessageHandle> => {
        const handle = room.send(strategy, createOrderedSend(audience, statesNumbers ? seq : undefined));
        await handle.wait({ timeoutMs: 20_000 });
        return handle;
    };
    const first = await sendAt({ kind: 'room' }, 1);
    const list = await sendAt({ kind: 'list', recipientPeerIds: ['x'] }, 2);
    const next = await sendPastTrackRate(() => sendAt({ kind: 'room' }, 3));
    const names = new Map([[first.msgId, 'first'], [list.msgId, 'list'], [next.msgId, 'next']]);
    const toNames = (msgIds: readonly string[]) => msgIds.map((msgId) => names.get(msgId) ?? msgId);
    return {
        states: [first, list, next].map((handle) => handle.lifecycle().state),
        listRejection: list.lifecycle().evidence.relayRejection?.reason,
        deliveredTo: { b: toNames(room.deliveredTo.b), c: toNames(room.deliveredTo.c) },
        serverTook: toNames(room.serverTook)
    };
}

/** A track takes two sends a second, so a third in the same second waits until the page's own rate takes it. */
async function sendPastTrackRate<Sent>(send: () => Sent | Promise<Sent>): Promise<Sent> {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return await send();
}

/** A receipted send of the page's one ordered conversation; the page numbers it when `seq` is undefined. */
function createOrderedSend(audience: Audience, seq: number | undefined): ALMessage {
    const message = createSend(audience, 'receiver');
    return { ...message, qos: undefined, ordering: { orderingKey: 'conversation', seq } };
}

function createSend(audience: Audience, ack: ALAckMode): ALMessage {
    const base = {
        createdAtEpochMs: Date.now(),
        senderId: SENDER,
        route: { topicId: TOPIC_ID, resourceId: 'unreachable-list', contextId: ORIGIN_ROOM.groupId },
        typeId: 'command.v1',
        resource: { start: true }
    };
    const options = { ack, reliability: 'at-least-once', ttlMs: 30_000, qos: { durability: { algo: 'volatile' } } } as const;
    switch (audience.kind) {
        case 'rtc-room':
            return newALMulticastMessage({ ...base, groupRef: ORIGIN_ROOM, options });
        case 'principal':
            return newALPrincipalBroadcastMessage({
                ...base,
                target: {
                    groupRef: ORIGIN_ROOM,
                    principalRef: { applicationId: ORIGIN_ROOM.applicationId, workspaceId: ORIGIN_ROOM.workspaceId, principalId: audience.principalId }
                },
                options
            });
        case 'room':
            return newALBroadcastMessage({ ...base, scope: 'room', options: { ...options, groupRef: ORIGIN_ROOM, exceptPeerIds: audience.exceptPeerIds } });
        case 'list':
            return newALBroadcastMessage({
                ...base,
                scope: 'room',
                options: {
                    ...options,
                    groupRef: ORIGIN_ROOM,
                    recipientPeerIds: audience.recipientPeerIds,
                    exceptPeerIds: audience.exceptPeerIds
                }
            });
    }
}

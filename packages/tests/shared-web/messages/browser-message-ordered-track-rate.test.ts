import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { BrowserALStorageAvailability } from '@shared-web/browser/al-runtime/browser-al-storage-availability.ts';
import type { RallarMessageHandle, RallarTypedMessageSendOptions } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/rallar-messages.ts';
import { toALGroupTargetKey, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { computeALOutboundTrackHoldMs, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { AL_DELIVERY_ADMITTED_STATES, type ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALInboundStoreDurability } from '@shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALStorageUnavailableError } from '@shared/alm/storage/al-storage-unavailable.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from './rallar-facade-test-runtime.ts';

interface ChatLine {
    readonly text: string;
}

/** One carrier admission a send reached: the message the carrier admitted or refused, and its verdict. */
interface CarrierAdmission {
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
    readonly verdict: ALDeliveryAdmissionVerdict;
}

type OrderedStrategy = 'ws' | 'rtc' | 'ws-then-rtc' | 'rtc-with-ws-fallback';

const ORDERED_STRATEGIES: readonly OrderedStrategy[] = ['ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback'];

/** A facade whose middleware holds the session's two real carriers over one ordered-track ledger. */
interface OrderedTrackFixture {
    readonly facade: RallarFacade;
    readonly rtc: RtcOriginOverlayFixture;
    readonly socket: TestWebSocket;
    readonly admissions: readonly CarrierAdmission[];
    /** The WS client's outbox: its message rows and its tracks' sequence heads. */
    readonly outbox: InMemoryQueueBox;
    /** A send on the room's chat channel; absent options, it names the `chat` ordering key. */
    send(strategy: OrderedStrategy, text: string, options?: RallarTypedMessageSendOptions<ChatLine>): Promise<RallarMessageHandle>;
    /** A send on a second chat channel of the room, whose copies its receivers store (`local-inbox`). */
    sendStored(strategy: OrderedStrategy, text: string, options?: RallarTypedMessageSendOptions<ChatLine>): Promise<RallarMessageHandle>;
    /** An ordered world broadcast over WS on the app's chat channel, on the `chat` key at a stated sequence. */
    sendWorld(text: string, seq: number): Promise<RallarMessageHandle>;
}

/** The session is `a` of the room of `a`, `b` and `c`. */
const SESSION_ID = 'a';

const CHAT_DEFINITION: RallarRoomMessageChannelDefinition = {
    topicId: 'room.chat',
    typeId: 'room.chat.v1',
    roomRef: ORIGIN_ROOM,
    purpose: 'notification',
    access: 'members'
};

const STORED_CHAT_DEFINITION: RallarRoomMessageChannelDefinition = {
    ...CHAT_DEFINITION,
    typeId: 'room.chat.stored.v1',
    durability: 'local-inbox',
    onStorageUnavailable: 'volatile'
};

/** A world send takes a topic outside `room.`. */
const WORLD_CHAT_DEFINITION: RallarRoomMessageChannelDefinition = { ...CHAT_DEFINITION, topicId: 'app.chat', typeId: 'app.chat.v1' };

const ORDERED_TRACK_RATE_FAILURE = { kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' } as const;

const ROOM_TRACKS_FAILURE = { kind: 'refused', reason: 'capacity', limit: 'room-tracks' } as const;

/** The strategies whose first leg reaches a carrier; each judges its room tracks in the one ledger. */
const CARRIER_STRATEGIES: readonly OrderedStrategy[] = ['ws', 'rtc', 'rtc-with-ws-fallback'];

const mocks = getRallarFacadeMocks();

installFakeBroadcastChannelPerTest();

/** The session's WS client on an open test socket, charging `orderedTrackRate`. */
async function openOrderedTrackWsClient(orderedTrackRate: ALOrderedTrackRate) {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient(() => 'ws://ordered-track-rate-test', createPassThroughTransportFaultPort());
    const outbox = new InMemoryQueueBox();
    const ws = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: SESSION_ID,
        serverPeerId: 'server',
        outbox,
        outboundOrderedTrackRate: orderedTrackRate
    });
    onTestFinished(() => {
        ws.close();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
    const connecting = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances[0]!;
    native.open();
    await connecting;
    return { ws, socket: native, outbox };
}

/** Both carriers charge the one ledger, as a connect's WS client and RTC overlay do, and log each admission. */
async function openOrderedTrackFixture(
    allowImplicitUserTopics = true,
    storageAvailability?: BrowserALStorageAvailability,
    limits: ALOrderedTrackRateLimits = AL_ORDERED_TRACK_RATE_LIMITS
): Promise<OrderedTrackFixture> {
    const orderedTrackRate = new ALOrderedTrackRate({
        limits,
        roomTrackHoldMs: computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention()),
        heldRoomTracks: new LatestRepository<string, true>({ evictsPerWindow: 0 })
    });
    const snapshot = createOriginSnapshot([SESSION_ID, 'b', 'c'], 4);
    setRallarFacadeRoomSnapshots([snapshot]);
    const rtc = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['b', 'c'], orderedTrackRate });
    // The facade names the room's scoped overlay, so the origin's layout is accepted under that id too.
    const overlayId = toScopedOverlayId(ORIGIN_ROOM);
    rtc.overlays.accept(overlayId, { ...createOriginOverlay(['b', 'c']), overlayId });
    const { ws, socket, outbox } = await openOrderedTrackWsClient(orderedTrackRate);
    const admissions: CarrierAdmission[] = [];
    const record = (carrier: ALDeliveryCarrier, result: ALOutboundEnqueueResult): ALOutboundEnqueueResult => {
        admissions.push({ carrier, message: result.message, verdict: result.verdict });
        return result;
    };
    mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SESSION_ID, clientId: SESSION_ID },
        middleware: {
            wsTopicPolicy: { allowImplicitUserTopics },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => record('rtc', await rtc.manager.enqueueLegIfAbsent(message, carrierGap)),
                handOverOutbox: async (msgId) => await rtc.manager.handOver(msgId)
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message) => record('ws', await ws.enqueueOutboxIfAbsent(message))
            },
            orderedTrackRate,
            ...(storageAvailability === undefined ? {} : { storageAvailability })
        }
    });
    const facade = createRallarTestFacade();
    const channel = facade.messages.room<ChatLine>(CHAT_DEFINITION);
    const storedChannel = facade.messages.room<ChatLine>(STORED_CHAT_DEFINITION);
    const worldChannel = facade.messages.room<ChatLine>(WORLD_CHAT_DEFINITION);
    return {
        facade,
        rtc,
        socket,
        admissions,
        outbox,
        send: async (strategy, text, options = { orderingKey: 'chat' }) => await channel.send({ text }, { ...options, strategy }),
        sendStored: async (strategy, text, options = { orderingKey: 'chat' }) => await storedChannel.send({ text }, { ...options, strategy }),
        sendWorld: async (text, seq) => await worldChannel.send({ text }, { strategy: 'ws', scope: 'world', orderingKey: 'chat', seq })
    };
}

/** The msgIds the carriers wrote: the frames the WS socket and the RTC overlay's next hops were handed. */
function readWrittenMsgIds(carriers: OrderedTrackFixture): readonly string[] {
    return [
        ...carriers.socket.sent.map((frame) => (JSON.parse(frame) as ALMessage).id.msgId),
        ...carriers.rtc.channels.b!.sent.map((sent) => sent.id.msgId),
        ...carriers.rtc.channels.c!.sent.map((sent) => sent.id.msgId)
    ];
}

describe('a hop-ordered room send past its track\'s rate, through the facade over the real carriers (R1)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['rtc', 'rtc-with-ws-fallback', 'ws-then-rtc'] as const)(
        'refuses the third concurrent %s send even when a prior ordering report read takes a refill interval',
        async (strategy) => {
            // An uncarried WS topic exercises admission-time fallback to the RTC ordering wait.
            const carriers = await openOrderedTrackFixture(strategy !== 'ws-then-rtc');
            const reports = carriers.rtc.resources.admissionStore;
            const read = reports.readPendingReportSeqs.bind(reports);
            vi.spyOn(reports, 'readPendingReportSeqs')
                .mockImplementationOnce(read)
                .mockImplementationOnce((track) => {
                    vi.setSystemTime(Date.now() + 600);
                    return read(track);
                });

            const handles = await Promise.all(['one', 'two', 'three'].map((text) => carriers.send(strategy, text)));
            const outcomes = await Promise.all(handles.map((handle) => handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })));

            expect(outcomes.map(({ lifecycle }) => lifecycle.state)).toEqual(['queued', 'queued', 'rejected']);
            expect(outcomes[2]?.lifecycle.evidence).toMatchObject({ failure: ORDERED_TRACK_RATE_FAILURE, attempts: [] });
        }
    );

    it.each(ORDERED_STRATEGIES)(
        'ends the third send of one burst rejected for the ordered track rate on %s, with no carrier attempt',
        async (strategy) => {
            const carriers = await openOrderedTrackFixture();
            const admitted = [await carriers.send(strategy, 'one'), await carriers.send(strategy, 'two')];
            for (const handle of admitted) {
                expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            }

            const refused = await carriers.send(strategy, 'three');
            const { lifecycle } = await refused.wait();
            await vi.advanceTimersByTimeAsync(0);

            expect(lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: ORDERED_TRACK_RATE_FAILURE, carrierFallback: undefined }
            });
            expect(lifecycle.evidence.reason).toContain('2 sends a second on this track, burst 2; next in 500 ms');
            expect(lifecycle.evidence.attempts).toEqual([]);
            const firstCarrier = strategy === 'ws' || strategy === 'ws-then-rtc' ? 'ws' : 'rtc';
            expect(carriers.admissions.map(({ carrier, verdict }) => [carrier, verdict.kind])).toEqual([
                [firstCarrier, 'admitted'],
                [firstCarrier, 'admitted']
            ]);
            expect(readWrittenMsgIds(carriers)).not.toContain(refused.msgId);
        }
    );

    it.each(ORDERED_STRATEGIES)(
        'admits the next send on %s once the track has refilled, at the sequence the refused one would have taken',
        async (strategy) => {
            const carriers = await openOrderedTrackFixture();
            for (const text of ['one', 'two']) {
                await (await carriers.send(strategy, text)).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            }
            const refused = await carriers.send(strategy, 'three');
            expect((await refused.wait()).lifecycle.state).toBe('rejected');

            await vi.advanceTimersByTimeAsync(500);
            const next = await carriers.send(strategy, 'four');

            expect((await next.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(
                carriers.admissions
                    .filter(({ verdict }) => verdict.kind === 'admitted')
                    .map(({ message }) => message.ordering?.seq)
            ).toEqual([1, 2, 3]);
        }
    );

    it.each(ORDERED_STRATEGIES)(
        'charges sends offered on one key in one tick in the order they were called on %s, refusing the third',
        async (strategy) => {
            const carriers = await openOrderedTrackFixture();
            // The lane's ordered-track-rate cell offers its burst this way, so its third send is the refused one.
            const [first, second, third] = await Promise.all(['one', 'two', 'three'].map((text) => carriers.send(strategy, text)));

            expect((await third!.wait()).lifecycle).toMatchObject({ state: 'rejected', evidence: { failure: ORDERED_TRACK_RATE_FAILURE } });
            for (const handle of [first!, second!]) {
                expect((await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            }
            // Concurrent admissions on one track mint in commit order, which need not be call order.
            const admitted = carriers.admissions.filter(({ verdict }) => verdict.kind === 'admitted');
            expect(admitted.map(({ message }) => message.id.msgId).sort()).toEqual([first!.msgId, second!.msgId].sort());
            expect(admitted.map(({ message }) => message.ordering?.seq).sort()).toEqual([1, 2]);
        }
    );

    it('charges an RTC room send that states its sequence alone on the room\'s track', async () => {
        const carriers = await openOrderedTrackFixture();
        const roomTrack = toALGroupTargetKey(ORIGIN_ROOM);
        for (const [text, seq] of [['one', 1], ['two', 2]] as const) {
            await (await carriers.send('rtc', text, { seq })).wait({ until: AL_DELIVERY_ADMITTED_STATES });
        }

        const refused = await carriers.send('rtc', 'three', { seq: 3 });

        expect((await refused.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: ORDERED_TRACK_RATE_FAILURE }
        });
        expect(carriers.admissions.map(({ message, verdict }) => [message.ordering?.orderingKey, verdict.kind])).toEqual([
            [roomTrack, 'admitted'],
            [roomTrack, 'admitted']
        ]);
    });

    it('charges an ordered world broadcast over WS at the sequence it states, on its key\'s track with no room', async () => {
        const carriers = await openOrderedTrackFixture();
        for (const [text, seq] of [['one', 7], ['two', 8]] as const) {
            expect((await (await carriers.sendWorld(text, seq)).wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        }

        const refused = await carriers.sendWorld('three', 9);
        const roomSend = await carriers.send('ws', 'room');

        expect((await refused.wait()).lifecycle).toMatchObject({ state: 'rejected', evidence: { failure: ORDERED_TRACK_RATE_FAILURE } });
        expect((await roomSend.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(
            carriers.admissions.map(({ message, verdict }) => [message.targets, message.ordering?.seq, verdict.kind])
        ).toEqual([
            [{ mode: 'broadcast', scope: 'world' }, 7, 'admitted'],
            [{ mode: 'broadcast', scope: 'world' }, 8, 'admitted'],
            [expect.objectContaining({ groupRef: ORIGIN_ROOM }), 1, 'admitted']
        ]);
    });

    it('reports the figures the session\'s ledger charges in readUsage', async () => {
        const { facade } = await openOrderedTrackFixture();
        await facade.connect();

        expect(facade.messages.readUsage().orderedTrackRate).toEqual({
            sendsPerSecond: 2,
            burst: 2,
            roomTracks: 256,
            roomTracksHeld: 0
        });
    });
});

describe('the page\'s bound on its ordered room conversations, through the facade over the real carriers', () => {
    const TWO_ROOM_TRACKS: ALOrderedTrackRateLimits = { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 2 };

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(CARRIER_STRATEGIES)(
        'ends the send that opens a third room track at a bound of two rejected on %s, with no carrier attempt',
        async (strategy) => {
            const carriers = await openOrderedTrackFixture(true, undefined, TWO_ROOM_TRACKS);
            for (const orderingKey of ['chat', 'moves']) {
                await (await carriers.send(strategy, orderingKey, { orderingKey })).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            }

            const refused = await carriers.send(strategy, 'cursor', { orderingKey: 'cursor' });
            const { lifecycle } = await refused.wait();
            const held = await carriers.send(strategy, 'chat again', { orderingKey: 'chat' });

            expect(lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: ROOM_TRACKS_FAILURE, carrierFallback: undefined, attempts: [] }
            });
            expect(lifecycle.evidence.reason).toContain('(room-tracks): 2 held of 2');
            expect((await held.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(carriers.admissions.map(({ message }) => message.id.msgId)).not.toContain(refused.msgId);
            expect(readWrittenMsgIds(carriers)).not.toContain(refused.msgId);
        }
    );

    it('counts one bound across the WS and RTC sends of the page', async () => {
        const carriers = await openOrderedTrackFixture(true, undefined, TWO_ROOM_TRACKS);
        await (await carriers.send('ws', 'chat', { orderingKey: 'chat' })).wait({ until: AL_DELIVERY_ADMITTED_STATES });
        await (await carriers.send('rtc', 'moves', { orderingKey: 'moves' })).wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const refused = await carriers.send('rtc-with-ws-fallback', 'cursor', { orderingKey: 'cursor' });

        expect((await refused.wait()).lifecycle).toMatchObject({ state: 'rejected', evidence: { failure: ROOM_TRACKS_FAILURE } });
        expect(carriers.admissions.map(({ carrier }) => carrier)).toEqual(['ws', 'rtc']);
    });

    it('refuses the 257th ordered room conversation at the shipped bound, and reports the 256 it holds', async () => {
        const carriers = await openOrderedTrackFixture();
        await carriers.facade.connect();
        for (let track = 0; track < 256; track += 1) {
            const opened = await carriers.send('ws', `open-${track}`, { orderingKey: `track-${track}` });
            expect((await opened.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        }

        const refused = await carriers.send('ws', 'm-257', { orderingKey: 'track-256' });

        expect((await refused.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: ROOM_TRACKS_FAILURE, attempts: [] }
        });
        expect(carriers.facade.messages.readUsage().orderedTrackRate).toEqual({
            sendsPerSecond: 2,
            burst: 2,
            roomTracks: 256,
            roomTracksHeld: 256
        });
    });

    it('lets a room track go an hour after its last send', async () => {
        const carriers = await openOrderedTrackFixture(true, undefined, TWO_ROOM_TRACKS);
        for (const orderingKey of ['chat', 'moves']) {
            await (await carriers.send('ws', orderingKey, { orderingKey })).wait({ until: AL_DELIVERY_ADMITTED_STATES });
        }

        await vi.advanceTimersByTimeAsync(60 * 60_000);
        const opened = await carriers.send('ws', 'cursor', { orderingKey: 'cursor' });

        expect((await opened.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
    });

    it('never counts an ordered world broadcast', async () => {
        const carriers = await openOrderedTrackFixture(true, undefined, { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 });
        await carriers.facade.connect();
        await (await carriers.sendWorld('world', 7)).wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const roomSend = await carriers.send('ws', 'room');

        expect((await roomSend.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        expect(carriers.facade.messages.readUsage().orderedTrackRate.roomTracksHeld).toBe(1);
    });
});

describe('two room channels of one room whose receivers store one and not the other (ruling 2026-12-19)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        vi.clearAllMocks();
        resetRallarFacadeTestRuntime();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(ORDERED_STRATEGIES.flatMap((strategy) =>
        [
            { strategy, first: 'stored', other: 'unstored' },
            { strategy, first: 'unstored', other: 'stored' }
        ] as const
    ))(
        'refuses a $other send on a track of $first ones over $strategy as unsupported, with no carrier attempt',
        async ({ strategy, first, other }) => {
            const carriers = await openOrderedTrackFixture();
            const send = (setting: 'stored' | 'unstored', text: string) =>
                setting === 'stored' ? carriers.sendStored(strategy, text) : carriers.send(strategy, text);
            await (await send(first, 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });

            const mixed = await send(other, 'mixed');
            const { lifecycle } = await mixed.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            const same = await send(first, 'two');

            expect(lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' }, carrierFallback: undefined, attempts: [] }
            });
            expect(lifecycle.evidence.reason).toContain(`Ordering track chat:${SESSION_ID}:0 carries ${first}`);
            expect((await same.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(readWrittenMsgIds(carriers)).not.toContain(mixed.msgId);
            expect(
                carriers.admissions
                    .filter(({ verdict }) => verdict.kind === 'admitted')
                    .map(({ message }) => message.ordering?.seq)
            ).toEqual([1, 2]);
        }
    );

    it('refuses the mix on the room\'s own key, which an RTC send stating a sequence and no key takes', async () => {
        const carriers = await openOrderedTrackFixture();
        await (await carriers.sendStored('rtc', 'one', { seq: 1 })).wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const mixed = await carriers.send('rtc', 'mixed', { seq: 2 });
        const { lifecycle } = await mixed.wait({ until: AL_DELIVERY_ADMITTED_STATES });

        expect(lifecycle).toMatchObject({ state: 'rejected', evidence: { failure: { kind: 'refused', reason: 'unsupported' } } });
        expect(lifecycle.evidence.reason).toContain(
            `Ordering track ${toALGroupTargetKey(ORIGIN_ROOM)}:${SESSION_ID}:0 carries stored`
        );
    });

    it('lets another key take the other setting', async () => {
        const carriers = await openOrderedTrackFixture();
        await (await carriers.sendStored('ws', 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });

        const otherKey = await carriers.send('ws', 'other key', { orderingKey: 'cursor' });

        expect((await otherKey.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
    });

    it('keeps the setting while a longer-lived send lives, though a later shorter-lived one expired', async () => {
        const carriers = await openOrderedTrackFixture();
        for (const [text, ttlMs] of [['long', 60_000], ['short', 1_000]] as const) {
            await (await carriers.sendStored('ws', text, { orderingKey: 'chat', ttlMs })).wait({ until: AL_DELIVERY_ADMITTED_STATES });
        }

        await vi.advanceTimersByTimeAsync(2_000);
        const mixed = await carriers.send('ws', 'mixed');

        expect((await mixed.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
    });

    it('keeps the setting for the life of the page, past the expiry of every send of the track', async () => {
        // A receiver keeps its record of the track an hour after its last write, so a switch after the sends expired
        // would still mix that record.
        const carriers = await openOrderedTrackFixture();
        await (await carriers.sendStored('ws', 'one', { orderingKey: 'chat', ttlMs: 1_000 })).wait({
            until: AL_DELIVERY_ADMITTED_STATES
        });

        await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
        const mixed = await carriers.send('ws', 'after expiry');

        expect((await mixed.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
    });

    it('fixes a track whose first send was downgraded for missing storage as unstored, which it was sent as', async () => {
        const storage = new BrowserALStorageAvailability({
            initial: { kind: 'unavailable', reason: { cause: 'missing', detail: 'No IndexedDB.' } },
            requestPersist: undefined,
            storage: () => {}
        });
        const carriers = await openOrderedTrackFixture(true, storage);
        const downgraded = await carriers.sendStored('ws', 'downgraded');
        expect((await downgraded.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        storage.availability.accept({ kind: 'available' });

        const stored = await carriers.sendStored('ws', 'stored');
        const unstored = await carriers.send('ws', 'unstored');

        expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.evidence.reason).toContain(
            `Ordering track chat:${SESSION_ID}:0 carries unstored sends; a stored (local-inbox) send cannot join it`
        );
        expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
    });
    it('forgets the track sent on least recently past 256 tracks, so a busy track still refuses', async () => {
        // The case passes the table's 256 tracks within one hold, which the page's room-track bound would refuse.
        const carriers = await openOrderedTrackFixture(true, undefined, { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 512 });
        await (await carriers.sendStored('ws', 'busy-1')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
        for (let track = 0; track < 256; track += 1) {
            if (track === 128) {
                await (await carriers.sendStored('ws', 'busy-2')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            }
            await vi.advanceTimersByTimeAsync(1_000);
            await (await carriers.send('ws', `idle-${track}`, { orderingKey: `idle-${track}` })).wait({
                until: AL_DELIVERY_ADMITTED_STATES
            });
        }

        const mixed = await carriers.send('ws', 'mixed');

        expect((await mixed.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
    });

    it('leaves a track unfixed whose first send the carrier did not take, for a reason other than storage', async () => {
        const carriers = await openOrderedTrackFixture();
        vi.spyOn(carriers.outbox, 'writeObservedBatch').mockImplementationOnce(() => {
            throw new Error('The outbox write failed.');
        });

        const failed = await carriers.sendStored('ws', 'one');
        const { lifecycle } = await failed.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        const unstored = await carriers.send('ws', 'two');

        expect(lifecycle.state).not.toBe('queued');
        expect(carriers.outbox.peekKeys().filter((key) => key.includes(failed.msgId))).toEqual([]);
        expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
    });

    // RTC legs of one track are not run in turn: the second send joins while the first one's copy is still on its way.
    it('keeps a track stored that a send joined while the first one\'s copy, which the carrier then refused, was on its way', async () => {
        const carriers = await openOrderedTrackFixture();
        const refuse = Promise.withResolvers<void>();
        const enqueue = carriers.rtc.manager.enqueueLegIfAbsent.bind(carriers.rtc.manager);
        vi.spyOn(carriers.rtc.manager, 'enqueueLegIfAbsent').mockImplementationOnce(async (message) => {
            await refuse.promise;
            const verdict = { kind: 'refused', reason: 'unsupported', detail: 'Refused by the test.' } as const;
            return { verdict, message, entries: [], trackedReceiptAlgo: 'none' };
        }).mockImplementation(enqueue);

        const refused = await carriers.sendStored('rtc', 'one');
        const joined = await carriers.sendStored('rtc', 'two');
        expect((await joined.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        refuse.resolve();
        expect((await refused.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('rejected');
        // The track's rate (2 a second, burst 2) has spent its burst.
        await vi.advanceTimersByTimeAsync(1_000);
        const unstored = await carriers.send('rtc', 'three');

        expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
    });

    it('keeps a track stored whose first send the carrier holds pending', async () => {
        const carriers = await openOrderedTrackFixture();
        const answered: string[] = [];
        const enqueue = carriers.rtc.manager.enqueueLegIfAbsent.bind(carriers.rtc.manager);
        vi.spyOn(carriers.rtc.manager, 'enqueueLegIfAbsent').mockImplementationOnce(async (message) => {
            answered.push('pending');
            return { verdict: { kind: 'pending' }, message, entries: [], trackedReceiptAlgo: 'none' };
        }).mockImplementation(async (message, ...rest) => {
            answered.push('carried');
            return await enqueue(message, ...rest);
        });

        // A pending copy is not admitted yet, so the case waits for its carrier's answer rather than its handle.
        await carriers.sendStored('rtc', 'one');
        await vi.advanceTimersByTimeAsync(0);
        expect(answered).toEqual(['pending']);
        const unstored = await carriers.send('rtc', 'two');

        expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        // The refused send never reached the carrier: its only call is the first send's.
        expect(answered).toEqual(['pending']);
    });

    describe('when storage fails mid-page on a send that would go unstored (ruling 2026-12-19, "Refuse that send")', () => {
        const MISSING = { kind: 'unavailable', reason: { cause: 'missing', detail: 'No IndexedDB.' } } as const;
        function createStorage(): BrowserALStorageAvailability {
            return new BrowserALStorageAvailability({ initial: { kind: 'available' }, requestPersist: undefined, storage: () => {} });
        }

        it('refuses a stored send on a track fixed as stored, naming the storage, before any sequence or carrier', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            await (await carriers.sendStored('ws', 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            storage.availability.accept(MISSING);

            const refused = await carriers.sendStored('ws', 'two');
            const { lifecycle } = await refused.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            storage.availability.accept({ kind: 'available' });
            const next = await carriers.sendStored('ws', 'three');

            expect(lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' }, attempts: [] }
            });
            expect(lifecycle.evidence.reason).toContain(`Storage is unavailable (missing) on stored ordering track chat:${SESSION_ID}:0`);
            expect(readWrittenMsgIds(carriers)).not.toContain(refused.msgId);
            expect((await next.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect(
                carriers.admissions.filter(({ verdict }) => verdict.kind === 'admitted').map(({ message }) => message.ordering?.seq)
            ).toEqual([1, 2]);
        });

        it('refuses a stored send whose storage fails after its offer on a track fixed as stored, with no sequence in the store', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            await (await carriers.sendStored('ws', 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            const rowsBefore = carriers.outbox.peekKeys().map((key) => [key, carriers.outbox.peek(key)]);
            // The offer reads storage present; the copy's own read, after the offer, finds it missing.
            vi.spyOn(storage, 'getDurableLaneSkip').mockReturnValueOnce(undefined).mockReturnValueOnce(MISSING.reason);

            const refused = await carriers.sendStored('ws', 'two');
            const { lifecycle } = await refused.wait({ until: AL_DELIVERY_ADMITTED_STATES });

            expect(lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
            });
            expect(lifecycle.evidence.reason).toContain(`Storage is unavailable (missing) on stored ordering track chat:${SESSION_ID}:0`);
            expect(carriers.outbox.peekKeys().map((key) => [key, carriers.outbox.peek(key)])).toEqual(rowsBefore);
            expect(readWrittenMsgIds(carriers)).not.toContain(refused.msgId);
            // The refusal came after the offer, which charged the track's rate (2 a second, burst 2).
            await vi.advanceTimersByTimeAsync(1_000);
            const next = await carriers.sendStored('ws', 'three');
            expect((await next.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'queued',
                evidence: { durabilityDowngrade: undefined }
            });
            expect(
                carriers.admissions.filter(({ verdict }) => verdict.kind === 'admitted').map(({ message }) => message.ordering?.seq)
            ).toEqual([1, 2]);
        });

        it('refuses a later stored send whose store write fails for storage, which committed nothing, and keeps the track stored', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            await (await carriers.sendStored('ws', 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            vi.spyOn(carriers.outbox, 'writeObservedBatch').mockImplementationOnce(() => {
                throw new ALStorageUnavailableError({ cause: 'quota', detail: 'Quota exceeded.' });
            });

            const refused = await carriers.sendStored('ws', 'two');
            const { lifecycle } = await refused.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            await vi.advanceTimersByTimeAsync(1_000);
            const next = await carriers.sendStored('ws', 'three');

            expect(lifecycle).toMatchObject({ state: 'rejected', evidence: { failure: { kind: 'refused', reason: 'unsupported' } } });
            expect(lifecycle.evidence.reason).toContain(`Storage is unavailable (quota) on stored ordering track chat:${SESSION_ID}:0`);
            expect(carriers.outbox.peekKeys().filter((key) => key.includes(refused.msgId))).toEqual([]);
            expect((await next.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'queued',
                evidence: { durabilityDowngrade: undefined }
            });
            expect(
                carriers.admissions.filter(({ verdict }) => verdict.kind === 'admitted').map(({ message }) => message.ordering?.seq)
            ).toEqual([1, 2]);
        });

        it('fixes a track two first sends were offered on together by the copy that went out first', async () => {
            const carriers = await openOrderedTrackFixture(true, createStorage());

            const [unstored, stored] = await Promise.all([carriers.send('ws', 'unstored'), carriers.sendStored('ws', 'stored')]);

            expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
            });
            expect(readWrittenMsgIds(carriers)).not.toContain(stored.msgId);
        });

        it('fixes a first send\'s track as stored when storage returned between its offer and its copy, which went out stored', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            // The offer reads storage missing; it is back by the copy's own read.
            vi.spyOn(storage, 'getDurableLaneSkip').mockReturnValueOnce(MISSING.reason);

            const first = await carriers.sendStored('ws', 'one');
            expect((await first.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'queued',
                evidence: { durabilityDowngrade: undefined }
            });
            const unstored = await carriers.send('ws', 'unstored');
            const stored = await carriers.sendStored('ws', 'stored');

            expect(resolveALInboundStoreDurability(carriers.admissions[0]!.message)).toBe('durable');
            expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'rejected',
                evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
            });
            expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
        });

        it('leaves a track unfixed whose first send, downgraded for missing storage, the carrier did not take', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            storage.availability.accept(MISSING);
            vi.spyOn(carriers.outbox, 'writeObservedBatch').mockImplementationOnce(() => {
                throw new Error('The outbox write failed.');
            });

            const failed = await carriers.sendStored('ws', 'one');
            expect((await failed.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).not.toBe('queued');
            storage.availability.accept({ kind: 'available' });
            const stored = await carriers.sendStored('ws', 'two');

            expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle).toMatchObject({
                state: 'queued',
                evidence: { durabilityDowngrade: undefined }
            });
        });

        it('downgrades as today a stored send on a track fixed as unstored, which keeps its setting, and an unordered one', async () => {
            const storage = createStorage();
            const carriers = await openOrderedTrackFixture(true, storage);
            await (await carriers.send('ws', 'one')).wait({ until: AL_DELIVERY_ADMITTED_STATES });
            storage.availability.accept(MISSING);

            const onUnstoredTrack = await carriers.sendStored('ws', 'downgraded');
            const unordered = await carriers.sendStored('ws', 'unordered', {});
            for (const handle of [onUnstoredTrack, unordered]) {
                const { lifecycle } = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
                expect(lifecycle.state).toBe('queued');
                expect(lifecycle.evidence.durabilityDowngrade).toMatchObject({ cause: 'missing' });
            }
            storage.availability.accept({ kind: 'available' });
            // The track's rate (2 a second, burst 2) has spent its burst.
            await vi.advanceTimersByTimeAsync(1_000);

            const unstored = await carriers.send('ws', 'unstored');
            const stored = await carriers.sendStored('ws', 'stored');

            expect((await unstored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('queued');
            expect((await stored.wait({ until: AL_DELIVERY_ADMITTED_STATES })).lifecycle.state).toBe('rejected');
        });
    });
});

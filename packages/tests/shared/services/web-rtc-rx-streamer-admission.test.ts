import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toRtcRouteNeed } from '@shared/multicast/route-need/rtc-route-need.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';
import { RTC_NEIGHBOUR_TURN_LIMITS } from '@shared/services/rtc-neighbour-turns.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createDefaultWebRtcRxStreamerService, type WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '@shared/webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import { NO_RTC_GRANTED_TOPICS } from '../multicast/rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from '../webrtc/rtc-send-clocks-fixture.ts';

interface ReceivingEndpoint {
    readonly wire: RecordingDataChannel;
    readonly admissionEvents: ALInboundRuntimeDiagnosticsEvent[];
    readonly delivered: string[];
    readonly streamer: WebRtcRxStreamerService;
    readonly peer: WebRtcConnectionService.Peer;
}

const ADMISSION_EVENT_KINDS: ReadonlySet<ALInboundRuntimeDiagnosticsEvent['kind']> = new Set([
    'admission-outcome',
    'undecoded-rejection'
]);

const JUDGED_AT_ONCE = RTC_NEIGHBOUR_TURN_LIMITS.judgedAtOnce;

/** What the refresh of these tests holds of a room. */
const ROOM_NOT_READ: WebRtcRxStreamerService.RoomAuthority = { snapshot: undefined, acceptedLayout: undefined };

const MESSAGE_TO_ANOTHER_PEER = newALUnicastMessage(
    {
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'test', resourceId: 'misaddressed', contextId: 'inbound' },
        toPeerId: 'another-peer',
        typeId: 'received',
        resource: {},
        options: { ttlMs: 30_000 }
    }
);

describe('RTC receiver admission of data-channel messages', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('leaves a control of an unknown version to the admission, under any id', async () => {
        const endpoint = createReceivingEndpoint();
        const message = createReceivedMessage();

        await endpoint.wire.receive({
            ...message,
            id: { ...message.id, msgId: `${crypto.randomUUID()}:0` },
            payload: { ...message.payload, typeId: 'al.control.ack.v2' }
        });

        expect(endpoint.admissionEvents).toEqual([expect.objectContaining({ kind: 'admission-outcome', outcome: 'rejected' })]);
    });

    it('takes a data message under an id of the form pages make, naming its own sender or none', async () => {
        const endpoint = createReceivingEndpoint();
        const message = createReceivedMessage();
        const ids = [crypto.randomUUID(), `${crypto.randomUUID()}.peer-1`, `${crypto.randomUUID()}.peer-2`, 'message-1'];

        for (const msgId of ids) {
            await endpoint.wire.receive({ ...message, id: { ...message.id, msgId } });
        }

        await expect.poll(() => endpoint.delivered).toEqual(ids.slice(0, 2));
        expect(endpoint.admissionEvents.filter((event) => event.kind === 'undecoded-rejection')).toHaveLength(2);
    });

    it('ends the turn of a copy whose room could not be read', async () => {
        let failures = JUDGED_AT_ONCE + 1;
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => {
                if (failures-- > 0) {
                    throw new Error('room read failed');
                }
                return ROOM_NOT_READ;
            },
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async () => false,
            removePeer: () => {},
            dispose: () => {}
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        for (let index = 0; index <= JUDGED_AT_ONCE; index += 1) {
            await endpoint.wire.receive(createReceivedMessage()).catch(() => {});
        }
        await endpoint.wire.receive(createReceivedMessage());

        await expect.poll(() => endpoint.delivered).toHaveLength(1);
    });

    it.each([
        { stage: 'before', admissions: 1 },
        { stage: 'after', admissions: JUDGED_AT_ONCE + 1 }
    ])('admits a copy while as many as are judged at once wait for the room $stage their first judgement', async ({ stage, admissions }) => {
        const roomThere = Promise.withResolvers<boolean>();
        let toWait = JUDGED_AT_ONCE;
        const waitForRoom = () => toWait-- > 0 ? roomThere.promise : undefined;
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => stage === 'before' ? waitForRoom() : undefined,
            afterInboundAdmission: async () => stage === 'after' ? await waitForRoom() ?? false : false,
            removePeer: () => {},
            dispose: () => roomThere.resolve(false)
        });
        for (let index = 0; index < JUDGED_AT_ONCE; index += 1) {
            void endpoint.wire.receive(createReceivedMessage());
        }

        await endpoint.wire.receive(createReceivedMessage());

        expect(endpoint.admissionEvents).toHaveLength(admissions);
    });

    it('admits a control while copies of data wait for their turn', async () => {
        const endpoint = createReceivingEndpoint();
        const message = createReceivedMessage();
        const receiving = Array.from({ length: JUDGED_AT_ONCE * 2 }, () => endpoint.wire.receive(createReceivedMessage()));

        await endpoint.wire.receive({ ...message, payload: { ...message.payload, typeId: 'al.control.ack.v2' } });
        expect(endpoint.admissionEvents.length).toBeLessThanOrEqual(JUDGED_AT_ONCE + 1);
        await Promise.all(receiving);

        expect(endpoint.admissionEvents).toHaveLength(JUDGED_AT_ONCE * 2 + 1);
    });

    it('records a copy that is given up past the places of its neighbour', async () => {
        const endpoint = createReceivingEndpoint();
        const places = JUDGED_AT_ONCE + RTC_NEIGHBOUR_TURN_LIMITS.waiting;

        const receiving = Array.from({ length: places + 1 }, () => endpoint.wire.receive(createReceivedMessage()));
        await receiving[JUDGED_AT_ONCE];

        expect(endpoint.admissionEvents.filter((event) => event.kind === 'undecoded-rejection')).toEqual([
            { kind: 'undecoded-rejection', carrier: 'rtc', fromPeerId: 'peer-1', rejection: 'capacity' }
        ]);
    });

    it('records nothing of the copies that wait for their turn when it is disposed', async () => {
        const endpoint = createReceivingEndpoint();
        const receiving = Array.from({ length: JUDGED_AT_ONCE * 2 }, () => endpoint.wire.receive(createReceivedMessage()));

        await endpoint.streamer.dispose();
        await Promise.all(receiving);

        expect(endpoint.admissionEvents.filter((event) => event.kind === 'undecoded-rejection')).toEqual([]);
        expect(endpoint.delivered).toEqual([]);
    });

    it('delivers a copy its neighbour sent in the slim form, and hands a slim text it cannot read to nobody', async () => {
        const endpoint = createReceivingEndpoint();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const message = createReceivedMessage();

        await endpoint.wire.receiveText('al5{}');
        await endpoint.wire.receiveText(toALSlimWireText(message)!);

        await expect.poll(() => endpoint.delivered).toEqual([message.id.msgId]);
        expect(endpoint.admissionEvents.filter((event) => event.kind === 'undecoded-rejection')).toEqual([]);
    });

    it('answers a heartbeat ping without admitting it as an AL message', async () => {
        const endpoint = createReceivingEndpoint();
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await endpoint.wire.receive({ type: 'ping', pingType: 'ping', ts: 1 });

        expect(endpoint.wire.sent.map((data) => JSON.parse(data))).toEqual([{ type: 'ping', pingType: 'pong', ts: 1 }]);
        expect(warnings).not.toHaveBeenCalled();
        expect(endpoint.admissionEvents).toEqual([]);
    });

    it('leaves a page\'s need of the earlier route to its own reader', async () => {
        const endpoint = createReceivingEndpoint();

        await endpoint.wire.receive(
            toRtcRouteNeed({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' }, { layoutVersion: 1, neededForMs: 5_000 })
        );

        expect(endpoint.admissionEvents).toEqual([]);
    });

    it('records a value that is no AL envelope as one undecoded rejection instead of warning about it', async () => {
        const endpoint = createReceivingEndpoint();
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await endpoint.wire.receive({ id: { msgId: 'not-an-envelope' } });

        expect(warnings).not.toHaveBeenCalled();
        expect(endpoint.admissionEvents).toEqual([
            { kind: 'undecoded-rejection', carrier: 'rtc', fromPeerId: 'peer-1', rejection: 'malformed' }
        ]);
    });

    it('records an AL message rejected on its initial admission instead of warning about it', async () => {
        const endpoint = createReceivingEndpoint();
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await endpoint.wire.receive(MESSAGE_TO_ANOTHER_PEER);

        expect(warnings).not.toHaveBeenCalled();
        expect(endpoint.admissionEvents).toEqual([
            expect.objectContaining({
                kind: 'admission-outcome',
                msgId: MESSAGE_TO_ANOTHER_PEER.id.msgId,
                carrier: 'rtc',
                outcome: 'unauthorized',
                reason: 'unauthorized'
            })
        ]);
    });

    it('records expiry after authority refresh advances the supplied clock', async () => {
        let serverNow = 10_000_000;
        const endpoint = createReceivingEndpoint(() => serverNow, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async ({ acceptance }) => {
                serverNow = 10_000_100;
                return acceptance?.kind === 'admitted';
            },
            removePeer: () => {},
            dispose: () => {}
        });
        const message = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: { topicId: 'test', resourceId: 'refresh', contextId: 'inbound' },
                toPeerId: 'self',
                typeId: 'received',
                resource: {}
            }),
            constraints: { expiresAtMs: 10_000_100 }
        };
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await endpoint.wire.receive(message);

        expect(endpoint.admissionEvents).toEqual([
            expect.objectContaining({ msgId: message.id.msgId, outcome: 'committed', reason: 'admitted' }),
            expect.objectContaining({ msgId: message.id.msgId, outcome: 'rejected', reason: 'expired' })
        ]);
        expect(warnings).not.toHaveBeenCalled();
    });

    it('admits a refused copy again each time the authority it waits for changes, and no more often', async () => {
        const answers = [true, true, false];
        const waitingPeerIds: string[] = [];
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async ({ fromPeerId }) => {
                waitingPeerIds.push(fromPeerId);
                return answers.shift()!;
            },
            removePeer: () => {},
            dispose: () => {}
        });

        await endpoint.wire.receive(createReceivedMessage());

        expect(waitingPeerIds).toEqual(['peer-1', 'peer-1', 'peer-1']);
        expect(endpoint.admissionEvents).toHaveLength(3);
    });

    it.each([
        { isTurnGiven: true, admissions: 1 },
        { isTurnGiven: false, admissions: 0 }
    ])('admits a message only once its turn came, $admissions times when the turn is given: $isTurnGiven', async ({ isTurnGiven, admissions }) => {
        const turn = Promise.withResolvers<boolean>();
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => turn.promise,
            afterInboundAdmission: async () => false,
            removePeer: () => {},
            dispose: () => {}
        });

        const receiving = endpoint.wire.receive(createReceivedMessage());
        await waitForNextTask();
        expect(endpoint.admissionEvents).toEqual([]);
        turn.resolve(isTurnGiven);
        await receiving;

        expect(endpoint.admissionEvents).toHaveLength(admissions);
    });

    it('names the room authority each admission began with', async () => {
        const changed = { ...ROOM_NOT_READ };
        let held = ROOM_NOT_READ;
        const before: WebRtcRxStreamerService.RoomAuthority[] = [];
        let readClock = (): number => Date.now();
        const endpoint = createReceivingEndpoint(() => readClock(), {
            readRoomAuthority: () => held,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async ({ authorityBefore }) => {
                before.push(authorityBefore);
                return before.length < 2;
            },
            removePeer: () => {},
            dispose: () => {}
        });
        // The admission reads the clock, so the room changes while the first admission runs.
        readClock = () => {
            readClock = () => Date.now();
            held = changed;
            return Date.now();
        };

        await endpoint.wire.receive(createReceivedMessage());

        expect(before.map((authority) => authority === changed)).toEqual([false, true]);
    });

    it('gives up the copies that wait when their peer is removed, and admits none of them again', async () => {
        const answer = Promise.withResolvers<boolean>();
        const removedPeerIds: string[] = [];
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async () => await answer.promise,
            removePeer: (peerId) => {
                removedPeerIds.push(peerId);
                answer.resolve(false);
            },
            dispose: () => {}
        });
        const receiving = endpoint.wire.receive(createReceivedMessage());
        await expect.poll(() => endpoint.admissionEvents.length).toBe(1);

        endpoint.streamer.removePeer(endpoint.peer);
        await receiving;

        expect(removedPeerIds).toEqual(['peer-1']);
        expect(endpoint.admissionEvents).toHaveLength(1);
    });

    it.each([
        { awaited: 'turn', admissions: 1 },
        { awaited: 'room', admissions: 2 }
    ])('admits a copy whose $awaited comes after its peer was removed, and lets it wait no more', async ({ awaited, admissions }) => {
        const turn = Promise.withResolvers<boolean>();
        const answer = Promise.withResolvers<boolean>();
        const waitingPeerIds: string[] = [];
        const endpoint = createReceivingEndpoint(Date.now, {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => awaited === 'turn' ? turn.promise : undefined,
            afterInboundAdmission: async ({ fromPeerId }) => {
                waitingPeerIds.push(fromPeerId);
                return await answer.promise;
            },
            removePeer: () => {},
            dispose: () => {}
        });
        const receiving = endpoint.wire.receive(createReceivedMessage());
        await expect.poll(() => endpoint.admissionEvents.length).toBe(admissions - 1);

        endpoint.streamer.removePeer(endpoint.peer);
        turn.resolve(true);
        answer.resolve(true);
        await receiving;

        expect(endpoint.admissionEvents).toHaveLength(admissions);
        expect(waitingPeerIds).toHaveLength(admissions - 1);
    });

    it('lets no copy wait whose peer was removed while it was being refused', async () => {
        const waitingPeerIds: string[] = [];
        let readClock = (): number => Date.now();
        const endpoint = createReceivingEndpoint(() => readClock(), {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: async ({ fromPeerId }) => {
                waitingPeerIds.push(fromPeerId);
                return false;
            },
            removePeer: () => {},
            dispose: () => {}
        });
        // The admission reads the clock, so the peer is removed while the admission runs.
        readClock = () => {
            readClock = () => Date.now();
            endpoint.streamer.removePeer(endpoint.peer);
            return Date.now();
        };

        await endpoint.wire.receive(createReceivedMessage());

        expect(endpoint.admissionEvents).toHaveLength(1);
        expect(waitingPeerIds).toEqual([]);
    });

    it.each([-20_000, 20_000])('uses its supplied epoch for admission and delivery with local offset %i', async (offsetMs) => {
        let serverNow = 10_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => serverNow + offsetMs);
        const endpoint = createReceivingEndpoint(() => serverNow);
        const live = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: { topicId: 'test', resourceId: 'live', contextId: 'inbound' },
                toPeerId: 'self',
                typeId: 'received',
                resource: {}
            }),
            constraints: { expiresAtMs: 10_000_100 }
        };

        await endpoint.wire.receive(live);

        await expect.poll(() => endpoint.delivered).toEqual([live.id.msgId]);
        expect(endpoint.admissionEvents).toContainEqual(expect.objectContaining({
            msgId: live.id.msgId,
            outcome: 'committed',
            reason: 'admitted'
        }));
        serverNow = 10_000_100;
        const expired = { ...live, id: { ...live.id, msgId: `${crypto.randomUUID()}.peer-1` } };

        await endpoint.wire.receive(expired);

        expect(endpoint.admissionEvents).toContainEqual(expect.objectContaining({
            msgId: expired.id.msgId,
            outcome: 'rejected',
            reason: 'expired'
        }));
        expect(endpoint.delivered).toEqual([live.id.msgId]);
    });
});

function createReceivingEndpoint(
    nowEpochMs: () => number = Date.now,
    roomAuthorityRefresh?: WebRtcRxStreamerService.RoomAuthorityRefresh
): ReceivingEndpoint {
    const connection = new QRtcPeerConnection(
        { send: async () => undefined },
        {
            sessionId: 'self',
            peerSessionId: 'peer-1',
            token: 'test-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
            isPolite: false,
            connectionGeneration: 1
        },
        new DeterministicRtcOfferIds()
    );
    const channel = new QRtcDataChannel(connection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer-1',
        dataChannelName: 'rtc-test'
    });
    const wire = new RecordingDataChannel();
    vi.spyOn(connection, 'createDataChannel').mockReturnValue(wire);
    const peer: WebRtcConnectionService.Peer = {
        peerId: 'peer-1',
        connection,
        channel,
        channels: new Map([['reliable', channel]]),
        media: new QRtcMediaChannel(connection, { peerId: 'peer-1' })
    };
    const admissionEvents: ALInboundRuntimeDiagnosticsEvent[] = [];
    const delivered: string[] = [];
    const streamer = createDefaultWebRtcRxStreamerService({
        onOrderingSkip: () => {},
        multicast: createMulticast(),
        publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
        sessionId: 'self',
        nowEpochMs,
        roomAuthorityRefresh,
        creationNow: () => Temporal.Instant.fromEpochMilliseconds(nowEpochMs()),
        inboundDiagnostics: (event) => {
            if (ADMISSION_EVENT_KINDS.has(event.kind)) {
                admissionEvents.push(event);
            }
        }
    });
    onTestFinished(() => streamer.dispose());
    streamer.onInboxMessageDo('received', {
        onMessage: async (message) => {
            delivered.push(message.id.msgId);
        }
    });
    streamer.setRttReportingPeerIds([]);
    streamer.addPeer(peer);
    channel.connect(true);
    wire.open();
    return { wire, admissionEvents, delivered, streamer, peer };
}

function createReceivedMessage(): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'test', resourceId: 'waiting', contextId: 'inbound' },
        toPeerId: 'self',
        typeId: 'received',
        resource: {},
        options: { ttlMs: 30_000 }
    });
}

function createMulticast(): WebRtcOverlayMulticastManager {
    const multicast = new WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDefaultTimers(),
        creationNow: Temporal.Now.instant,
        connectionService: {
            input: { sessionId: 'self' },
            readyPeerIdsForLane: () => [],
            readPeer: () => undefined
        },
        groupCache: new LatestRepository(),
        overlayCache: new LatestRepository(),
        layoutTransitionsCache: new LatestRepository(),
        plannedOverlayCache: new LatestRepository(),
        replacedLayoutOverlapMs: 15_000,
        multicasterFactory: () => {
            throw new Error('Inbound admission must not construct multicast messages');
        },
        qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: NO_RTC_GRANTED_TOPICS,
        publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: 'self'
    });
    onTestFinished(() => multicast.dispose());
    return multicast;
}

class RecordingDataChannel extends EventTarget implements RTCDataChannel {
    readonly label = 'rtc-test';
    readonly id = 1;
    readonly ordered = true;
    readonly protocol = '';
    readonly negotiated = false;
    readonly maxPacketLifeTime = null;
    readonly maxRetransmits = null;
    readonly bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType: BinaryType = 'arraybuffer';
    readyState: RTCDataChannelState = 'connecting';
    onopen: RTCDataChannel['onopen'] = null;
    onclose: RTCDataChannel['onclose'] = null;
    onclosing: RTCDataChannel['onclosing'] = null;
    onerror: RTCDataChannel['onerror'] = null;
    onmessage: RTCDataChannel['onmessage'] = null;
    onbufferedamountlow: RTCDataChannel['onbufferedamountlow'] = null;
    readonly sent: string[] = [];

    open(): void {
        this.readyState = 'open';
        this.onopen?.call(this, new Event('open'));
    }

    close(): void {
        this.readyState = 'closed';
    }

    send(data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
        if (typeof data !== 'string') {
            throw new Error('The admission wire records JSON strings only');
        }
        this.sent.push(data);
    }

    async receive(message: object): Promise<void> {
        await this.receiveText(JSON.stringify(message));
    }

    async receiveText(data: string): Promise<void> {
        await this.onmessage?.call(this, new MessageEvent('message', { data }));
    }
}

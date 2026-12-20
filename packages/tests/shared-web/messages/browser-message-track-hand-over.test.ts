import '../../setup-browser-indexeddb.ts';

import { AL_ORDERING_REPORT_WAIT_MS } from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
import { describe, expect, it, vi } from 'vitest';

import { UNREACHED_ORDERED_TRACK_RATE } from '@shared-test/rallar-bb-test/conformance/alm/to-ordered-track-rate-commands.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';

import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { createInboundTestRuntime, createInboundTestStores } from '../../shared/alm/inbound-runtime-test-fixture.ts';
import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../../shared/alm/outbound-runtime-test-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createManualTimers, type ManualTimers } from '../../shared/resilience/manual-timers.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { createOrderedTrackRateAt } from '../default-ordered-track-rate.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

/** A fallback send that RTC refuses at admission, so WS takes it at once. */
const REFUSED_ON_RTC = { leg: 'refused-on-rtc' } as const;

/** One message's leg as the WS pair admitted it, and whether it came as a hand-over. */
interface WsAdmission {
    readonly entry: 'send' | 'hand-over';
    readonly message: ALMessage;
}

/**
 * How a track send's first leg goes: `rtc` and `refused-on-rtc` are `rtc-with-ws-fallback` sends, admitted on RTC or
 * refused there with `no-route` (which mints nothing) and so taken by WS at admission; `ws` is a plain WS send and
 * `ws-then-rtc` the strategy that starts on WS.
 */
type TrackSendLeg = 'rtc' | 'refused-on-rtc' | 'ws' | 'ws-then-rtc';

interface TrackSendOptions {
    readonly leg?: TrackSendLeg;
    /** False: the send states no deadline, so nothing in its WS admission reads the server clock. */
    readonly withDeadline?: boolean;
}

interface TrackSession {
    /** Every WS admission in the order the WS pair committed it. */
    readonly wsAdmissions: WsAdmission[];
    /** The msgIds the RTC owner was told to hand over, in order. */
    readonly rtcHandedOver: string[];
    /** The RTC frames recipient b's next hop captured. */
    readonly rtcFrames: () => readonly ALMessage[];
    /** Sends one room send on the `chat` track, with a 30 s deadline unless the options name another. */
    send(name: string, options?: TrackSendOptions): RallarMessageHandle;
    /** States one settlement of the RTC leg, as the RTC owner would. */
    settle(settlement: ALDeliverySettlement): void;
    /** Holds every RTC admission given from now until the returned release runs. */
    holdRtcAdmissions(): () => void;
    /** Holds every RTC owner's hand-over given from now until the returned release runs. */
    holdRtcHandOvers(): () => void;
    /** The timers a track task's hold bound runs on: it passes only when the test moves them. */
    readonly trackTimers: ManualTimers;
    /** Whether the connection's server clock has a reading: without one, no deadline can be judged. */
    setClockReading(available: boolean): void;
    /**
     * Whether the room's cached snapshot grants the session publish on the track's topic, which the advertised policy
     * declares granted (A7); undefined, no snapshot is cached and the server decides.
     */
    setPublishGrant(publish: boolean | undefined): void;
}

/**
 * The production dispatch and registry over the real RTC origin and WS pair of one session, minting on one head per
 * track: RTC admits a room send unless the test names it refused, which mints nothing.
 */
function createTrackSession(
    // These cases exercise the ordering of up to four admitted sends on one track.
    orderedTrackRate: ALOrderedTrackRate = createOrderedTrackRateAt(UNREACHED_ORDERED_TRACK_RATE),
    /** The connection's server clock, which the dispatch charges each offer at. */
    serverNowMs: () => number = Date.now
): TrackSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
        nextHopPeerIds: ['b'],
        stores: stores.rtc
    });
    const handedOver = new Set<string>();
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const wsAdmissions: WsAdmission[] = [];
    const rtcHandedOver: string[] = [];
    const refused = new Set<string>();
    const rtcAdmissionHolds = createCallHolds();
    const rtcHandOverHolds = createCallHolds();
    const trackTimers = createManualTimers(0);
    let clockReading = true;
    let publishGrant: boolean | undefined;
    const clock = createDefaultBrowserServerClockFixture(serverNowMs);
    const serverTime: ApiMiddleware['serverTime'] = {
        readWindow: () =>
            clockReading
                ? clock.readWindow()
                : Either.ofLeft({ code: 'closed', cause: new Error('The test clock has no reading.') }),
        readWorkEpochMs: () => clock.readWorkEpochMs()
    };
    const admitOnWs = async (message: ALMessage, entry: WsAdmission['entry']): Promise<ALOutboundEnqueueResult> => {
        const result = await ws.enqueueIfAbsent(message);
        wsAdmissions.push({ entry, message: result.message });
        return result;
    };
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SESSION_ID, clientId: SESSION_ID },
        serverTime,
        middleware: {
            orderedTrackRate,
            wsTopicPolicy: { topics: [{ topicId: 'room.chat', participation: 'granted', fanout: 'outbox' }] },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => {
                    await rtcAdmissionHolds.wait();
                    return refused.has(message.id.msgId)
                        ? {
                            verdict: { kind: 'unroutable', reason: 'no-route', detail: 'No RTC route.' },
                            message,
                            entries: [],
                            trackedReceiptAlgo: 'none'
                        }
                        : await origin.manager.enqueueLegIfAbsent(message, carrierGap);
                },
                handOverOutbox: async (msgId) => {
                    rtcHandedOver.push(msgId);
                    await rtcHandOverHolds.wait();
                    await origin.manager.handOver(msgId);
                }
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message) => await admitOnWs(message, 'send'),
                enqueueHandedOverIfAbsent: async (message) => {
                    handedOver.add(message.id.msgId);
                    return await admitOnWs(message, 'hand-over');
                }
            }
        }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        nowMs: Date.now,
        timers: trackTimers,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readPublicationPermissions: () => publishGrant === undefined ? undefined : { publish: publishGrant, subscribe: true }
    });
    return {
        wsAdmissions,
        rtcHandedOver,
        rtcFrames: () => origin.channels.b!.sent,
        send: (name, { leg = 'rtc', withDeadline = true } = {}) => {
            const message = createRoomMulticast(name, withDeadline ? 30_000 : undefined);
            if (leg === 'refused-on-rtc') {
                refused.add(message.id.msgId);
            }
            const carrier = leg === 'ws' || leg === 'ws-then-rtc' ? 'ws' : 'rtc';
            const handle = deliveries.open({ message, carrier, readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context,
                carrier,
                message,
                canFallback: leg !== 'ws',
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            return handle;
        },
        settle: (settlement) => epoch.settlements[settlement.carrier](settlement),
        holdRtcAdmissions: rtcAdmissionHolds.hold,
        holdRtcHandOvers: rtcHandOverHolds.hold,
        trackTimers,
        setClockReading: (available) => {
            clockReading = available;
        },
        setPublishGrant: (publish) => {
            publishGrant = publish;
        }
    };
}

/** Calls that wait on `wait()` while any hold given since the last release stands. */
interface CallHolds {
    wait(): Promise<void>;
    /** Holds the calls from now until the returned release runs, which ends every hold given before it. */
    hold(): () => void;
}

function createCallHolds(): CallHolds {
    const holds: Promise<void>[] = [];
    return {
        wait: async () => {
            await Promise.all(holds);
        },
        hold: () => {
            const hold = Promise.withResolvers<void>();
            holds.push(hold.promise);
            return () => {
                holds.splice(0);
                hold.resolve();
            };
        }
    };
}

/** The RTC room multicast of the session on the `chat` track, asking its outbound for the sequence. */
function createRoomMulticast(name: string, ttlMs: number | undefined): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { name },
            options: { ttlMs, orderingKey: 'chat' }
        }
    );
}

/** The RTC owner's end of the leg's not-yet-in-sync budget: a declared hand-over trigger (D56). */
function toNotYetInSyncExhausted(handle: RallarMessageHandle): ALDeliverySettlement {
    return {
        kind: 'not-yet-in-sync-exhausted',
        msgId: handle.msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        detail: 'The not-yet-in-sync retry budget of 3 ran out.',
        traceId: 'trace-track-hand-over'
    };
}

/**
 * The handle once its first leg is admitted on some carrier. An RTC leg behind a WS sequence whose ordering report
 * never lands here waits out the report bound first.
 */
async function waitForLeg(handle: RallarMessageHandle): Promise<void> {
    await vi.waitFor(() => expect(handle.lifecycle().state).not.toBe('submitted'), {
        timeout: AL_ORDERING_REPORT_WAIT_MS + 2_000
    });
}

/** The WS pair's admitted sequences of the track, in commit order, with their entry. */
function toAdmittedSeqs(session: TrackSession): readonly string[] {
    return session.wsAdmissions.map(({ entry, message }) => `${entry}:${message.ordering?.seq}`);
}

/** The WS server's gate on the origin's track, from an instance that holds no position on it, copy by copy. */
function observeAtServer(copies: readonly ALMessage[]): readonly ALOrderingAcceptance[] {
    const acceptances: ALOrderingAcceptance[] = [];
    let snapshot: ALOrderingAcceptance['nextSnapshot'];
    for (const msg of copies) {
        const acceptance = computeALOrderingObservation({
            msg,
            snapshot,
            nowMs: Date.now(),
            trackTtlMs: 60_000,
            apply: true,
            role: 'recipient',
            observer: 'every-track',
            selfPeerId: 'server',
            bufferedPriorSeqs: {},
            liveHeldWaitedSeqs: {},
            sessionCopy: { completedThrough: 0, broken: null, stored: false, expiresAtMs: Number.MAX_SAFE_INTEGER, carrier: 'ws' },
            evictedTrack: false,
            latestWins: false,
            repairsGaps: true
        });
        acceptances.push(acceptance);
        snapshot = acceptance.nextSnapshot ?? snapshot;
    }
    return acceptances;
}

/** What the server's in-order walk of the WS copies reads, and the prior its copy of the last one names for b. */
function toServerOutcome(session: TrackSession): Readonly<{ statuses: readonly string[]; lastPriorForB: number; }> {
    const copies = session.wsAdmissions.map(({ message }) => message);
    const statuses = observeAtServer(copies).map(({ observation }) => `${observation.status}:${observation.seq}`);
    const last = copies.at(-1)!;
    const lastSeq = last.ordering!.seq!;
    const sentPositions = { b: lastSeq - 1, c: lastSeq - 1, d: lastSeq - 1 };
    const copy = toWsQueueBoxServerRecipientCopy({ message: last, recipientPeerId: 'b', sentPositions });
    return { statuses, lastPriorForB: copy.right!.ordering!.priorSeqByRecipient!['b'] ?? lastSeq - 1 };
}

describe('a track\'s sequences reach the WS pair in ascending order (ruling 9)', () => {
    it('hands over a lower sequence still live on RTC before an admission-time fallback mints the next one', async () => {
        const session = createTrackSession();
        await waitForLeg(session.send('fallback-1', REFUSED_ON_RTC));
        const second = session.send('rtc-2');
        await waitForLeg(second);

        const third = session.send('fallback-3', REFUSED_ON_RTC);
        await waitForLeg(third);

        expect(toAdmittedSeqs(session)).toEqual(['send:1', 'hand-over:2', 'send:3']);
        expect(session.rtcHandedOver).toEqual([second.msgId]);
        // The lower send keeps its msgId and handle; its hand-over names the track it followed.
        expect(session.wsAdmissions[1]!.message.id.msgId).toBe(second.msgId);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ from: 'rtc', to: 'ws', reason: 'track-order' });
        expect(third.lifecycle().evidence.carrierFallback).toBeUndefined();
        expect(toServerOutcome(session)).toEqual({
            statuses: ['entered:1', 'in-order:2', 'in-order:3'],
            lastPriorForB: 2
        });
    });

    it('hands over a lower sequence still live on RTC before a higher one that hands over first', async () => {
        const session = createTrackSession();
        await waitForLeg(session.send('fallback-1', REFUSED_ON_RTC));
        const second = session.send('rtc-2');
        await waitForLeg(second);
        const third = session.send('rtc-3');
        await waitForLeg(third);

        session.settle(toNotYetInSyncExhausted(third));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));
        session.settle(toNotYetInSyncExhausted(second));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['send:1', 'hand-over:2', 'hand-over:3']);
        expect(session.rtcHandedOver).toEqual([second.msgId, third.msgId]);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
        expect(third.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'not-yet-in-sync-exhausted' });
        expect(toServerOutcome(session)).toEqual({
            statuses: ['entered:1', 'in-order:2', 'in-order:3'],
            lastPriorForB: 2
        });
    });

    it('admits racing hand-overs of one track once each, in ascending order', async () => {
        const session = createTrackSession();
        const handles = ['rtc-1', 'rtc-2', 'rtc-3'].map((name) => session.send(name));
        await Promise.all(handles.map(waitForLeg));

        session.settle(toNotYetInSyncExhausted(handles[2]!));
        session.settle(toNotYetInSyncExhausted(handles[0]!));
        session.settle(toNotYetInSyncExhausted(handles[1]!));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'hand-over:2', 'hand-over:3']);
    });

    it('admits a fresh fallback after a hand-over of its track that started before it', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        session.settle(toNotYetInSyncExhausted(first));
        const second = session.send('fallback-2', REFUSED_ON_RTC);
        await waitForLeg(second);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
    });

    it('orders a fresh fallback racing a hand-over, and an RTC admission racing a fresh fallback', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        session.settle(toNotYetInSyncExhausted(first));
        const second = session.send('rtc-2');
        const third = session.send('fallback-3', REFUSED_ON_RTC);
        await Promise.all([second, third].map(waitForLeg));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'hand-over:2', 'send:3']);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
    });

    it('lets a recipient that took the lower sequence over RTC drop its WS copy as a duplicate by msgId', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);
        await vi.waitFor(() => expect(session.rtcFrames()).toHaveLength(1));
        await waitForLeg(session.send('fallback-2', REFUSED_ON_RTC));
        const [handedOver] = session.wsAdmissions;
        expect(handedOver?.message.id.msgId).toBe(first.msgId);

        const serverCopy = toWsQueueBoxServerRecipientCopy({
            message: handedOver!.message,
            recipientPeerId: 'b',
            sentPositions: { b: 0 }
        }).right!;
        const recipient = createInboundTestRuntime({
            carrier: 'rtc',
            stores: createInboundTestStores({
                namespace: 'track-hand-over-recipient-b',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            effectWorkerId: 'recipient-b',
            selfPeerId: 'b'
        });
        await recipient.runtime.ready();
        const arrivals: readonly [ALMessage, ALInboundMessageRuntime.Source][] = [
            [session.rtcFrames()[0]!, { kind: 'rtc-peer', peerId: SESSION_ID }],
            [serverCopy, { kind: 'trusted-server' }]
        ];
        const answers = [];
        for (const [message, source] of arrivals) {
            answers.push((await recipient.runtime.admitIncomingMessage(message, source)).right?.kind);
        }

        expect(answers[1]).toBe('duplicate');
    });

    it('hands over a lower leg that settles as a higher fresh fallback is given, before that fallback', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        const second = session.send('fallback-2', REFUSED_ON_RTC);
        session.settle(toNotYetInSyncExhausted(first));
        await waitForLeg(second);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
        expect(session.rtcHandedOver).toEqual([first.msgId]);
        expect(first.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'not-yet-in-sync-exhausted' });
        expect(toServerOutcome(session).statuses).toEqual(['entered:1', 'in-order:2']);
    });

    it('hands over a lower leg that settles while several higher fresh fallbacks wait in the track, before all of them', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        const fallbacks = ['fallback-2', 'fallback-3', 'fallback-4'].map((name) => session.send(name, REFUSED_ON_RTC));
        session.settle(toNotYetInSyncExhausted(first));
        await Promise.all(fallbacks.map(waitForLeg));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(4));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2', 'send:3', 'send:4']);
        expect(session.rtcHandedOver).toEqual([first.msgId]);
    });

    it('hands over a lower leg that settles inside a higher fresh fallback\'s RTC admission, before that fallback', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        const release = session.holdRtcAdmissions();
        const second = session.send('fallback-2', REFUSED_ON_RTC);
        await settleTurns();
        session.settle(toNotYetInSyncExhausted(first));
        release();
        await waitForLeg(second);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
    });

    it.each(['ws', 'ws-then-rtc'] as const)(
        'hands over a lower sequence still live on RTC before a %s send mints the next one on WS',
        async (leg) => {
            const session = createTrackSession();
            const first = session.send('rtc-1');
            await waitForLeg(first);

            const second = session.send('ws-2', { leg });
            await waitForLeg(second);
            await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));

            expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
            expect(session.rtcHandedOver).toEqual([first.msgId]);
            expect(first.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
            expect(toServerOutcome(session).statuses).toEqual(['entered:1', 'in-order:2']);
        }
    );

    it('lets a plain WS send wait for a lower RTC admission of its track, then hands that leg over first', async () => {
        const session = createTrackSession();
        const release = session.holdRtcAdmissions();
        const first = session.send('rtc-1');
        const second = session.send('ws-2', { leg: 'ws' });
        await settleTurns();
        expect(session.wsAdmissions).toEqual([]);

        release();
        await Promise.all([first, second].map(waitForLeg));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
    });

    it('lets go of a lower leg it cannot judge when a WS send mints the next sequence with no clock reading', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        session.setClockReading(false);
        const second = session.send('ws-2', { leg: 'ws', withDeadline: false });
        await waitForLeg(second);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(1));
        session.setClockReading(true);
        session.settle(toNotYetInSyncExhausted(first));
        await settleTurns();

        // Released, the lower leg stays RTC's to its own end: it never reaches WS behind the sequence above it.
        expect(toAdmittedSeqs(session)).toEqual(['send:2']);
        expect(session.rtcHandedOver).toEqual([]);
        expect(first.lifecycle().evidence.carrierFallback).toBeUndefined();
    });

    it('takes a leg already handing over even with no clock reading, and fails its WS admission', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);
        const release = session.holdRtcAdmissions();
        // Its own admission reads no clock either, so it fails; it only holds the track meanwhile.
        session.send('rtc-2');
        const third = session.send('ws-3', { leg: 'ws', withDeadline: false });
        await settleTurns();
        session.settle(toNotYetInSyncExhausted(first));

        session.setClockReading(false);
        release();
        await waitForLeg(third);
        await settleTurns();

        // Its RTC owner gave it up, so the WS first admission takes it rather than let it go, and the WS admission,
        // which cannot judge its deadline, fails: it never reaches WS behind the sequence above it.
        expect(toAdmittedSeqs(session)).toEqual(['send:3']);
        expect(session.rtcHandedOver).toEqual([first.msgId]);
        expect(first.lifecycle()).toMatchObject({
            state: 'failed',
            evidence: { carrierFallback: { reason: 'not-yet-in-sync-exhausted' } }
        });
    });

    it('keeps a hand-over that held its track past the bound off WS once a later send minted there, and fails its leg', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);
        const release = session.holdRtcHandOvers();
        session.settle(toNotYetInSyncExhausted(first));
        await vi.waitFor(() => expect(session.rtcHandedOver).toEqual([first.msgId]));
        const second = session.send('ws-2', { leg: 'ws' });
        await settleTurns();
        expect(session.wsAdmissions).toEqual([]);

        await session.trackTimers.advance(10_500);
        await waitForLeg(second);
        release();
        await vi.waitFor(() => expect(first.lifecycle().state).not.toBe('submitted'));
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['send:2']);
        expect(first.lifecycle()).toMatchObject({ state: 'failed', evidence: { carrierFallback: { to: 'ws' } } });
    });

    it('keeps a fallback send whose RTC admission held its track past the bound off WS, and fails it', async () => {
        const session = createTrackSession();
        const release = session.holdRtcAdmissions();
        const first = session.send('fallback-1', REFUSED_ON_RTC);
        await settleTurns();
        const second = session.send('ws-2', { leg: 'ws' });

        await session.trackTimers.advance(10_500);
        await waitForLeg(second);
        release();
        await waitForLeg(first);
        await settleTurns();

        expect(toAdmittedSeqs(session)).toEqual(['send:1']);
        expect(first.lifecycle().state).toBe('failed');
    });

    it.each(['ws', 'rtc'] as const)(
        'settles a %s send the origin refuses at once while a hand-over holds its track, and mints nothing for it (A7)',
        async (leg) => {
            const session = createTrackSession();
            const first = session.send('rtc-1');
            await waitForLeg(first);
            const release = session.holdRtcHandOvers();
            session.settle(toNotYetInSyncExhausted(first));
            await vi.waitFor(() => expect(session.rtcHandedOver).toEqual([first.msgId]));

            session.setPublishGrant(false);
            const refused = session.send('refused-2', { leg });
            // No leg to take and no turn to wait for: it settles while the track is still held.
            await waitForLeg(refused);
            expect(refused.lifecycle()).toMatchObject({ state: 'rejected' });
            expect(refused.lifecycle().evidence.carrierFallback).toBeUndefined();

            session.setPublishGrant(true);
            const third = session.send('ws-3', { leg: 'ws' });
            release();
            await waitForLeg(third);
            await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));
            await settleTurns();

            expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
            expect(toServerOutcome(session).statuses).toEqual(['entered:1', 'in-order:2']);
        }
    );

    it('ends a handed-over leg the origin then refuses alone, and the WS server waits on no gap for it (A7)', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        const second = session.send('rtc-2');
        await Promise.all([first, second].map(waitForLeg));

        session.setPublishGrant(false);
        session.settle(toNotYetInSyncExhausted(first));
        await vi.waitFor(() => expect(first.lifecycle().state).toBe('rejected'));
        session.setPublishGrant(true);
        const third = session.send('ws-3', { leg: 'ws' });
        await waitForLeg(third);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));
        await settleTurns();

        // Its WS leg admitted nothing, so no WS sequence below 2 is one the server may still wait for.
        expect(toAdmittedSeqs(session)).toEqual(['hand-over:2', 'send:3']);
        expect(session.wsAdmissions.map(({ message }) => message.ordering?.carrierPriorSeq)).toEqual([0, 2]);
        expect(session.rtcHandedOver).toEqual([first.msgId, second.msgId]);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
        expect(toServerOutcome(session).statuses).toEqual(['entered:2', 'in-order:3']);
    });
});

/** Lets every queued task of the session run to its next wait. */
async function settleTurns(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the page\'s bound on its room tracks never judges a hand-over', () => {
    it('hands over a leg whose track lapsed while another track holds the one place, and refuses a fresh send there', async () => {
        // A short hold: the session's later work reads the same server clock, which the case moves only past it.
        const roomTrackHoldMs = 20;
        const ledger = new ALOrderedTrackRate({
            limits: { ...UNREACHED_ORDERED_TRACK_RATE, roomTracks: 1 },
            roomTrackHoldMs,
            heldRoomTracks: new LatestRepository<string, true>({ evictsPerWindow: 0 })
        });
        let nowMs = Date.now();
        const session = createTrackSession(ledger, () => nowMs);
        const first = session.send('rtc-1', { withDeadline: false });
        await waitForLeg(first);
        nowMs += roomTrackHoldMs;
        expect(
            ledger.charge({
                msgId: 'other-track',
                trackKey: 'rate:other',
                nowMs,
                roomTrack: { trackKey: 'other:a:0', expiresAtMs: nowMs + 60 * 60_000 }
            }).right
        ).toBe('spent');

        session.settle(toNotYetInSyncExhausted(first));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(1));
        const fresh = session.send('rtc-2', { withDeadline: false });

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1']);
        expect((await fresh.wait()).lifecycle).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'capacity', limit: 'room-tracks' }, attempts: [] }
        });
    });
});

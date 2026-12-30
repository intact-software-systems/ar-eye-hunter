import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundControlAdmissionResult, ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RtcGrantedTopicReader } from '@shared/multicast/publication/rtc-granted-topic-reader.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    signRoomNackPayload,
    toOriginSnapshotAfterLeave,
    useFakeClock,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

type Receipt = 'receiptless' | 'receipted';
type Strategy = 'rtc' | 'rtc-with-ws-fallback';

interface LeftSenderFixture {
    readonly origin: RtcOriginOverlayFixture;
    /** The envelopes handed to the WS leg; the WS server, which would fence them, is not part of this fixture. */
    readonly wsAdmissions: ALMessage[];
    send(message: ALMessage, strategy: Strategy): RallarMessageHandle;
    /** Runs `run` once, right after the RTC leg's next admission resolves and before anything is submitted. */
    afterLegAdmitted(run: () => void): void;
}

type RoomSendOptions = NonNullable<Parameters<typeof newALMulticastMessage>[0]['options']>;

const TTL_MS = 5_000;
const NO_GRANTED_TOPICS: RtcGrantedTopicReader = { isGrantedTopic: () => false };
const EVERY_TOPIC_GRANTED: RtcGrantedTopicReader = { isGrantedTopic: () => true };
const KIND_SENDS = {
    'group-leader': { options: { ack: 'group-leader' }, grantedTopics: NO_GRANTED_TOPICS },
    ordered: { options: { orderingKey: 'ordered' }, grantedTopics: NO_GRANTED_TOPICS },
    exclusive: { options: { ownership: 'exclusive' }, grantedTopics: NO_GRANTED_TOPICS },
    'checkpoint-sequenced': {
        options: { orderingKey: 'ordered', qos: { durability: { algo: 'local-checkpoint' } } },
        grantedTopics: NO_GRANTED_TOPICS
    },
    granted: { options: {}, grantedTopics: EVERY_TOPIC_GRANTED }
} as const satisfies Record<string, { readonly options: RoomSendOptions; readonly grantedTopics: RtcGrantedTopicReader; }>;
const STRATEGIES = ['rtc', 'rtc-with-ws-fallback'] as const satisfies readonly Strategy[];
const RECEIPTS = ['receiptless', 'receipted'] as const satisfies readonly Receipt[];
const SENDS = RECEIPTS.flatMap((receipt) => STRATEGIES.map((strategy) => [receipt, strategy] as const));

/**
 * T6: what the RTC origin of a room send states when its sender `a` has left the room. The page's room cache decides
 * which of two paths the send takes: the room as the page read it from its own leave's answer, or the room as it held
 * it before (D1104).
 */
describe('a left member\'s room send at its RTC origin (T6)', () => {
    useFakeClock();

    /**
     * The room snapshot holds `a`'s own member `left` and no live session of it, so the origin's room authority refuses
     * its own send at its first admission: `rejected`, `unauthorized`, before anything goes out. The refusal is the
     * origin's own, so neither strategy hands the send to WS.
     */
    it.each(SENDS)(
        'refuses a %s send under %s once the page read its own leave: rejected unauthorized before anything goes out',
        async (receipt, strategy) => {
            const fixture = createLeftSenderFixture(toLeftRoom());
            const message = createRoomSend(`after-leave-${receipt}-${strategy}`, receipt);

            const handle = fixture.send(message, strategy);
            await vi.advanceTimersByTimeAsync(0);

            expect(handle.lifecycle()).toMatchObject({
                state: 'rejected',
                evidence: { attempts: [], failure: { kind: 'refused', reason: 'unauthorized' } }
            });
            expect(await fixture.origin.resources.workQueue.getAllKeys()).toEqual([]);

            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle().state).toBe('rejected');
            expect(fixture.origin.settlements).toEqual([]);
            expect(fixture.wsAdmissions).toEqual([]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /**
     * A peer-addressed send that names the room is a room send too, the only RTC unicast the facade builds. The origin
     * reads the same refusal before it plans the direct hop to `b`.
     */
    it.each(SENDS)(
        'refuses a %s room-scoped unicast under %s once the page read its own leave: rejected unauthorized',
        async (receipt, strategy) => {
            const fixture = createLeftSenderFixture(toLeftRoom());
            const message = createRoomUnicast(`unicast-after-leave-${receipt}-${strategy}`, receipt);

            const handle = fixture.send(message, strategy);
            await vi.advanceTimersByTimeAsync(0);

            expect(handle.lifecycle()).toMatchObject({
                state: 'rejected',
                evidence: { attempts: [], failure: { kind: 'refused', reason: 'unauthorized' } }
            });
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle().state).toBe('rejected');
            expect(fixture.wsAdmissions).toEqual([]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /**
     * Before the page reads its leave it still names `a` a live member, so the send goes to `b` and `c`. Both have read
     * the leave and NACK it `membership-fenced`. A send that asked no receipt owes them no answer: the origin refuses
     * both NACKs and its handle keeps reading `transport-accepted` past the deadline, under either strategy.
     */
    it.each(STRATEGIES)(
        'keeps a receiptless send transport-accepted under %s when every receiver fences it before the page read its leave',
        async (strategy) => {
            const fixture = createLeftSenderFixture(createOriginSnapshot(['a', 'b', 'c'], 4));
            const message = createRoomSend(`before-leave-receiptless-${strategy}`, 'receiptless');
            const handle = fixture.send(message, strategy);
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            await vi.advanceTimersByTimeAsync(0);

            const answers = await fenceAtEveryReceiver(fixture, message);
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(answers).toEqual([
                { kind: 'rejected', reason: 'AL repair sender has no retained outbound obligation' },
                { kind: 'rejected', reason: 'AL repair sender has no retained outbound obligation' }
            ]);
            expect(handle.lifecycle().state).toBe('transport-accepted');
            expect(fixture.wsAdmissions).toEqual([]);
        }
    );

    /**
     * A send that asked a receipt reads both fences as the end of its receipt, `receipt-exhausted` with cause
     * `hop-refused`. Under `rtc` that ends the handle `failed`. Under the fallback strategy the same settlement hands
     * the send to WS, once, where the trusted server fences it as the `ws` cell of `left-sender-send` shows.
     */
    it.each(STRATEGIES)(
        'ends a receipted send\'s receipt hop-refused under %s when every receiver fences it before the page read its leave',
        async (strategy) => {
            const fixture = createLeftSenderFixture(createOriginSnapshot(['a', 'b', 'c'], 4));
            const message = createRoomSend(`before-leave-receipted-${strategy}`, 'receipted');
            const handle = fixture.send(message, strategy);
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            await vi.advanceTimersByTimeAsync(0);

            expect(await fenceAtEveryReceiver(fixture, message)).toEqual([{ kind: 'committed' }, { kind: 'committed' }]);
            await vi.advanceTimersByTimeAsync(0);

            expect(fixture.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
                expect.objectContaining({
                    cause: 'hop-refused',
                    refusals: [{ peerId: 'b', reason: 'membership-fenced' }, { peerId: 'c', reason: 'membership-fenced' }]
                })
            ]);
            if (strategy === 'rtc') {
                expect(handle.lifecycle()).toMatchObject({
                    state: 'failed',
                    evidence: { failure: { kind: 'receipt-exhausted', cause: 'hop-refused' } }
                });
                expect(fixture.wsAdmissions).toEqual([]);
            }
            else {
                expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
            }
        }
    );
});

/**
 * T6: what a left member's room send ends as at its RTC origin where the origin's own refusal does not reach it: the
 * send was held, sent or handed to WS before the page read its leave, or an earlier origin refusal answers it first.
 */
describe('a left member\'s room send the origin\'s own refusal does not reach (T6)', () => {
    // Advancing fake time cannot complete a WebCrypto signature. Wait for admission on signed sends.
    useFakeClock();

    /**
     * Held in a carrier gap before the leave, the send is dequeued after it. Its dispatch authority reads `rejected`,
     * but the dequeued plan drops `unauthorized` and completes the row with no settlement: nothing goes out, and the
     * handle ends `expired`, not `rejected`, a 1.0 limit as ruled on 2026-12-11 (D1104).
     */
    it.each(RECEIPTS)(
        'never sends a %s send held under rtc before the page read its leave, and ends it expired rather than rejected',
        async (receipt) => {
            const before = createOriginSnapshot(['a', 'b', 'c'], 4);
            const fixture = createLeftSenderFixture(before);
            fixture.origin.overlays.delete('room');
            const handle = fixture.send(createRoomSend(`held-${receipt}`, receipt), 'rtc');
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            await vi.advanceTimersByTimeAsync(100);
            expect(handle.lifecycle().state).toBe('accepted');
            const settledBeforeLeave = fixture.origin.settlements.length;

            fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a'));
            fixture.origin.overlays.accept('room', createOriginOverlay(['b', 'c']));
            await vi.advanceTimersByTimeAsync(1_000);

            expect(handle.lifecycle().state).toBe('accepted');
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle()).toMatchObject({ state: 'expired', evidence: { failure: { kind: 'expired' } } });
            expect(fixture.origin.settlements.slice(settledBeforeLeave)).toEqual([]);
            expect(fixture.wsAdmissions).toEqual([]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /** Under the fallback strategy a carrier gap before the leave hands the send to WS at once. */
    it.each(RECEIPTS)(
        'hands a %s send to WS in a carrier gap before the page read its leave, and sends nothing over RTC after it',
        async (receipt) => {
            const before = createOriginSnapshot(['a', 'b', 'c'], 4);
            const fixture = createLeftSenderFixture(before);
            fixture.origin.overlays.delete('room');
            const message = createRoomSend(`handed-${receipt}`, receipt);
            fixture.send(message, 'rtc-with-ws-fallback');
            await vi.advanceTimersByTimeAsync(100);

            fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a'));
            fixture.origin.overlays.accept('room', createOriginOverlay(['b', 'c']));
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /** A receipted send already sent before the leave owes its receivers' answer; with none, it expires. */
    it('keeps a receipted send sent before the page read its leave transport-accepted, and ends it expired', async () => {
        const before = createOriginSnapshot(['a', 'b', 'c'], 4);
        const fixture = createLeftSenderFixture(before);
        const handle = fixture.send(createRoomSend('sent-before-leave', 'receipted'), 'rtc');
        await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        await vi.advanceTimersByTimeAsync(0);

        fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a'));
        await vi.advanceTimersByTimeAsync(2_000);
        expect(handle.lifecycle().state).toBe('transport-accepted');

        await vi.advanceTimersByTimeAsync(TTL_MS);
        expect(handle.lifecycle()).toMatchObject({ state: 'expired', evidence: { failure: { kind: 'expired' } } });
    });

    /**
     * The origin froze the send's audience before the page read its leave and signs it after: the room no longer names
     * the page's key, so the signature fails `key-not-registered`, which drops the send `unsupported`. The leave lands
     * ten microtask turns after the send, inside that window. Under `rtc` that is the verdict, a 1.0 limit stated under
     * the 2026-12-11 ruling (D1104).
     */
    it.each(RECEIPTS)(
        'refuses a %s send under rtc unsupported when the page reads its leave between the freeze and the signature',
        async (receipt) => {
            const before = createOriginSnapshot(['a', 'b', 'c'], 4);
            const fixture = createLeftSenderFixture(before);
            const handle = fixture.send(createRoomSend(`signed-after-leave-${receipt}`, receipt), 'rtc');
            await yieldTurns(10);

            fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a'));
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle()).toMatchObject({
                state: 'rejected',
                evidence: {
                    attempts: [],
                    failure: { kind: 'refused', reason: 'unsupported' },
                    reason: expect.stringContaining('key-not-registered')
                }
            });
            expect(fixture.wsAdmissions).toEqual([]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /**
     * Under the fallback strategy the same `unsupported` refusal hands the send to WS, which this fixture admits and
     * never answers, so the handle expires at its deadline.
     */
    it.each(RECEIPTS)(
        'hands a %s send to WS under rtc-with-ws-fallback when the page reads its leave between the freeze and the signature',
        async (receipt) => {
            const before = createOriginSnapshot(['a', 'b', 'c'], 4);
            const fixture = createLeftSenderFixture(before);
            const message = createRoomSend(`signed-after-leave-fallback-${receipt}`, receipt);
            const handle = fixture.send(message, 'rtc-with-ws-fallback');
            await yieldTurns(10);

            fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a'));
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
            expect(handle.lifecycle()).toMatchObject({ state: 'expired', evidence: { failure: { kind: 'expired' } } });
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /**
     * A send the origin admitted before the page read its leave, but has not yet submitted, meets the refusal at send
     * time: its attempts end `no-targets` and the handle `failed`, not `rejected`, a 1.0 limit as ruled on 2026-12-11
     * (D1104).
     */
    it.each(SENDS)(
        'fails a %s send under %s admitted before the page read its leave and submitted after it: attempt-failed no-targets',
        async (receipt, strategy) => {
            const before = createOriginSnapshot(['a', 'b', 'c'], 4);
            const fixture = createLeftSenderFixture(before);
            fixture.afterLegAdmitted(() => fixture.origin.groups.accept('room', toOriginSnapshotAfterLeave(before, 'a')));
            const handle = fixture.send(createRoomSend(`admitted-${receipt}-${strategy}`, receipt), strategy);
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle()).toMatchObject({
                state: 'failed',
                evidence: { failure: { kind: 'attempt-failed', outcome: 'no-targets' } }
            });
            expect(fixture.wsAdmissions).toEqual([]);
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );

    /**
     * The origin's carriage refusals run before its room authority. A `group-leader` send and an ordered send pass them
     * and meet the departure refusal under either strategy. An exclusive send, a `local-checkpoint` send that asks for a
     * sequence, and a send on a granted topic (the left page's key is gone from the room) are refused `unsupported`
     * first, which under `rtc` is the verdict.
     */
    it.each(
        [
            ['group-leader', 'rtc', 'unauthorized'],
            ['group-leader', 'rtc-with-ws-fallback', 'unauthorized'],
            ['ordered', 'rtc', 'unauthorized'],
            ['ordered', 'rtc-with-ws-fallback', 'unauthorized'],
            ['exclusive', 'rtc', 'unsupported'],
            ['checkpoint-sequenced', 'rtc', 'unsupported'],
            ['granted', 'rtc', 'unsupported']
        ] as const
    )('refuses a left page\'s %s room send under %s: rejected %s before anything goes out', async (kind, strategy, reason) => {
        const fixture = createLeftSenderFixture(toLeftRoom(), KIND_SENDS[kind].grantedTopics);
        const handle = fixture.send(createRoomSendWith(`${kind}-${strategy}`, KIND_SENDS[kind].options), strategy);
        await vi.advanceTimersByTimeAsync(0);

        expect(handle.lifecycle()).toMatchObject({ state: 'rejected', evidence: { failure: { kind: 'refused', reason } } });
        expect(fixture.wsAdmissions).toEqual([]);
        expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
    });

    /**
     * Under the fallback strategy the same `unsupported` refusal hands the send to WS, which this fixture admits; the
     * WS server, which would fence it, is not part of the fixture.
     */
    it.each(['exclusive', 'checkpoint-sequenced', 'granted'] as const)(
        'hands a left page\'s %s room send to WS under rtc-with-ws-fallback after RTC refuses it unsupported',
        async (kind) => {
            const fixture = createLeftSenderFixture(toLeftRoom(), KIND_SENDS[kind].grantedTopics);
            const message = createRoomSendWith(`${kind}-fallback`, KIND_SENDS[kind].options);
            const handle = fixture.send(message, 'rtc-with-ws-fallback');
            await vi.advanceTimersByTimeAsync(0);

            expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
            expect(handle.lifecycle().state).toBe('queued');
            expect([...fixture.origin.channels.b!.sent, ...fixture.origin.channels.c!.sent]).toEqual([]);
        }
    );
});

/** Each receiver's own signed `membership-fenced` NACK of `message`, admitted at the origin in turn. */
async function fenceAtEveryReceiver(
    fixture: LeftSenderFixture,
    message: ALMessage
): Promise<readonly ALOutboundControlAdmissionResult[]> {
    const answers: ALOutboundControlAdmissionResult[] = [];
    for (const peerId of ['b', 'c']) {
        const payload = await signRoomNackPayload(toTestALNackPayload({
            msgId: message.id.msgId,
            fromPeerId: peerId,
            toPeerId: 'a',
            reason: 'membership-fenced',
            observedAtEpochMs: Date.now()
        }));
        answers.push(
            await fixture.origin.manager.acceptControlMessage(newALNackControlMessage(
                { v: 4, msgId: `nack-fenced-${peerId}`, senderId: peerId, ts: Date.now(), traceId: 'trace-left-sender' },
                payload
            ))
        );
    }
    return answers;
}

/**
 * The real browser dispatch over the real RTC origin `a`, whose settlements reach the handle through the session's
 * delivery feed as a browser session's do. The WS leg records what it is handed and admits it.
 */
function createLeftSenderFixture(
    snapshot: GroupSnapshot,
    grantedTopics: RtcGrantedTopicReader = NO_GRANTED_TOPICS
): LeftSenderFixture {
    const feed = new BrowserDeliverySettlements();
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: ['b', 'c'],
        grantedTopics,
        onSettlement: (settlement) => feed.capture()?.settlements.rtc(settlement)
    });

    const wsAdmissions: ALMessage[] = [];
    const legAdmitted: Array<() => void> = [];
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => {
                    const admitted = await origin.manager.enqueueLegIfAbsent(message, carrierGap);
                    legAdmitted.splice(0).forEach((run) => run());
                    return admitted;
                },
                handOverOutbox: async (msgId) => await origin.manager.handOver(msgId)
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message): Promise<ALOutboundEnqueueResult> => {
                    wsAdmissions.push(message);
                    return {
                        verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
                        message,
                        entries: [],
                        trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                    };
                }
            }
        }
    });

    return {
        origin,
        wsAdmissions,
        afterLegAdmitted: (run) => legAdmitted.push(run),
        send: createRoomSender(context, feed)
    };
}

function createRoomSender(context: ApiMiddleware, feed: BrowserDeliverySettlements): LeftSenderFixture['send'] {
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => [],
        readPublicationPermissions: () => undefined
    });

    return (message, strategy) => {
        const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        dispatch.send({
            requestedConfiguration: undefined,
            rtcCapture: { status: 'unavailable', reason: 'absent' },
            context,
            carrier: 'rtc',
            message,
            canFallback: strategy === 'rtc-with-ws-fallback',
            purpose: undefined,
            admittedCopy: false,
            payloadIssues: [],
            access: 'members',
            onStorageUnavailable: 'refuse',
            publication: undefined
        });
        return handle;
    };
}

/** Lets `count` microtask turns pass without moving the fake clock. */
async function yieldTurns(count: number): Promise<void> {
    for (let turn = 0; turn < count; turn += 1) {
        await Promise.resolve();
    }
}

/** The room after `a` left, as the page reads it from its own leave's answer. */
function toLeftRoom(): GroupSnapshot {
    return toOriginSnapshotAfterLeave(createOriginSnapshot(['a', 'b', 'c'], 4), 'a');
}

/** A durable room send from `a`, as the `fenced-rejection` cell sends it: `receiver` when receipted, else `none`. */
function createRoomSend(resourceId: string, receipt: Receipt): ALMessage {
    return createRoomSendWith(resourceId, { ack: receipt === 'receipted' ? 'receiver' : 'none' });
}

/** A durable at-least-once room send from `a` with `options` over its defaults. */
function createRoomSendWith(resourceId: string, options: RoomSendOptions): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.command', resourceId, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'room.command.v1',
        resource: { action: 'ready' },
        options: {
            reliability: 'at-least-once',
            ack: 'none',
            ttlMs: TTL_MS,
            qos: { durability: { algo: 'local-outbox' } },
            ...options
        }
    });
}

/** A durable peer-addressed send from `a` to `b` that names the room, as the facade's room unicast builds it. */
function createRoomUnicast(resourceId: string, receipt: Receipt): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        toPeerId: 'b',
        route: { topicId: 'room.command', resourceId, contextId: 'room' },
        typeId: 'room.command.v1',
        resource: { action: 'ready' },
        options: {
            groupRef: ORIGIN_ROOM,
            reliability: 'at-least-once',
            ack: receipt === 'receipted' ? 'receiver' : 'none',
            ttlMs: TTL_MS,
            qos: { durability: { algo: 'local-outbox' } }
        }
    });
}

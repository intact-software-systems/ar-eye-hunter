import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundControlAdmissionResult, ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { describe, expect, it, vi } from 'vitest';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import {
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
}

const TTL_MS = 5_000;
const STRATEGIES = ['rtc', 'rtc-with-ws-fallback'] as const satisfies readonly Strategy[];
const SENDS = (['receiptless', 'receipted'] as const).flatMap((receipt) => STRATEGIES.map((strategy) => [receipt, strategy] as const));

/**
 * T6 step 1: what the RTC origin of a room send states when its sender `a` has left the room. These pin `main` as it
 * is; none states the end T6 asks for. The page's room cache decides which of two paths the send takes: the room as the
 * page read it after its own leave, or the room as it held it before.
 */
describe('a left member\'s room send at its RTC origin (T6 characterisation)', () => {
    useFakeClock();

    /**
     * The room snapshot holds no live session of `a` (an authoritative snapshot lists live sessions of active members
     * only), so the origin's room authority answers `pending` and the plan drops `not-yet-in-sync`. The `deferred`
     * verdict retains nothing: no retained admission asks the authority again, no attempt starts, and neither strategy
     * hands the send to WS. Only the handle's own deadline ends it.
     */
    it.each(SENDS)(
        'holds a %s send pending-authority under %s once the page read its own leave, and ends it expired at the deadline',
        async (receipt, strategy) => {
            const fixture = createLeftSenderFixture(toOriginSnapshotAfterLeave(createOriginSnapshot(['a', 'b', 'c'], 4), 'a'));
            const message = createRoomSend(`after-leave-${receipt}-${strategy}`, receipt);

            const handle = fixture.send(message, strategy);
            await vi.advanceTimersByTimeAsync(0);

            expect(handle.lifecycle()).toMatchObject({ state: 'pending-authority', evidence: { attempts: [] } });
            expect(await fixture.origin.resources.workQueue.getAllKeys()).toEqual([]);

            await vi.advanceTimersByTimeAsync(TTL_MS);

            expect(handle.lifecycle()).toMatchObject({
                state: 'expired',
                evidence: {
                    attempts: [],
                    failure: { kind: 'expired' },
                    reason: 'The deadline elapsed before a terminal settlement.'
                }
            });
            expect(fixture.origin.settlements).toEqual([]);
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
     * the send to WS, once: the third `unproven` proof of `left-sender-send` holds on `main` up to the WS admission.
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
function createLeftSenderFixture(snapshot: GroupSnapshot): LeftSenderFixture {
    const feed = new BrowserDeliverySettlements();
    const origin = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: ['b', 'c'],
        onSettlement: (settlement) => feed.capture()?.settlements.rtc(settlement)
    });
    const wsAdmissions: ALMessage[] = [];
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => await origin.manager.enqueueLegIfAbsent(message, carrierGap),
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
        readPublicationPermissions: () => undefined
    });
    return {
        origin,
        wsAdmissions,
        send: (message, strategy) => {
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context,
                carrier: 'rtc',
                message,
                canFallback: strategy === 'rtc-with-ws-fallback',
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            return handle;
        }
    };
}

/** A durable room send from `a`, as the `fenced-rejection` cell sends it: `receiver` when receipted, else `none`. */
function createRoomSend(resourceId: string, receipt: Receipt): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.command', resourceId, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'room.command.v1',
        resource: { action: 'ready' },
        options: {
            reliability: 'at-least-once',
            ack: receipt === 'receipted' ? 'receiver' : 'none',
            ttlMs: TTL_MS,
            qos: { durability: { algo: 'local-outbox' } }
        }
    });
}

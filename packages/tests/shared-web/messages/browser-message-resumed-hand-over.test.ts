import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type {
    ALOutboundEnqueueResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const TRACE_ID = 'trace-browser-message-resumed-hand-over';

/** One WS admission the resumed send's hand-over made. */
interface WsAdmission {
    readonly entry: 'send' | 'hand-over';
    readonly message: ALMessage;
}

interface ResumedFixture {
    /** The stored envelope of the resumed RTC leg, frozen to its audience as its admission before the reload left it. */
    readonly envelope: ALMessage;
    readonly wsAdmissions: WsAdmission[];
    readonly handedOver: string[];
    readonly diagnostics: ALOutboundRuntimeDiagnosticsEvent[];
    readonly dispatch: BrowserRallarMessageDispatch;
    readonly deliveries: BrowserRallarDeliveryRegistry;
    readonly context: ReturnType<typeof createDefaultApiMiddlewareTestDouble>;
    settle(settlement: ALDeliverySettlement): void;
}

/** How the RTC owner hands the page its resumed sends: by default the one stored envelope. */
type ResumedFallbackWatch = (watch: (resumed: readonly ALMessage[]) => void) => Promise<void>;

/**
 * The production dispatch, registry and session owner of the page a reload brought back, over carrier doubles: its
 * RTC owner resumed one stored send with a WS fallback, and WS admits what it is handed.
 */
function createResumedFixture(watchResumedFallbacks?: ResumedFallbackWatch): ResumedFixture {
    const envelope = toALFrozenMulticastMessage(createRoomCommand(), { recipientPeerIds: ['peer-1'], snapshotVersion: 4 });
    const wsAdmissions: WsAdmission[] = [];
    const handedOver: string[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const admitOnWs = async (message: ALMessage, entry: WsAdmission['entry']): Promise<ALOutboundEnqueueResult> => {
        wsAdmissions.push({ entry, message });
        return {
            verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        };
    };
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: {
            outboundDiagnostics: (event) => diagnostics.push(event),
            rtcRxStreamer: {
                watchResumedFallbacks: watchResumedFallbacks ?? (async (watch) => watch([envelope])),
                handOverOutbox: async (msgId) => {
                    handedOver.push(msgId);
                }
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => admitOnWs(message, 'send'),
                enqueueHandedOverIfAbsent: (message) => admitOnWs(message, 'hand-over')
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
        readPublicationPermissions: () => undefined
    });
    return {
        envelope,
        wsAdmissions,
        handedOver,
        diagnostics,
        dispatch,
        deliveries,
        context,
        settle: (settlement) => epoch.settlements[settlement.carrier](settlement)
    };
}

function createRoomCommand(): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.command', resourceId: crypto.randomUUID(), contextId: 'room-1' },
            groupRef: ROOM,
            typeId: 'room.command.v1',
            resource: { action: 'ready' },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 30_000, traceId: TRACE_ID }
        }
    );
}

function toNotReady(msgId: string, attemptId: string): ALDeliverySettlement {
    return {
        kind: 'attempt-settled',
        msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        attemptId,
        outcome: 'not-ready',
        submissionAttempted: false,
        detail: 'The RTC frame was dropped.',
        willRetry: true,
        traceId: TRACE_ID
    };
}

function toCompleteReceipt(msgId: string, carrier: ALDeliveryCarrier): ALDeliverySettlement {
    return {
        kind: 'acknowledgement',
        msgId,
        carrier,
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: [],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: ['peer-1'],
        confirmedRecipientPeerIds: ['peer-1'],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: true,
        traceId: TRACE_ID
    };
}

/** The resumed leg's three consecutive `not-ready` attempts: a declared hand-over trigger (D56). */
async function settleNotReadyThrice(fixture: ResumedFixture): Promise<void> {
    for (const attemptId of ['send-a', 'send-b', 'send-c']) {
        fixture.settle(toNotReady(fixture.envelope.id.msgId, attemptId));
    }
    await vi.waitFor(() => expect(fixture.wsAdmissions).toHaveLength(1));
}

function toResumedOutcomes(fixture: ResumedFixture): readonly ALOutboundRuntimeDiagnosticsEvent[] {
    return fixture.diagnostics.filter((event) => event.kind === 'resumed-send-outcome');
}

describe('an RTC send a reload resumed with a WS fallback (P4)', () => {
    it('hands the resumed leg to WS on its third not-ready attempt, re-admitting the stored envelope', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await settleNotReadyThrice(fixture);

        expect(fixture.handedOver).toEqual([fixture.envelope.id.msgId]);
        // The msgId, the frozen audience and the deadline the stored envelope carries travel to WS unchanged.
        expect(fixture.wsAdmissions).toEqual([{ entry: 'hand-over', message: fixture.envelope }]);
    });

    it('states the resumed send acknowledged in a diagnostic once WS confirms its recipient', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);
        await settleNotReadyThrice(fixture);

        fixture.settle(toCompleteReceipt(fixture.envelope.id.msgId, 'ws'));

        await vi.waitFor(() => expect(toResumedOutcomes(fixture)).toHaveLength(1));
        expect(toResumedOutcomes(fixture)).toEqual([
            expect.objectContaining({
                kind: 'resumed-send-outcome',
                msgId: fixture.envelope.id.msgId,
                state: 'acknowledged',
                traceId: TRACE_ID
            })
        ]);
    });

    it('leaves a send this page already observes to its own handle and watch', async () => {
        const fixture = createResumedFixture();
        const handle = fixture.deliveries.open({ message: fixture.envelope, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        await fixture.dispatch.watchResumedLegs(fixture.context);

        for (const attemptId of ['send-a', 'send-b', 'send-c']) {
            fixture.settle(toNotReady(fixture.envelope.id.msgId, attemptId));
        }
        fixture.settle(toCompleteReceipt(fixture.envelope.id.msgId, 'rtc'));

        expect(handle.lifecycle().state).toBe('acknowledged');
        expect(fixture.handedOver).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(toResumedOutcomes(fixture)).toEqual([]);
    });

    it('states the resumed send unobservable once the page releases every observation', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        fixture.deliveries.releaseAll();

        await vi.waitFor(() => expect(toResumedOutcomes(fixture)).toHaveLength(1));
        expect(toResumedOutcomes(fixture)).toEqual([
            expect.objectContaining({ msgId: fixture.envelope.id.msgId, state: 'unobservable' })
        ]);
        expect(fixture.wsAdmissions).toEqual([]);
    });

    it('watches a resumed send once when a later connect lists it again', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await fixture.dispatch.watchResumedLegs(fixture.context);
        await settleNotReadyThrice(fixture);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(fixture.deliveries.size()).toBe(1);
        expect(fixture.handedOver).toEqual([fixture.envelope.id.msgId]);
        expect(fixture.wsAdmissions).toHaveLength(1);
    });

    it('reports a read that fails and watches nothing', async () => {
        const failure = new Error('A stored row is invalid.');
        const fixture = createResumedFixture(async () => await Promise.reject(failure));
        const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        await fixture.dispatch.watchResumedLegs(fixture.context);

        expect(reported).toHaveBeenCalledWith(expect.stringContaining('resumed RTC sends'), failure);
        expect(fixture.deliveries.size()).toBe(0);
        reported.mockRestore();
    });
});

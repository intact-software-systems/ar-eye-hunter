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
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type {
    ALOutboundEnqueueResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { expect, vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
export const TRACE_ID = 'trace-browser-message-resumed-hand-over';

/** One WS admission the resumed send's hand-over made. */
export interface WsAdmission {
    readonly entry: 'send' | 'hand-over';
    readonly message: ALMessage;
}

export interface ResumedFixture {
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
export type ResumedFallbackWatch = (watch: (resumed: readonly ALMessage[]) => void) => Promise<void>;

/** What the page a reload brought back resumed; each part is a double unless a test names its own. */
export interface ResumedFixtureInput {
    /** The resumed send; by default a room command frozen to `peer-1`. */
    readonly envelope?: ALMessage;
    /** By default hands the watcher the one envelope. */
    readonly watchResumedFallbacks?: ResumedFallbackWatch;
    /** Runs after the fixture records each hand-over; by default nothing. */
    readonly handOverOutbox?: (msgId: string) => Promise<void>;
    /** The session's ordered-track ledger; by default one at the shipped figures. */
    readonly orderedTrackRate?: ALOrderedTrackRate;
}

/**
 * The production dispatch, registry and session owner of the page a reload brought back, over carrier doubles: its
 * RTC owner resumed one stored send with a WS fallback, and WS admits what it is handed.
 */
export function createResumedFixture(input: ResumedFixtureInput = {}): ResumedFixture {
    const envelope = input.envelope ?? toALFrozenMulticastMessage(createRoomCommand(), {
        recipientPeerIds: ['peer-1'],
        snapshotVersion: 4
    });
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
            ...(input.orderedTrackRate === undefined ? {} : { orderedTrackRate: input.orderedTrackRate }),
            rtcRxStreamer: {
                watchResumedFallbacks: input.watchResumedFallbacks ?? (async (watch) => watch([envelope])),
                handOverOutbox: async (msgId) => {
                    handedOver.push(msgId);
                    await input.handOverOutbox?.(msgId);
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

/** A room command that asks for its receiver's receipt; `resourceId` is random unless named. */
export function createRoomCommand(resourceId: string = crypto.randomUUID()): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.command', resourceId, contextId: 'room-1' },
            groupRef: ROOM,
            typeId: 'room.command.v1',
            resource: { action: 'ready' },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 30_000, traceId: TRACE_ID }
        }
    );
}

export function toNotReady(msgId: string, attemptId: string): ALDeliverySettlement {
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

export function toCompleteReceipt(msgId: string, carrier: ALDeliveryCarrier): ALDeliverySettlement {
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
export async function settleNotReadyThrice(fixture: ResumedFixture): Promise<void> {
    for (const attemptId of ['send-a', 'send-b', 'send-c']) {
        fixture.settle(toNotReady(fixture.envelope.id.msgId, attemptId));
    }
    await vi.waitFor(() => expect(fixture.wsAdmissions).toHaveLength(1));
}

export function toResumedOutcomes(fixture: ResumedFixture): readonly ALOutboundRuntimeDiagnosticsEvent[] {
    return fixture.diagnostics.filter((event) => event.kind === 'resumed-send-outcome');
}

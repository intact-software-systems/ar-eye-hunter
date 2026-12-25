import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { normalizeALQosPolicy, type ALQosNormalizationInput } from '../../al-contracts/al-policy.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '../../alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundEnqueueResult,
    ALOutboundPreparedSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import {
    RtcRelayCopyOrder,
    toRtcRelayedCopy,
    toRtcRelayedMessageKey,
    type RtcRelayedCopy
} from './rtc-relay-copy-order.ts';
import { RtcRelayHeldCopies, type RtcRelayedCopySend } from './rtc-relay-held-copies.ts';

/**
 * The unsent copies kept for one child whose channel is late, over all its streams: 4.5 s of a room of 15 at two frames
 * per second each. Held copies cost nothing while a child's channel opens within their first hold of four seconds; each
 * further run costs a desktop Chromium about 2 ms of its main thread with rows in memory and 6 ms with rows in
 * IndexedDB, so 128 of them take about a twelfth and a quarter of it.
 */
export const RTC_RELAY_LATE_CHILD_MAX_COPIES = 128;

/** How long the reading of the bound for a message is kept: longer than its forward follows its receipt's plan. */
const RTC_RELAY_BOUND_READING_MS = 30_000;

export interface RtcRelayedFrame {
    readonly msg: ALMessage;
    /** The hop the frame arrived over; undefined for one that arrived over none, which is no relayed copy. */
    readonly fromPeerId: string | undefined;
    /** This session's neighbours in the accepted layout. */
    readonly acceptedPeerIds: readonly string[];
    readonly readyPeerIds: readonly string[];
    readonly qos: ALQosNormalizationInput;
    readonly nowMs: number;
}

export interface RtcLateChildren {
    /** The children whose channel is closed and which get the frame once it opens. */
    readonly awaitedPeerIds: readonly string[];
    /** The children whose channel is closed and which already have as many unsent copies as this relay keeps. */
    readonly leftOutPeerIds: readonly string[];
}

/** A planned first forward, with the peers whose channel is open now. */
export interface RtcRelayForward {
    readonly plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    readonly readyPeerIds: readonly string[];
    readonly nowMs: number;
}

const NO_LATE_CHILDREN: RtcLateChildren = { awaitedPeerIds: [], leftOutPeerIds: [] };

export namespace RtcRelayLateChildCopies {
    export type Dependencies = Omit<RtcRelayHeldCopies.Dependencies, 'order'>;
}

/**
 * A relay's copies to its children: those to one whose channel is late are planned, recorded in the order the relay
 * took them, and sent in it once the channel opens.
 */
export class RtcRelayLateChildCopies {
    private readonly order: RtcRelayCopyOrder;
    /** Per message, the children that had all the copies this relay keeps when the message was first planned. */
    private readonly fullPeerIdsByMessageKey = new LatestRepository<string, readonly string[]>({
        ttlMs: RTC_RELAY_BOUND_READING_MS
    });
    private readonly heldCopies: RtcRelayHeldCopies;

    constructor(dependencies: RtcRelayLateChildCopies.Dependencies) {
        this.order = new RtcRelayCopyOrder();
        this.heldCopies = new RtcRelayHeldCopies({ ...dependencies, order: this.order });
    }

    /** The accepted layout's children a frame's fan-out finds with a closed channel. */
    readLateChildren(frame: RtcRelayedFrame): RtcLateChildren {
        const { msg, fromPeerId, readyPeerIds } = frame;
        if (fromPeerId === undefined || msg.targets === undefined || msg.targets.mode === 'unicast') {
            return NO_LATE_CHILDREN;
        }
        const fullPeerIds = this.readFullPeerIds(frame);
        const visitedPeerIds = msg.diagnostics?.visitedPeerIds ?? [];
        const closedPeerIds = frame.acceptedPeerIds.filter((peerId) =>
            peerId !== fromPeerId && !readyPeerIds.includes(peerId) && !visitedPeerIds.includes(peerId)
        );
        if (closedPeerIds.length === 0) {
            return NO_LATE_CHILDREN;
        }
        const { fanout, supersedence } = normalizeALQosPolicy(msg, frame.qos).effective;
        if (fanout.algo !== 'all') {
            return NO_LATE_CHILDREN;
        }
        const isLeftOut = (peerId: string): boolean => supersedence.algo === 'none' && fullPeerIds.includes(peerId);
        return {
            awaitedPeerIds: closedPeerIds.filter((peerId) => !isLeftOut(peerId)),
            leftOutPeerIds: closedPeerIds.filter(isLeftOut)
        };
    }

    /**
     * Admits a forward with its copies recorded: those to a closed child, and those to an open one that still has
     * earlier copies of their stream unsent. An admission that keeps no row of the forward keeps none of the copies
     * recorded for it.
     */
    async admitForward(
        forward: RtcRelayForward,
        admit: () => Promise<ALOutboundEnqueueResult>
    ): Promise<ALOutboundEnqueueResult> {
        const copies = this.recordCopies(forward);
        let keepsRow = false;
        try {
            const result = await admit();
            keepsRow = result.verdict.kind === 'admitted' || result.verdict.kind === 'pending';
            return result;
        }
        finally {
            if (!keepsRow) {
                copies.forEach((copy) => this.order.remove(copy));
            }
        }
    }

    async send(send: RtcRelayedCopySend): Promise<ALOutboundPreparedSendResult> {
        return await this.heldCopies.send(send);
    }

    /** Takes the places of a message its runtime ended: no later run of its copies says so. */
    acceptSettlement(settlement: ALDeliverySettlement): void {
        if (isMessageEnd(settlement)) {
            this.heldCopies.removeMessage(settlement.msgId);
        }
    }

    /**
     * Returns the copies recorded now, not one an earlier forward of the message recorded. A copy of a stream that
     * keeps its newest value only gets no place: a newer one replaces it, so it neither waits for others nor counts.
     */
    private recordCopies({ plan, readyPeerIds, nowMs }: RtcRelayForward): readonly RtcRelayedCopy[] {
        if (plan.supersedenceTracking !== undefined) {
            return [];
        }
        const copies = plan.preparedMessages
            .flatMap((prepared) => prepared.forwarding?.nextHopPeerIds ?? [])
            .map((childPeerId) => toRtcRelayedCopy(plan.msg, childPeerId))
            .filter((copy) =>
                !this.order.has(copy, nowMs) &&
                (this.order.hasStream(copy, nowMs) || !readyPeerIds.includes(copy.childPeerId))
            );
        copies.forEach((copy) => this.order.record(copy, nowMs));
        return copies;
    }

    /**
     * The receipt's plan and the forward of one message count the kept copies once, at the first of the two: a receipt
     * then never expects a child the forward leaves out. No copy kept at all is no reading worth keeping.
     */
    private readFullPeerIds({ msg, acceptedPeerIds, nowMs }: RtcRelayedFrame): readonly string[] {
        const messageKey = toRtcRelayedMessageKey(msg);
        const earlier = this.fullPeerIdsByMessageKey.readAt(messageKey, nowMs);
        if (earlier !== undefined) {
            return earlier;
        }
        const countedPeerIds = acceptedPeerIds.filter((peerId) => this.order.count(peerId, nowMs) > 0);
        const fullPeerIds = countedPeerIds.filter((peerId) =>
            this.order.count(peerId, nowMs) >= RTC_RELAY_LATE_CHILD_MAX_COPIES
        );
        if (countedPeerIds.length > 0) {
            this.fullPeerIdsByMessageKey.acceptAt({ key: messageKey, value: fullPeerIds, nowEpochMs: nowMs });
        }
        return fullPeerIds;
    }
}

/** Whether the settlement ends its message here; an attempt whose claim was lost does not, as its row runs again. */
function isMessageEnd(settlement: ALDeliverySettlement): boolean {
    switch (settlement.kind) {
        case 'acknowledgement':
            return settlement.complete;
        case 'admission':
            return isRefusedAdmission(settlement.verdict);
        case 'receipt-exhausted':
        case 'relay-rejected':
        case 'expired':
        case 'superseded':
        case 'cancelled':
            return true;
        default:
            return false;
    }
}

/** A retained forward replayed after its room changed may be refused; it then has no row that runs. */
function isRefusedAdmission(verdict: ALDeliveryAdmissionVerdict): boolean {
    switch (verdict.kind) {
        case 'admitted':
        case 'duplicate':
        case 'pending':
        case 'deferred':
        case 'storage-unavailable':
            return false;
        default:
            return true;
    }
}

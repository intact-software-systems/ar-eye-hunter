import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { normalizeALQosPolicy, type ALQosNormalizationInput } from '../../al-contracts/al-policy.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '../../alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundEnqueueResult,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsSink
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import { writeALOutboundLateChildLeftOutDiagnostics } from '../../alm/outbound/congestion/write-al-outbound-late-child-left-out-diagnostics.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../alm/outbound/to-al-outbound-message.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import {
    RtcChildCopyOrder,
    toRtcChildCopy,
    toRtcChildCopyKey,
    type RtcChildCopy
} from './rtc-child-copy-order.ts';
import { RtcHeldChildCopies, type RtcChildCopySend } from './rtc-held-child-copies.ts';
import type { RtcOwnLateChildren } from './rtc-own-late-children.ts';

/**
 * The unsent copies kept for one child whose channel is late, relayed and own, over all its streams: 4.6 s of a room of
 * 15 at two frames per second from each of the 14 others. Held copies cost nothing while a child's channel opens within their first hold of
 * four seconds; each further run costs a desktop Chromium about 2 ms of its main thread with rows in memory and 6 ms
 * with rows in IndexedDB, so 128 of them take about a twelfth and a quarter of it.
 */
export const RTC_LATE_CHILD_MAX_COPIES = 128;

/** How long the reading of the bound for a message is kept: longer than its forward follows its receipt's plan. */
const RTC_LATE_CHILD_BOUND_READING_MS = 30_000;

export interface RtcLateChildrenInput {
    readonly msg: ALMessage;
    /** The hop a relayed frame arrived over, which is none of its children; undefined for this session's own send. */
    readonly fromPeerId: string | undefined;
    /** This session's neighbours in the layout the frame goes out over. */
    readonly neighborPeerIds: readonly string[];
    readonly readyPeerIds: readonly string[];
    readonly qos: ALQosNormalizationInput;
    /** The plan that asks: a dispatch leaves its closed children out, a receipt only stops expecting them. */
    readonly plan: 'dispatch' | 'receipt';
}

export interface RtcLateChildren {
    /** The children whose channel is closed and which get the frame once it opens. */
    readonly awaitedPeerIds: readonly string[];
    /** The children whose channel is closed and which already have as many unsent copies as this session keeps. */
    readonly leftOutPeerIds: readonly string[];
}

/** A planned first forward, with the peers whose channel is open now. */
export interface RtcRelayForward {
    readonly plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    readonly readyPeerIds: readonly string[];
}

export interface RtcLateChildCopySend extends RtcChildCopySend {
    /** The message of an own copy; undefined for a relayed one. */
    readonly ownMessage: ALMessage | undefined;
}

export type RtcOwnAdmission = Pick<ALOutboundEnqueueResult, 'message' | 'verdict' | 'hopAcceptance'>;

export const NO_RTC_LATE_CHILDREN: RtcLateChildren = { awaitedPeerIds: [], leftOutPeerIds: [] };

export namespace RtcLateChildCopies {
    export interface Dependencies extends Omit<RtcHeldChildCopies.Dependencies, 'order'> {
        readonly ownLateChildren: RtcOwnLateChildren;
        /** The overlay's outbound diagnostics, where a dispatch states the children it leaves out. */
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    }
}

/**
 * This session's copies to its children, relayed and own: those to one whose channel is late are planned, take a place
 * in the order of their stream, and leave in it once the channel opens. A forward takes its places at its admission, an
 * own send at the first run of its copies, so own sends made before any of them ran are counted too late and can exceed
 * the bound: by 20 enqueues at most, what the page's limiter lets through in a second.
 */
export class RtcLateChildCopies {
    private readonly order: RtcChildCopyOrder;
    /** Per message, the children that had all the copies this session keeps when the message was first planned. */
    private readonly fullPeerIdsByMessageKey = new LatestRepository<string, readonly string[]>({
        ttlMs: RTC_LATE_CHILD_BOUND_READING_MS
    });
    private readonly dependencies: RtcLateChildCopies.Dependencies;
    private readonly heldCopies: RtcHeldChildCopies;

    constructor(dependencies: RtcLateChildCopies.Dependencies) {
        this.dependencies = dependencies;
        this.order = new RtcChildCopyOrder();
        this.heldCopies = new RtcHeldChildCopies({ ...dependencies, order: this.order });
    }

    /** The layout's children a frame's fan-out finds with a closed channel. */
    readLateChildren(frame: RtcLateChildrenInput): RtcLateChildren {
        const { msg, fromPeerId, readyPeerIds } = frame;
        if (msg.targets === undefined || msg.targets.mode === 'unicast') {
            return NO_RTC_LATE_CHILDREN;
        }
        const fullPeerIds = this.readFullPeerIds(frame);
        const visitedPeerIds = msg.diagnostics?.visitedPeerIds ?? [];
        const closedPeerIds = frame.neighborPeerIds.filter((peerId) =>
            peerId !== fromPeerId && !readyPeerIds.includes(peerId) && !visitedPeerIds.includes(peerId)
        );
        if (closedPeerIds.length === 0) {
            return NO_RTC_LATE_CHILDREN;
        }
        const { fanout, supersedence } = normalizeALQosPolicy(msg, frame.qos).effective;
        if (fanout.algo !== 'all') {
            return NO_RTC_LATE_CHILDREN;
        }
        const isLeftOut = (peerId: string): boolean => supersedence.algo === 'none' && fullPeerIds.includes(peerId);
        const leftOutPeerIds = closedPeerIds.filter(isLeftOut);
        if (frame.plan === 'dispatch') {
            writeALOutboundLateChildLeftOutDiagnostics(this.dependencies.diagnostics, msg, {
                childPeerIds: leftOutPeerIds,
                limit: RTC_LATE_CHILD_MAX_COPIES
            });
        }
        if (fromPeerId === undefined && leftOutPeerIds.length > 0) {
            this.dependencies.ownLateChildren.record(msg, leftOutPeerIds);
        }
        return { awaitedPeerIds: closedPeerIds.filter((peerId) => !isLeftOut(peerId)), leftOutPeerIds };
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

    /**
     * An own copy that is not awaited waits only behind the unsent copies of its stream. While its child's channel is
     * closed it answers not ready and keeps its place, so that no newer copy leaves before it once the channel opens.
     */
    async send(send: RtcLateChildCopySend): Promise<ALOutboundPreparedSendResult> {
        const { clock, isChannelOpen, ownLateChildren } = this.dependencies;
        const isLate = send.isAwaited || !isChannelOpen(send.copy.childPeerId);
        if (!isLate && !this.order.hasStream(send.copy, clock.nowMs())) {
            return send.readRefusal() ?? await send.submit();
        }
        if (send.ownMessage !== undefined && isLate) {
            ownLateChildren.record(send.ownMessage, [send.copy.childPeerId]);
        }
        if (send.ownMessage !== undefined) {
            this.recordOwnPlace(send);
        }
        return await this.heldCopies.send(send);
    }

    /** A stored own message that no open child was planned for keeps its place among those admitted after it. */
    acceptAdmission({ message, verdict, hopAcceptance }: RtcOwnAdmission): void {
        if (verdict.kind === 'admitted' && verdict.durable && (hopAcceptance?.acceptedPeerIds ?? []).length === 0) {
            this.order.reserve(toRtcChildCopyKey(message), {
                nowMs: this.dependencies.clock.nowMs(),
                endsAtMs: resolveALMessageEffectiveExpireAtMs(message) ?? computeALOutboundDefaultExpiresAtMs(message)
            });
        }
    }

    /** Ends every wait without ending a copy: each row is released to run again, by the page a reload opens. */
    dispose(): void {
        this.heldCopies.dispose();
    }

    /** Takes the places of a message its runtime ended: no later run of its copies says so. */
    acceptSettlement(settlement: ALDeliverySettlement): void {
        if (isMessageEnd(settlement)) {
            this.endMessage(settlement.msgId);
        }
    }

    /** Takes the places of a message that ended on this carrier. */
    endMessage(msgId: string): void {
        this.heldCopies.removeMessage(msgId);
    }

    /** An own copy behind unsent ones of its stream takes the last place, also when its child's channel is open. */
    private recordOwnPlace({ copy, isOrdered }: RtcLateChildCopySend): void {
        const nowMs = this.dependencies.clock.nowMs();
        if (!this.order.has(copy, nowMs) && this.order.hasStream(copy, nowMs) && isOrdered()) {
            this.order.record(copy, nowMs);
        }
    }

    /**
     * Returns the copies recorded now, not one an earlier forward of the message recorded. A copy of a stream that
     * keeps its newest value only gets no place: a newer one replaces it, so it neither waits for others nor counts.
     */
    private recordCopies({ plan, readyPeerIds }: RtcRelayForward): readonly RtcChildCopy[] {
        if (plan.supersedenceTracking !== undefined) {
            return [];
        }
        const nowMs = this.dependencies.clock.nowMs();
        const copies = plan.preparedMessages
            .flatMap((prepared) => prepared.forwarding?.nextHopPeerIds ?? [])
            .map((childPeerId) => toRtcChildCopy(plan.msg, childPeerId))
            .filter((copy) =>
                !this.order.has(copy, nowMs) &&
                (this.order.hasStream(copy, nowMs) || !readyPeerIds.includes(copy.childPeerId))
            );
        copies.forEach((copy) => this.order.record(copy, nowMs));
        return copies;
    }

    /**
     * The receipt's plan and the dispatch of one message count the kept copies once, at the first of the two: a receipt
     * then never expects a child the dispatch leaves out. No copy kept at all is no reading worth keeping.
     */
    private readFullPeerIds({ msg, neighborPeerIds }: RtcLateChildrenInput): readonly string[] {
        const nowMs = this.dependencies.clock.nowMs();
        const messageKey = toRtcChildCopyKey(msg);
        const earlier = this.fullPeerIdsByMessageKey.readAt(messageKey, nowMs);
        if (earlier !== undefined) {
            return earlier;
        }
        const countedPeerIds = neighborPeerIds.filter((peerId) => this.order.count(peerId, nowMs) > 0);
        const fullPeerIds = countedPeerIds.filter((peerId) =>
            this.order.count(peerId, nowMs) >= RTC_LATE_CHILD_MAX_COPIES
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

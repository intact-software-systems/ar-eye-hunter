import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { normalizeALQosPolicy, type ALQosNormalizationInput } from '../../al-contracts/al-policy.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '../../alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundEnqueueResult,
    ALOutboundPreparedSendResult,
    ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import {
    RtcChildCopyOrder,
    toRtcChildCopy,
    toRtcChildCopyKey,
    type RtcChildCopy
} from './rtc-child-copy-order.ts';
import { RtcHeldChildCopies, type RtcChildCopySend } from './rtc-held-child-copies.ts';

/**
 * The unsent copies kept for one child whose channel is late, relayed and own, over all its streams: 4.5 s of a room of
 * 15 at two frames per second each. Held copies cost nothing while a child's channel opens within their first hold of
 * four seconds; each further run costs a desktop Chromium about 2 ms of its main thread with rows in memory and 6 ms
 * with rows in IndexedDB, so 128 of them take about a twelfth and a quarter of it.
 */
export const RTC_LATE_CHILD_MAX_COPIES = 128;

/**
 * How long the late children of an own message are known after the last run of a copy or the last reading for its
 * receipt. The stored copies cannot tell a receipt's retry: it is planned without reading them, and a child left out has
 * none.
 */
const RTC_OWN_LATE_CHILDREN_KNOWN_MS = 30_000;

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
    readonly nowMs: number;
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
    readonly nowMs: number;
}

export interface RtcLateChildCopySend extends RtcChildCopySend {
    readonly isOwn: boolean;
}

export const NO_RTC_LATE_CHILDREN: RtcLateChildren = { awaitedPeerIds: [], leftOutPeerIds: [] };

export namespace RtcLateChildCopies {
    export type Dependencies = Omit<RtcHeldChildCopies.Dependencies, 'order'>;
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
    /** Per own message, the children whose copy waited for their channel, left since or not, and those left out. */
    private readonly ownLateChildPeerIdsByMsgId = new LatestRepository<string, ReadonlySet<string>>({
        ttlMs: RTC_OWN_LATE_CHILDREN_KNOWN_MS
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
        if (fromPeerId === undefined && leftOutPeerIds.length > 0) {
            this.recordOwnLateChildren(msg.id.msgId, leftOutPeerIds);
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
        const { isChannelOpen, timers } = this.dependencies;
        if (
            !send.isAwaited && isChannelOpen(send.copy.childPeerId) && !this.order.hasStream(send.copy, timers.nowMs())
        ) {
            return send.readRefusal() ?? await send.submit();
        }
        if (send.isAwaited && send.isOwn) {
            this.recordOwnLateChildren(send.copy.msgId, [send.copy.childPeerId]);
        }
        if (send.isOwn) {
            this.recordOwnPlace(send);
        }
        const result = await this.heldCopies.send(send);
        return result.status === 'queued'
            ? { ...result, settled: result.settled.then((settled) => this.acceptResult(send.copy, settled)) }
            : this.acceptResult(send.copy, result);
    }

    /**
     * The late children a receipt of this own message goes on expecting: one whose copy waits still, or left so late
     * that its answer may be on its way, and one left out, which has no copy.
     */
    readOwnLateChildPeerIds(msgId: string): readonly string[] {
        const peerIds = [...this.ownLateChildPeerIdsByMsgId.readAt(msgId, this.dependencies.timers.nowMs()) ?? []];
        if (peerIds.length > 0) {
            this.recordOwnLateChildren(msgId, peerIds);
        }
        return peerIds;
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

    /** Takes the places of a message that ended on this carrier, with nothing expected from its late children. */
    endMessage(msgId: string): void {
        this.ownLateChildPeerIdsByMsgId.delete(msgId);
        this.heldCopies.removeMessage(msgId);
    }

    /** A child the authority denies gets no copy any more, so nothing is awaited from it. */
    private acceptResult(
        { msgId, childPeerId }: RtcChildCopy,
        result: ALOutboundSettledSendResult
    ): ALOutboundSettledSendResult {
        const nowEpochMs = this.dependencies.timers.nowMs();
        const late = this.ownLateChildPeerIdsByMsgId.readAt(msgId, nowEpochMs);
        if (result.status === 'no-targets' && late?.has(childPeerId)) {
            const value = new Set([...late].filter((peerId) => peerId !== childPeerId));
            this.ownLateChildPeerIdsByMsgId.acceptAt({ key: msgId, value, nowEpochMs });
        }
        return result;
    }

    /** An own copy behind unsent ones of its stream takes the last place, also when its child's channel is open. */
    private recordOwnPlace({ copy, isOrdered }: RtcLateChildCopySend): void {
        const nowMs = this.dependencies.timers.nowMs();
        if (!this.order.has(copy, nowMs) && this.order.hasStream(copy, nowMs) && isOrdered()) {
            this.order.record(copy, nowMs);
        }
    }

    private recordOwnLateChildren(msgId: string, childPeerIds: readonly string[]): void {
        const nowEpochMs = this.dependencies.timers.nowMs();
        const earlier = this.ownLateChildPeerIdsByMsgId.readAt(msgId, nowEpochMs) ?? [];
        this.ownLateChildPeerIdsByMsgId.acceptAt({
            key: msgId,
            value: new Set([...earlier, ...childPeerIds]),
            nowEpochMs
        });
    }

    /**
     * Returns the copies recorded now, not one an earlier forward of the message recorded. A copy of a stream that
     * keeps its newest value only gets no place: a newer one replaces it, so it neither waits for others nor counts.
     */
    private recordCopies({ plan, readyPeerIds, nowMs }: RtcRelayForward): readonly RtcChildCopy[] {
        if (plan.supersedenceTracking !== undefined) {
            return [];
        }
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
    private readFullPeerIds({ msg, neighborPeerIds, nowMs }: RtcLateChildrenInput): readonly string[] {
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

/**
 * Whether an own prepared copy was planned while its child's channel was closed. The stored copy says so itself: such a
 * child is no visited peer of any copy of its dispatch, and an open one is of every copy, a retry's and a repair's too.
 * Only a copy planned over a layout says it.
 */
export function isRtcAwaitedOwnCopy({ targets, diagnostics }: ALMessage, childPeerId: string): boolean {
    return targets !== undefined && targets.mode !== 'unicast' && diagnostics?.visitedPeerIds !== undefined &&
        !diagnostics.visitedPeerIds.includes(childPeerId);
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

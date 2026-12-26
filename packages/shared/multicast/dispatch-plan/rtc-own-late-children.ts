import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALHopReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundAdmissionStore } from '../../alm/outbound/admission/al-outbound-admission-store.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundEnqueueResult,
    type ALOutboundMessageRuntime,
    type ALOutboundPreparedSendResult,
    type ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../../alm/outbound/al-outbound-transport-message.ts';
import {
    decodeALOutboundWorkEntry,
    isPendingALOutboundWork,
    toALOutboundWorkKey
} from '../../alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../alm/outbound/to-al-outbound-message.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import { EntityStatus, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';

/** The shortest wait of a copy whose first run found its channel closed (`RtcOutboundSubmission`). */
const RTC_CLOSED_CHANNEL_SHORTEST_WAIT_MS = AL_SUBMISSION_NOT_READY_RETRY_MS;

/** What the stored row of one send tells. */
interface RtcStoredSend {
    readonly childPeerId: string | undefined;
    /** Whether the send was planned while the channel to its child was closed. */
    readonly isPlannedLate: boolean;
    /** Whether the send left no sooner than one that found the channel closed at its first run. */
    readonly hasLeftLate: boolean;
    readonly isQueued: boolean;
    readonly hasLeft: boolean;
}

export namespace RtcOwnLateChildren {
    export type Admission = Pick<ALOutboundEnqueueResult, 'message' | 'verdict' | 'trackedReceiptAlgo'>;

    export interface Dependencies {
        readonly selfPeerId: string;
        /** The runtime's work clock, in the server time a message's expiry is stated in. */
        readonly clock: ALOutboundMessageRuntime.Clock;
        /** Whether no other page of the session runs its stored work: another page's copies are unknown to this one. */
        readonly ownsStoredWorkAlone: () => boolean;
        /** The rows of a message's sends, from the store that holds the message. */
        readonly readStoredSends: (msgId: string) => Promise<StoredSends>;
    }

    export type StoredSends = Pick<
        ALOutboundAdmissionStore<ALOutboundTransportMessage>,
        'namespace' | 'readRepairMessage' | 'readWork'
    >;
}

/** What this page knows of the late children of one message. */
interface RtcKnownLateChildren {
    /** Whether this page admitted the message and runs every copy of it, so that none is made unknown to this page. */
    readonly isRunHere: boolean;
    /** The children whose copy waited for their channel, left since or not, and those left out. */
    readonly peerIds: ReadonlySet<string>;
    readonly sentCount: number;
    /** Every neighbour of the layouts the copies left over here; undefined once one left with no layout to read. */
    readonly sentLayoutPeerIds: ReadonlySet<string> | undefined;
}

const NO_KNOWN_LATE_CHILDREN: RtcKnownLateChildren = {
    isRunHere: false,
    peerIds: new Set(),
    sentCount: 0,
    sentLayoutPeerIds: new Set()
};

/**
 * The late children of this session's own messages that a `hop` or `subtree` receipt goes on expecting: one whose copy
 * waits still, or left so late that its answer may be on its way, and one left out, which has no copy. The page that
 * admitted the message and runs its copies knows them in memory; any other reads them from the message's stored sends:
 * the page a reload opens, one that takes the copies over, and one that may share them for want of the Locks API.
 */
export class RtcOwnLateChildren {
    readonly #dependencies: RtcOwnLateChildren.Dependencies;
    readonly #knownByMsgId = new LatestRepository<string, RtcKnownLateChildren>();

    constructor(dependencies: RtcOwnLateChildren.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** This page knows every late child of a message whose receipt counts hops, if no other page runs its copies. */
    acceptAdmission({ message, verdict, trackedReceiptAlgo }: RtcOwnLateChildren.Admission): void {
        if (
            verdict.kind === 'admitted' && isALHopReceiptMode(trackedReceiptAlgo) &&
            (!verdict.durable || this.#dependencies.ownsStoredWorkAlone())
        ) {
            this.#accept(message, { ...this.#getKnown(message), isRunHere: true });
        }
    }

    record(message: ALMessage, childPeerIds: readonly string[]): void {
        const known = this.#getKnown(message);
        this.#accept(message, { ...known, peerIds: new Set([...known.peerIds, ...childPeerIds]) });
    }

    /** The late children of a message with a `hop` or `subtree` receipt; one that this session relays has none. */
    async readPeerIds(msg: ALMessage): Promise<readonly string[]> {
        if (msg.id.senderId !== this.#dependencies.selfPeerId) {
            return [];
        }
        const known = this.#getKnown(msg);
        return known.isRunHere
            ? [...known.peerIds]
            : [...new Set([...known.peerIds, ...await this.#readStoredPeerIds(msg)])];
    }

    /**
     * Those of `peerIds`, which a receipt expects, that no send of the message was ever planned to: a newer layout gave
     * them to this session while their channel was closed. One left out at the bound is none of them, as long as this
     * page knows it; with the row of a send gone, nobody can tell.
     */
    async readUnsentPeerIds(msg: ALMessage, peerIds: readonly string[]): Promise<readonly string[]> {
        const known = this.#getKnown(msg);
        const candidatePeerIds = peerIds.filter((peerId) => !known.peerIds.has(peerId));
        if (candidatePeerIds.length === 0 || msg.id.senderId !== this.#dependencies.selfPeerId) {
            return [];
        }
        const sends = await this.#readSends(msg);
        return sends.includes(undefined)
            ? []
            : candidatePeerIds.filter((peerId) => !sends.some((send) => send?.childPeerId === peerId));
    }

    /** Sends one copy of a message whose receipt counts hops, and keeps the layout it left over. */
    async submit(
        message: ALMessage,
        layoutPeerIds: readonly string[] | undefined,
        send: () => Promise<ALOutboundPreparedSendResult>
    ): Promise<ALOutboundPreparedSendResult> {
        const result = await send();
        return result.status === 'queued'
            ? {
                ...result,
                settled: result.settled.then((settled) => this.#acceptSent(message, layoutPeerIds, settled))
            }
            : this.#acceptSent(message, layoutPeerIds, result);
    }

    /**
     * The late children the receipt still needs under the layout in force. One that this layout took from this session
     * is served by another page, which has the message from a hop of that layout. Where a copy left over a layout that
     * still gave the child to this session, or left from another page, its hop may not have served the child.
     */
    async readExpectedPeerIds(msg: ALMessage, layoutPeerIds: readonly string[]): Promise<readonly string[]> {
        const peerIds = await this.readPeerIds(msg);
        if (peerIds.every((peerId) => layoutPeerIds.includes(peerId))) {
            return peerIds;
        }
        const { isRunHere, sentCount, sentLayoutPeerIds } = this.#getKnown(msg);
        const isEverySendKnown = isRunHere ||
            (await this.#readSends(msg)).filter((send) => send?.hasLeft !== false).length <= sentCount;
        return isEverySendKnown && sentLayoutPeerIds !== undefined
            ? peerIds.filter((peerId) => layoutPeerIds.includes(peerId) || sentLayoutPeerIds.has(peerId))
            : peerIds;
    }

    /**
     * The hops the stored receipt expects whose copy waited for their channel, left since or not, or which no carrier
     * was handed a copy for: every send to them is queued still, or there is none. With the row of a send gone, nobody
     * can read whom it went to, and none proves nothing. A send that only left late counts for `hop` alone: its page may
     * have been held up over an open channel. The retry of a `hop` receipt stops expecting an open child that did not
     * answer, so there it only makes the end stricter; the retries of a `subtree` one go out as they do for that child.
     */
    async #readStoredPeerIds(msg: ALMessage): Promise<readonly string[]> {
        const storedSends = await this.#dependencies.readStoredSends(msg.id.msgId);
        const { storedMessage, pendingAck } = await storedSends.readRepairMessage(msg.id.msgId, () => undefined);
        if (storedMessage === undefined || pendingAck === undefined) {
            return [];
        }
        const sends = await this.#readSends(msg);
        const isHop = pendingAck.mode === 'hop';
        return pendingAck.expectedPeerIds.filter((peerId) => {
            const sendsToPeer = sends.filter((send) => send?.childPeerId === peerId);
            return sendsToPeer.length === 0
                ? !sends.includes(undefined)
                : sendsToPeer.some((send) => send?.isPlannedLate || isHop && send?.hasLeftLate) ||
                    sendsToPeer.every((send) => send?.isQueued);
        });
    }

    async #readSends(msg: ALMessage): Promise<readonly (RtcStoredSend | undefined)[]> {
        const storedSends = await this.#dependencies.readStoredSends(msg.id.msgId);
        const { storedMessage } = await storedSends.readRepairMessage(msg.id.msgId, () => undefined);
        return await Promise.all(
            (storedMessage?.sendEffectIds ?? []).map((effectId) => readStoredSend(storedSends, msg, effectId))
        );
    }

    #acceptSent(
        message: ALMessage,
        layoutPeerIds: readonly string[] | undefined,
        result: ALOutboundSettledSendResult
    ): ALOutboundSettledSendResult {
        if (result.status === 'sent') {
            const known = this.#getKnown(message);
            this.#accept(message, {
                ...known,
                sentCount: known.sentCount + 1,
                sentLayoutPeerIds: layoutPeerIds && known.sentLayoutPeerIds &&
                    new Set([...known.sentLayoutPeerIds, ...layoutPeerIds])
            });
        }
        return result;
    }

    #getKnown(message: ALMessage): RtcKnownLateChildren {
        return this.#knownByMsgId.readAt(message.id.msgId, this.#dependencies.clock.nowMs()) ?? NO_KNOWN_LATE_CHILDREN;
    }

    /** Known until the message expires: no repair of it follows. */
    #accept(message: ALMessage, value: RtcKnownLateChildren): void {
        this.#knownByMsgId.acceptAt({
            key: message.id.msgId,
            value,
            nowEpochMs: this.#dependencies.clock.nowMs(),
            expireAtEpochMs: resolveALMessageEffectiveExpireAtMs(message) ??
                computeALOutboundDefaultExpiresAtMs(message)
        });
    }
}

async function readStoredSend(
    storedSends: RtcOwnLateChildren.StoredSends,
    msg: ALMessage,
    effectId: string
): Promise<RtcStoredSend | undefined> {
    const row = await storedSends.readWork(toALOutboundWorkKey(storedSends.namespace, effectId));
    if (row === undefined) {
        return undefined;
    }
    const { payload } = decodeALOutboundWorkEntry(row, storedSends.namespace, {
        decodePrepared: decodeALOutboundTransportMessage,
        message: msg
    });
    const prepared = payload.kind === 'send-prepared' ? payload.prepared : undefined;
    const childPeerId = prepared?.forwarding?.nextHopPeerIds?.[0];
    const diagnostics = prepared?.diagnostics ?? undefined;
    return {
        childPeerId,
        isPlannedLate: childPeerId !== undefined &&
            isRtcAwaitedOwnCopy({ targets: msg.targets, diagnostics }, childPeerId),
        hasLeftLate: hasLeftLate(row),
        isQueued: isPendingALOutboundWork(row),
        hasLeft: row.status === EntityStatus.COMPLETED
    };
}

/**
 * Whether the copy of a completed row left late: its last run ended when it left. One planned to an open channel that
 * found it closed runs again after `RTC_CLOSED_CHANNEL_SHORTEST_WAIT_MS` at the earliest.
 */
function hasLeftLate({ audit, dequeueAudit, status }: ResourceEntry): boolean {
    return status === EntityStatus.COMPLETED && dequeueAudit.endTs !== undefined &&
        dequeueAudit.endTs.epochMilliseconds - audit.createdTs.toZonedDateTime('UTC').epochMilliseconds >=
            RTC_CLOSED_CHANNEL_SHORTEST_WAIT_MS;
}

/**
 * Whether an own prepared copy was planned while its child's channel was closed. The stored copy says so itself: such a
 * child is no visited peer of any copy of its dispatch, and an open one is of every copy, a retry's and a repair's too.
 * Only a copy planned over a layout says it. A retry planned while no channel at all is open lists every child.
 */
export function isRtcAwaitedOwnCopy(
    { targets, diagnostics }: Pick<ALMessage, 'targets' | 'diagnostics'>,
    childPeerId: string
): boolean {
    return targets !== undefined && targets.mode !== 'unicast' && diagnostics?.visitedPeerIds !== undefined &&
        !diagnostics.visitedPeerIds.includes(childPeerId);
}

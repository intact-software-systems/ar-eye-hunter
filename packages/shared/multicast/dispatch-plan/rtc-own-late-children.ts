import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { DEFAULT_AL_QOS_CAPABILITIES } from '../../al-contracts/al-policy.ts';
import { isALHopReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundAdmissionStore } from '../../alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundEnqueueResult } from '../../alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../../alm/outbound/al-outbound-transport-message.ts';
import {
    decodeALOutboundWorkEntry,
    isPendingALOutboundWork,
    toALOutboundWorkKey
} from '../../alm/outbound/al-outbound-work-entry.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import type { Timers } from '../../resilience/timers.ts';

/**
 * How long the late children of a message are known after the last run of a copy or the last reading for its receipt,
 * which a whole receipt window can lie between.
 */
const RTC_OWN_LATE_CHILDREN_KNOWN_MS = 2 * DEFAULT_AL_QOS_CAPABILITIES.maxAckTimeoutMs;

/** What the stored row of one send tells. */
interface RtcStoredSend {
    readonly childPeerId: string | undefined;
    /** Whether the send was planned while the channel to its child was closed. */
    readonly isAwaited: boolean;
    readonly isQueued: boolean;
}

export namespace RtcOwnLateChildren {
    export type Admission = Pick<ALOutboundEnqueueResult, 'verdict' | 'trackedReceiptAlgo'>;

    export interface Dependencies {
        readonly timers: Pick<Timers, 'nowMs'>;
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
}

/**
 * The late children of this session's own messages that a `hop` or `subtree` receipt goes on expecting: one whose copy
 * waits still, or left so late that its answer may be on its way, and one left out, which has no copy. The page that
 * admitted the message and runs its copies knows them in memory; any other reads them from the message's stored sends:
 * the page a reload opens, one that takes the copies over, and one that may share them for want of the Locks API.
 */
export class RtcOwnLateChildren {
    readonly #dependencies: RtcOwnLateChildren.Dependencies;
    readonly #knownByMsgId = new LatestRepository<string, RtcKnownLateChildren>({
        ttlMs: RTC_OWN_LATE_CHILDREN_KNOWN_MS
    });

    constructor(dependencies: RtcOwnLateChildren.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** This page knows every late child of a message whose receipt counts hops, if no other page runs its copies. */
    acceptAdmission(msgId: string, { verdict, trackedReceiptAlgo }: RtcOwnLateChildren.Admission): void {
        if (
            verdict.kind === 'admitted' && isALHopReceiptMode(trackedReceiptAlgo) &&
            (!verdict.durable || this.#dependencies.ownsStoredWorkAlone())
        ) {
            this.#accept(msgId, { ...this.#getKnown(msgId), isRunHere: true });
        }
    }

    record(msgId: string, childPeerIds: readonly string[]): void {
        const known = this.#getKnown(msgId);
        this.#accept(msgId, { ...known, peerIds: new Set([...known.peerIds, ...childPeerIds]) });
    }

    /** The late children of a message with a `hop` or `subtree` receipt; the reading keeps them known. */
    async readPeerIds(msg: ALMessage): Promise<readonly string[]> {
        const known = this.#getKnown(msg.id.msgId);
        if (known.isRunHere || known.peerIds.size > 0) {
            this.#accept(msg.id.msgId, known);
        }
        return known.isRunHere
            ? [...known.peerIds]
            : [...new Set([...known.peerIds, ...await this.#readStoredPeerIds(msg)])];
    }

    /**
     * The hops the stored receipt expects whose copy waited for their channel, left since or not, or which no carrier
     * was handed a copy for: every send to them is queued still, or there is none. With the row of a send gone, nobody
     * can read whom it went to, and none proves nothing.
     */
    async #readStoredPeerIds(msg: ALMessage): Promise<readonly string[]> {
        const storedSends = await this.#dependencies.readStoredSends(msg.id.msgId);
        const { storedMessage, pendingAck } = await storedSends.readRepairMessage(msg.id.msgId, () => undefined);
        if (storedMessage === undefined || pendingAck === undefined) {
            return [];
        }
        const sends = await Promise.all(
            storedMessage.sendEffectIds.map((effectId) => readStoredSend(storedSends, msg, effectId))
        );
        return pendingAck.expectedPeerIds.filter((peerId) => {
            const sendsToPeer = sends.filter((send) => send?.childPeerId === peerId);
            return sendsToPeer.length === 0
                ? !sends.includes(undefined)
                : sendsToPeer.some((send) => send?.isAwaited) || sendsToPeer.every((send) => send?.isQueued);
        });
    }

    #getKnown(msgId: string): RtcKnownLateChildren {
        return this.#knownByMsgId.readAt(msgId, this.#dependencies.timers.nowMs()) ??
            { isRunHere: false, peerIds: new Set() };
    }

    #accept(msgId: string, value: RtcKnownLateChildren): void {
        this.#knownByMsgId.acceptAt({ key: msgId, value, nowEpochMs: this.#dependencies.timers.nowMs() });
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
        isAwaited: childPeerId !== undefined &&
            isRtcAwaitedOwnCopy({ targets: msg.targets, diagnostics }, childPeerId),
        isQueued: isPendingALOutboundWork(row)
    };
}

/**
 * Whether an own prepared copy was planned while its child's channel was closed. The stored copy says so itself: such a
 * child is no visited peer of any copy of its dispatch, and an open one is of every copy, a retry's and a repair's too.
 * Only a copy planned over a layout says it.
 */
export function isRtcAwaitedOwnCopy(
    { targets, diagnostics }: Pick<ALMessage, 'targets' | 'diagnostics'>,
    childPeerId: string
): boolean {
    return targets !== undefined && targets.mode !== 'unicast' && diagnostics?.visitedPeerIds !== undefined &&
        !diagnostics.visitedPeerIds.includes(childPeerId);
}

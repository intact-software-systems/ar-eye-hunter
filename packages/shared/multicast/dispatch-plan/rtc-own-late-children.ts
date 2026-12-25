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

/** What the stored row of one send tells: the child it goes to, and whether it still waits. */
interface RtcStoredSend {
    readonly childPeerId: string | undefined;
    readonly isQueued: boolean;
}

export namespace RtcOwnLateChildren {
    export type Admission = Pick<ALOutboundEnqueueResult, 'verdict' | 'trackedReceiptAlgo'>;

    export interface Dependencies {
        readonly timers: Pick<Timers, 'nowMs'>;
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
    /** Whether this page admitted the message, so that no copy of it was made unknown to this page. */
    readonly isAdmittedHere: boolean;
    /** The children whose copy waited for their channel, left since or not, and those left out. */
    readonly peerIds: ReadonlySet<string>;
}

/**
 * The late children of this session's own messages that a `hop` or `subtree` receipt goes on expecting: one whose copy
 * waits still, or left so late that its answer may be on its way, and one left out, which has no copy. The page that
 * admitted the message knows them in memory; the page a reload opens reads them from the message's stored sends.
 */
export class RtcOwnLateChildren {
    readonly #dependencies: RtcOwnLateChildren.Dependencies;
    readonly #knownByMsgId = new LatestRepository<string, RtcKnownLateChildren>({
        ttlMs: RTC_OWN_LATE_CHILDREN_KNOWN_MS
    });

    constructor(dependencies: RtcOwnLateChildren.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** From its admission here on, this page knows every late child of a message whose receipt counts hops. */
    acceptAdmission(msgId: string, { verdict, trackedReceiptAlgo }: RtcOwnLateChildren.Admission): void {
        if (verdict.kind === 'admitted' && isALHopReceiptMode(trackedReceiptAlgo)) {
            this.#accept(msgId, { ...this.#getKnown(msgId), isAdmittedHere: true });
        }
    }

    record(msgId: string, childPeerIds: readonly string[]): void {
        const known = this.#getKnown(msgId);
        this.#accept(msgId, { ...known, peerIds: new Set([...known.peerIds, ...childPeerIds]) });
    }

    /** The late children of a message with a `hop` or `subtree` receipt; the reading keeps them known. */
    async readPeerIds(msg: ALMessage): Promise<readonly string[]> {
        const known = this.#getKnown(msg.id.msgId);
        if (known.isAdmittedHere || known.peerIds.size > 0) {
            this.#accept(msg.id.msgId, known);
        }
        return known.isAdmittedHere
            ? [...known.peerIds]
            : [...new Set([...known.peerIds, ...await this.#readUnsentPeerIds(msg)])];
    }

    /**
     * The hops the stored receipt expects and no carrier was handed a copy for: every send to them is queued still, or
     * there is none. With the row of a send gone, nobody can read whom it went to, and none proves nothing.
     */
    async #readUnsentPeerIds(msg: ALMessage): Promise<readonly string[]> {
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
            return sendsToPeer.length === 0 ? !sends.includes(undefined) : sendsToPeer.every((send) => send?.isQueued);
        });
    }

    #getKnown(msgId: string): RtcKnownLateChildren {
        return this.#knownByMsgId.readAt(msgId, this.#dependencies.timers.nowMs()) ??
            { isAdmittedHere: false, peerIds: new Set() };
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
    return {
        childPeerId: payload.kind === 'send-prepared'
            ? payload.prepared.forwarding?.nextHopPeerIds?.[0]
            : undefined,
        isQueued: isPendingALOutboundWork(row)
    };
}

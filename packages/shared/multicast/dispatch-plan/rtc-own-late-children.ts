import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundAdmissionStore } from '../../alm/outbound/admission/al-outbound-admission-store.ts';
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

/** How long the late children of a message are known after the last run of a copy or the last reading for its receipt. */
const RTC_OWN_LATE_CHILDREN_KNOWN_MS = 30_000;

/** What the stored row of one send tells: the child it goes to, and whether it still waits. */
interface RtcStoredSend {
    readonly childPeerId: string | undefined;
    readonly isQueued: boolean;
}

export namespace RtcOwnLateChildren {
    export interface Dependencies {
        readonly timers: Pick<Timers, 'nowMs'>;
        /** The rows of the sends a page writes to storage, which the page a reload opens reads. */
        readonly storedSends: Pick<
            ALOutboundAdmissionStore<ALOutboundTransportMessage>,
            'namespace' | 'readRepairMessage' | 'readWork'
        >;
    }
}

/**
 * The late children of this session's own messages that a `hop` or `subtree` receipt goes on expecting: one whose copy
 * waits still, or left so late that its answer may be on its way, and one left out, which has no copy. The page that
 * sent the message knows them in memory; the page a reload opens reads them from the message's stored sends.
 */
export class RtcOwnLateChildren {
    readonly #dependencies: RtcOwnLateChildren.Dependencies;
    /** Per message, the children whose copy waited for their channel, left since or not, and those left out. */
    readonly #peerIdsByMsgId = new LatestRepository<string, ReadonlySet<string>>({
        ttlMs: RTC_OWN_LATE_CHILDREN_KNOWN_MS
    });

    constructor(dependencies: RtcOwnLateChildren.Dependencies) {
        this.#dependencies = dependencies;
    }

    record(msgId: string, childPeerIds: readonly string[]): void {
        this.#accept(msgId, new Set([...this.#getPeerIds(msgId), ...childPeerIds]));
    }

    /** Nothing is expected any more from a child that gets no copy. */
    removeChild(msgId: string, childPeerId: string): void {
        const peerIds = this.#getPeerIds(msgId);
        if (peerIds.includes(childPeerId)) {
            this.#accept(msgId, new Set(peerIds.filter((peerId) => peerId !== childPeerId)));
        }
    }

    removeMessage(msgId: string): void {
        this.#peerIdsByMsgId.delete(msgId);
    }

    /** The late children this page knows; the reading keeps them known. */
    getKnownPeerIds(msgId: string): readonly string[] {
        const peerIds = this.#getPeerIds(msgId);
        if (peerIds.length > 0) {
            this.record(msgId, peerIds);
        }
        return peerIds;
    }

    /** The late children this page knows, and those the message's stored sends tell. */
    async readPeerIds(msg: ALMessage): Promise<readonly string[]> {
        return [...new Set([...this.getKnownPeerIds(msg.id.msgId), ...await this.#readUnsentPeerIds(msg)])];
    }

    /**
     * The hops the stored receipt expects and no carrier was handed a copy for: every send to them is queued still, or
     * there is none. With the row of a send gone, nobody can read whom it went to, and none proves nothing.
     */
    async #readUnsentPeerIds(msg: ALMessage): Promise<readonly string[]> {
        const { storedMessage, pendingAck } = await this.#dependencies.storedSends.readRepairMessage(
            msg.id.msgId,
            () => undefined
        );
        if (storedMessage === undefined || pendingAck === undefined || isALLogicalReceiptMode(pendingAck.mode)) {
            return [];
        }
        const sends = await Promise.all(storedMessage.sendEffectIds.map((effectId) => this.#readSend(msg, effectId)));
        return pendingAck.expectedPeerIds.filter((peerId) => {
            const sendsToPeer = sends.filter((send) => send?.childPeerId === peerId);
            return sendsToPeer.length === 0 ? !sends.includes(undefined) : sendsToPeer.every((send) => send?.isQueued);
        });
    }

    async #readSend(msg: ALMessage, effectId: string): Promise<RtcStoredSend | undefined> {
        const { storedSends } = this.#dependencies;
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

    #getPeerIds(msgId: string): readonly string[] {
        return [...this.#peerIdsByMsgId.readAt(msgId, this.#dependencies.timers.nowMs()) ?? []];
    }

    #accept(msgId: string, value: ReadonlySet<string>): void {
        this.#peerIdsByMsgId.acceptAt({ key: msgId, value, nowEpochMs: this.#dependencies.timers.nowMs() });
    }
}

import type { ALMessage } from '../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan, ALReceiptMode } from '../al-contracts/al-policy.ts';
import type { Key } from '../queuebox/ResourceEntry.ts';
import type { ALDeliveryReceiptRefusal } from './delivery/al-delivery-failure.ts';
import type { ALOutboundSendAttemptIdentity } from './outbound/admission/al-outbound-admission-store.ts';

export interface ALBufferedOrderedMessageSnapshot {
    readonly trackKey: string;
    readonly seq: number;
    readonly msg: ALMessage;
    readonly plan: ALMessageHandlingPlan;
}

export interface ALOutboundSentMessageSnapshot {
    readonly msgId: string;
    readonly msg: ALMessage;
    readonly outboxKey: Key | null;
    readonly supersedenceKey: string | null;
}

export interface ALOutboundPendingAckSnapshot {
    readonly msgId: string;
    /** Types both peer lists: next-hop ids under `hop` and `subtree`, logical recipient ids under `receiver`. */
    readonly mode: ALReceiptMode;
    readonly expectedPeerIds: readonly string[];
    readonly ackedPeerIds: readonly string[];
    /** Expected recipients that answered they are not in the audience: neither confirmed nor owed a retry. */
    readonly outsideAudiencePeerIds: readonly string[];
    /**
     * Expected peers whose terminal NACK in their own word refused the message, in the order admitted: each neither
     * acked nor outside the audience, one entry per peer, the first refusal standing. A confirmation or an outside
     * answer takes a peer's entry out.
     */
    readonly refusedPeers: readonly ALDeliveryReceiptRefusal[];
    readonly timeoutMs: number;
    readonly maxAttempts: number;
    readonly attempts: number;
    readonly deadlineAtMs: number;
    /**
     * The dispatch that opened the receipt, whose sends its first deadline waits for; null on a row a server's receipt
     * opened, which no timer here retries.
     */
    readonly firstAttempt: ALOutboundSendAttemptIdentity | null;
}

/**
 * The repair attempts each requester has spent on one message, keyed by `toALOutboundRepairRequesterKey`. For a
 * numbered request the count is the highest request number charged, so a request reported by several hops is
 * charged once, and a number past the budget finds it spent, so the count never passes the budget; a request
 * without a number adds one.
 */
export interface ALOutboundRepairAttemptSnapshot {
    readonly msgId: string;
    readonly attemptsByRequester: Readonly<Record<string, number>>;
}

export interface ALOutboundNotYetInSyncRetrySnapshot {
    readonly msgId: string;
    readonly attempts: number;
    readonly pendingEffectId: string;
}

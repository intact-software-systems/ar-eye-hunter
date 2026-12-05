import type { ALNackReason } from '../../al-contracts/al-control.ts';
import type { ALPublicationStageLimit } from '../../al-contracts/publication/al-publication-stage-limits.ts';
import type { ALOrderedTrackRateLimit } from '../outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALStorageUnavailableCause } from '../storage/al-storage-unavailable.ts';
import type { ALVolatileSessionLimit } from '../volatile-budget/al-volatile-session-budget.ts';
import type {
    ALDeliveryAttemptOutcome,
    ALDeliveryRefusalReason,
    ALDeliveryRelayRejection,
    ALDeliverySkippedReason,
    ALDeliveryUnroutableReason
} from './al-delivery-lifecycle.ts';

/** One recipient's terminal NACK in its own word: it refused the message for good, and its part of the receipt ended. */
export interface ALDeliveryReceiptRefusal {
    readonly peerId: string;
    readonly reason: ALNackReason;
}

export type ALDeliveryReceiptExhaustion =
    | Readonly<{ cause: 'budget'; }>
    /**
     * Every refusal that ended the receipt, in the order admitted: each recipient that refused in its own word, or the
     * one peer whose terminal NACK removed the receipt (the trusted server, which ends the whole send).
     */
    | Readonly<{ cause: 'hop-refused'; refusals: readonly ALDeliveryReceiptRefusal[]; }>;

export type ALDeliveryReceiptExhaustedCause = ALDeliveryReceiptExhaustion['cause'];

export type ALDeliveryFailure =
    /**
     * `limit` names the session volatile bound (D179), the publication stage limit (D477) or the ordered track's rate
     * (R1) a `capacity` refusal passed; absent on every other refusal.
     */
    | Readonly<{
        kind: 'refused';
        reason: ALDeliveryRefusalReason;
        limit?: ALVolatileSessionLimit | ALPublicationStageLimit | ALOrderedTrackRateLimit;
    }>
    | Readonly<{ kind: 'relay-rejected'; rejection: ALDeliveryRelayRejection; }>
    | Readonly<{ kind: 'admission-failed'; }>
    | Readonly<{ kind: 'storage-unavailable'; cause: ALStorageUnavailableCause; }>
    | Readonly<{ kind: 'skipped'; reason: ALDeliverySkippedReason; }>
    | Readonly<{ kind: 'unroutable'; reason: ALDeliveryUnroutableReason; }>
    | Readonly<{
        kind: 'attempt-failed';
        outcome: Extract<ALDeliveryAttemptOutcome, 'failed' | 'no-targets'>;
    }>
    | (Readonly<{ kind: 'receipt-exhausted'; }> & ALDeliveryReceiptExhaustion)
    | Readonly<{ kind: 'expired'; }>;

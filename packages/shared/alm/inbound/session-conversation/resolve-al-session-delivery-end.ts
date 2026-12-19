import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundBufferedReleaseReadDto } from '../al-inbound-admission-store.ts';
import type { ALInboundOrderingSkipReason } from './al-inbound-ordering-skip.ts';

/**
 * How a session's ordered copy ends without its delivery: the notice its completion stores in place of it. A copy is
 * handed to the app only while it is deliverable; once claimed, only its completion or the claim's timeout ends it,
 * and a claim that times out ends it unfinished (ruled 2026-12-18: "a message should be "RESERVED", exactly like in
 * Appinbox while being handled. ... A message can not be expired when still RESERVED, unless timeout barrier
 * reached"). A copy a claim may have handed is told unfinished only where the lane deciding knows it: its claim took
 * the row over from a lapsed one, or the lane handed it itself (`ALSessionHandedCopies`). Another tab, this tab after
 * its connection ended, a track that memory evicted, and a copy whose rows ended with no tab running tell it expired or
 * lost: the limits page states each.
 */
export type ALSessionDeliveryEnd = Extract<
    ALInboundOrderingSkipReason,
    'delivery-unfinished' | 'held-message-expired' | 'held-message-lost'
>;

/**
 * Where a claimed copy stands: claimed and not yet handed, or handed and answered by the app's handler, which returned,
 * asked for the copy again, or failed.
 */
export type ALSessionDeliveryStage = 'claimed' | 'returned' | 'retry' | 'failed';

/**
 * A copy the page will not deliver, as far as why it ends: one the app may have been handed, or one it was not, with
 * when its lifetime ends (`toALSessionCopyExpiresAtMs`) and until when the page could deliver it.
 */
export type ALSessionUndeliveredCopy =
    | Readonly<{ handed: true; }>
    | Readonly<{ handed: false; expiresAtMs: number; deliverableUntilMs: number; }>;

/**
 * Why a copy the page will not deliver was not: unfinished where the app may have been handed it; lost where the page
 * could deliver it no longer before its lifetime ended, which a copy that names none always is; else it expired.
 */
export function resolveALSessionUndeliveredReason(copy: ALSessionUndeliveredCopy): ALSessionDeliveryEnd {
    if (copy.handed) {
        return 'delivery-unfinished';
    }
    return copy.deliverableUntilMs < copy.expiresAtMs ? 'held-message-lost' : 'held-message-expired';
}

/**
 * Whether an earlier claim of a copy's row may have handed it to the app, as the claim's own entry says: this claim took
 * the row over from one whose lease lapsed, or the row was reserved before. A reservation released not ready takes its
 * attempt back, so `attempts` counts this claim and each earlier one that ran.
 */
export function isALSessionClaimAfterHanding(claim: Readonly<{ recovered: boolean; attempts: number; }>): boolean {
    return claim.recovered || claim.attempts > 1;
}

/** When a stored copy's lifetime ends, or, for one that names none, never. */
export function toALSessionCopyExpiresAtMs(msg: ALMessage, effective: ALQosEffectivePolicy): number {
    return resolveALMessageExpireAtMs(msg, effective) ?? Number.MAX_SAFE_INTEGER;
}

export interface ALSessionClaimedCopy {
    readonly nowMs: number;
    /** The copy's lifetime, or, for one that names none, the end of the page's retention of it. */
    readonly deliverableUntilMs: number;
    /** When the copy's lifetime ends (`toALSessionCopyExpiresAtMs`). */
    readonly expiresAtMs: number;
    /**
     * Whether an earlier claim may have handed the copy to the app (`isALSessionClaimAfterHanding`), or this lane handed
     * it and no delivery was recorded (`ALSessionHandedCopies`).
     */
    readonly handedBefore: boolean;
    /** When the claim times out; `undefined` for a claim with no lease. */
    readonly leaseUntilMs: number | undefined;
}

/**
 * How a claimed copy ends in its place, or `undefined` where its delivery goes on as planned. Before it is handed, a
 * copy no longer deliverable is told why (`resolveALSessionUndeliveredReason`), handed where an earlier claim may have
 * handed it. Once the app's handler answered, it is told unfinished where the claim timed out first,
 * as the delivery was not recorded in time, or where the handler failed once the copy was no longer deliverable, as no
 * claim may hand it again.
 */
export function resolveALSessionDeliveryEnd(
    copy: ALSessionClaimedCopy,
    stage: ALSessionDeliveryStage
): ALSessionDeliveryEnd | undefined {
    const deliverable = copy.nowMs < copy.deliverableUntilMs;
    if (stage === 'claimed') {
        return deliverable ? undefined : resolveALSessionUndeliveredReason({
            handed: copy.handedBefore,
            expiresAtMs: copy.expiresAtMs,
            deliverableUntilMs: copy.deliverableUntilMs
        });
    }
    const timedOut = copy.leaseUntilMs !== undefined && copy.nowMs >= copy.leaseUntilMs;
    return timedOut || (stage !== 'returned' && !deliverable)
        ? resolveALSessionUndeliveredReason({ handed: true })
        : undefined;
}

/**
 * At a session, how a release row's claim on the slot it owns ends before the copy is handed on; elsewhere, or for a
 * slot another row owns, the release's plan decides.
 */
export function resolveALSessionReleaseEnd(
    input: Readonly<{
        orderingObserver: ALOrderingObserver;
        read: ALInboundBufferedReleaseReadDto;
        effectId: string;
        claim: Readonly<{ deliverableUntilMs: number; handedBefore: boolean; }>;
    }>
): ALSessionDeliveryEnd | undefined {
    const { read, claim } = input;
    if (input.orderingObserver !== 'addressed' || read.snapshot.delivery?.effectId !== input.effectId) {
        return undefined;
    }
    return resolveALSessionDeliveryEnd({
        nowMs: read.nowMs,
        deliverableUntilMs: claim.deliverableUntilMs,
        expiresAtMs: toALSessionCopyExpiresAtMs(read.snapshot.msg, read.snapshot.plan.effective),
        handedBefore: claim.handedBefore,
        leaseUntilMs: undefined
    }, 'claimed');
}

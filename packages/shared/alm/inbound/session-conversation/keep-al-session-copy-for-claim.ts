import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { retryALInboundLostWrite } from '../admission/retry-al-inbound-lost-write.ts';
import type { ALInboundAdmissionStore } from '../al-inbound-admission-store.ts';
import type { ALSessionDeliveryLease } from './compute-al-session-delivery-lease.ts';

/** The claim about to hand a message to the app: its row, when its lease ends, and when the message expires. */
export interface ALSessionClaim {
    readonly effectId: string;
    readonly leaseUntilMs: number | undefined;
    /** `undefined` for a message that names no lifetime. */
    readonly expiresAtMs: number | undefined;
}

export interface ResolveALSessionClaimLeaseInput {
    readonly orderingObserver: ALOrderingObserver;
    readonly msg: ALMessage;
    readonly claim: ALSessionClaim;
}

/**
 * The lease a session's copy must last, where the claim about to hand it to the app ends after the lifetime the copy
 * names; `undefined` for any other copy and on the WS server, which hand it on as they did, with no further turn.
 */
export function resolveALSessionClaimLease(input: ResolveALSessionClaimLeaseInput): ALSessionDeliveryLease | undefined {
    const { msg, claim } = input;
    const trackKey = toALOrderingTrackKey(msg);
    const seq = msg.ordering?.seq;
    if (
        input.orderingObserver !== 'addressed' || trackKey === undefined || seq === undefined ||
        claim.leaseUntilMs === undefined || claim.expiresAtMs === undefined ||
        claim.leaseUntilMs <= claim.expiresAtMs
    ) {
        return undefined;
    }
    return { trackKey, seq, effectId: claim.effectId, untilMs: claim.leaseUntilMs };
}

/**
 * Keeps a session's copy as long as its claim's lease (`computeALSessionDeliveryLeaseMutations`): `kept` once the copy
 * lasts the claim, `retry` when the write is lost each time it is tried.
 */
export async function keepALSessionCopyForClaim(
    admissionStore: Pick<ALInboundAdmissionStore, 'commitDeliveryLease'>,
    lease: ALSessionDeliveryLease
): Promise<'kept' | 'retry'> {
    const written = await retryALInboundLostWrite({
        attempt: () => admissionStore.commitDeliveryLease(lease),
        isLostWrite: (attempt) => attempt === 'conflict'
    });
    return written === 'conflict' ? 'retry' : 'kept';
}

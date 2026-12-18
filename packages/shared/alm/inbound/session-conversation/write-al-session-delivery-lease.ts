import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { retryALInboundLostWrite } from '../admission/retry-al-inbound-lost-write.ts';
import type { ALInboundAdmissionStore } from '../al-inbound-admission-store.ts';
import type { ALSessionDeliveryLease } from './compute-al-session-delivery-lease.ts';

/**
 * The claim about to hand a message to the app: its row, when its lease ends, and when the row ends, and with it the
 * slot the row owns: at the message's lifetime, or at the page's retention for a message that names none.
 */
export interface ALSessionClaim {
    readonly effectId: string;
    readonly leaseUntilMs: number | undefined;
    readonly rowExpiresAtMs: number;
}

export interface ResolveALSessionClaimLeaseInput {
    readonly orderingObserver: ALOrderingObserver;
    readonly msg: ALMessage;
    readonly claim: ALSessionClaim;
}

/**
 * The lease a session's copy must last, where the claim about to hand it to the app ends after the row it claims, and so
 * after the copy's slot; `undefined` for any other copy and on the WS server, which hand it on as they did, with no
 * further turn.
 */
export function resolveALSessionClaimLease(input: ResolveALSessionClaimLeaseInput): ALSessionDeliveryLease | undefined {
    const { msg, claim } = input;
    const trackKey = toALOrderingTrackKey(msg);
    const seq = msg.ordering?.seq;
    if (
        input.orderingObserver !== 'addressed' || trackKey === undefined || seq === undefined ||
        claim.leaseUntilMs === undefined || claim.leaseUntilMs <= claim.rowExpiresAtMs
    ) {
        return undefined;
    }
    return { trackKey, seq, effectId: claim.effectId, untilMs: claim.leaseUntilMs };
}

/**
 * Keeps a session's copy as long as its claim's lease (`computeALSessionDeliveryLeaseMutations`): `kept` once the copy
 * lasts the claim; `retry` where the claimed row no longer owns the copy's slot, so the copy is handed to no one and the
 * delivery decides again, or where the write is lost each time it is tried.
 */
export async function writeALSessionDeliveryLease(
    admissionStore: Pick<ALInboundAdmissionStore, 'commitDeliveryLease'>,
    lease: ALSessionDeliveryLease
): Promise<'kept' | 'retry'> {
    const written = await retryALInboundLostWrite({
        attempt: () => admissionStore.commitDeliveryLease(lease),
        isLostWrite: (attempt) => attempt === 'conflict'
    });
    return written === 'committed' ? 'kept' : 'retry';
}

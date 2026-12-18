import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../../al-runtime-state-snapshots.ts';

/**
 * Whether a stored copy's lifetime has ended. A session keeps the copy's slot one claim longer
 * (`computeALInboundSlotExpiryMs`), only so a claim that holds it can finish and the copy be told: past its lifetime no
 * newer copy of its key replaces it, as when its slot ended at the lifetime.
 */
export function isALBufferedCopyPastLifetime(
    copy: Pick<ALBufferedOrderedMessageSnapshot, 'msg' | 'plan'>,
    nowMs: number
): boolean {
    const expiresAtMs = resolveALMessageExpireAtMs(copy.msg, copy.plan.effective);
    return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

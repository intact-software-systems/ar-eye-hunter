import type { ALControlAcceptance } from '../../../al-contracts/al-control.ts';
import { isALControlIdentityConflict } from '../../delivery/al-control-identity-conflict.ts';
import type { ALInboundControlReplayResult } from './al-inbound-control-admission.ts';

/**
 * What a control's hand-over to its outbound owner states, at ingress and on its replay alike; undefined when none is
 * due. A control the relay refused as admitted before still goes: the owner settles its own copy by it, and the
 * hand-over after that first admission may have been cut off.
 */
export function toALControlHandOverAcceptance(
    admitted: ALInboundControlReplayResult['admitted']
): ALControlAcceptance | undefined {
    if (admitted.kind === 'committed') {
        return admitted.acceptance;
    }
    const isOwnersToSettle = admitted.kind === 'not-handled' ||
        (admitted.kind === 'rejected' && !isALControlIdentityConflict(admitted));
    return isOwnersToSettle ? { handled: false, completedPendingAcks: [] } : undefined;
}

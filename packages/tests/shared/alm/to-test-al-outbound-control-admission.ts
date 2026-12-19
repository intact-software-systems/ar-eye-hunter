import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundControlSource } from '@shared/alm/outbound/compute-al-outbound-control-admission.ts';
import type { ALOutboundControlAdmission } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { ALOutboundControlAdmissionPhases } from '@shared/alm/outbound/control/write-al-outbound-control-admission-diagnostic.ts';
import type { ALOutboundNotYetInSyncRetryPolicy } from '@shared/alm/outbound/repair-budget/compute-al-outbound-not-yet-in-sync-retry.ts';

/**
 * A control a test admits directly, as a repair admission would hand it over, with phases no diagnostic states: a
 * test of the admission's verdict reads none of its timing.
 */
export function toTestALOutboundControlAdmission(
    msg: ALMessage,
    source: ALOutboundControlSource,
    notYetInSyncRetryPolicy: ALOutboundNotYetInSyncRetryPolicy | undefined
): ALOutboundControlAdmission.Input {
    return {
        msg,
        source,
        notYetInSyncRetryPolicy,
        phases: new ALOutboundControlAdmissionPhases({ nowMs: Date.now, getReadOperationCount: () => 0, transactionTimings: undefined })
    };
}

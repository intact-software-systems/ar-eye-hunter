import { isALDeliveryTerminal, type ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import { EDGE_TRIAL_TTL_MS, type EdgeTrialSendRecord } from '../edge-trial-contract.ts';

/**
 * What a sender was told of its message, and when it was told the end. A handle states later facts as well, a receipt
 * that came after the message had failed among them. They change its evidence and never its state, so the first end is
 * the end. A message that expired ended at its deadline, however much later its handle was read.
 */
export function toSendEnd(
    record: EdgeTrialSendRecord,
    lifecycle: ALDeliveryLifecycle,
    nowMs: number
): Pick<EdgeTrialSendRecord, 'state' | 'endedAtMs'> {
    const { state } = lifecycle;
    if (record.endedAtMs !== undefined || !isALDeliveryTerminal(lifecycle)) {
        return { state, endedAtMs: record.endedAtMs };
    }
    return { state, endedAtMs: state === 'expired' ? record.atMs + EDGE_TRIAL_TTL_MS : nowMs };
}

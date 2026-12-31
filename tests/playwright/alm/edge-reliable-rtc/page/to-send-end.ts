import { isALDeliveryTerminal, type ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import { EDGE_TRIAL_TTL_MS, type EdgeTrialHandOver, type EdgeTrialSendRecord } from '../edge-trial-contract.ts';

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

/** An RTC leg that was admitted states its end; one refused at admission leaves an attempt that names the refusal. */
export function toHandOver(
    { audience }: Pick<EdgeTrialSendRecord, 'audience'>,
    { evidence }: ALDeliveryLifecycle
): EdgeTrialHandOver | undefined {
    const { carrierFallback, attempts } = evidence;
    if (carrierFallback !== undefined) {
        const unconfirmed = audience.filter((sessionId) => !evidence.confirmedRecipientPeerIds.includes(sessionId));
        return { atMs: carrierFallback.atMs, reason: carrierFallback.reason, unconfirmed };
    }
    const refused = attempts.find(({ carrier, unroutableReason, refusalReason }) =>
        carrier === 'rtc' && (unroutableReason ?? refusalReason) !== undefined
    );
    return refused && {
        atMs: refused.startedAtMs,
        reason: refused.unroutableReason ?? refused.refusalReason!,
        unconfirmed: audience
    };
}

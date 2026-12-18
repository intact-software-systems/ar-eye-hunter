import type {
    ALInboundAdmittedDelivery,
    ALInboundDeliveryObservation
} from '../../../../packages/shared/alm/inbound/al-inbound-admitted-delivery.ts';
import type { ALPersistedInboundEffect } from '../../../../packages/shared/alm/inbound/al-inbound-work-entry.ts';
import { resolveALInboundStoreDurability } from '../../../../packages/shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import { AppTopics } from '../../../../packages/shared/api/api-config.ts';
import { rtcDelivery } from './rtc-pool-reservation.ts';

// #1194, first 129 successive RTC dequeue gaps on replica A in the natural 45/15/15 incident.
// These include inter-batch gaps. They approximate occupancy rather than measuring handler time.
export const RTC_DISPATCH_GAPS_MS: readonly number[] = [
    49,
    43,
    187,
    50,
    53,
    48,
    56,
    167,
    86,
    58,
    178,
    170,
    570,
    183,
    371,
    213,
    193,
    133,
    195,
    45,
    41,
    22,
    90,
    211,
    133,
    359,
    144,
    213,
    126,
    142,
    58,
    161,
    267,
    414,
    269,
    266,
    376,
    187,
    214,
    136,
    88,
    199,
    85,
    15,
    31,
    81,
    29,
    47,
    59,
    38,
    130,
    25,
    79,
    127,
    323,
    63,
    57,
    19,
    34,
    22,
    31,
    24,
    28,
    22,
    17,
    9,
    6,
    104,
    90,
    19,
    206,
    17,
    509,
    321,
    124,
    206,
    253,
    215,
    199,
    174,
    102,
    387,
    231,
    380,
    125,
    534,
    424,
    634,
    761,
    537,
    527,
    815,
    461,
    758,
    813,
    1590,
    589,
    860,
    499,
    812,
    252,
    822,
    283,
    644,
    1124,
    844,
    779,
    785,
    1035,
    1665,
    0,
    223,
    15,
    257,
    145,
    23,
    26,
    253,
    444,
    650,
    163,
    257,
    228,
    121,
    111,
    51,
    42,
    38,
    62
];

export function isRtcDispatch(
    effect: ALPersistedInboundEffect,
    observed: ALInboundDeliveryObservation | undefined
): observed is ALInboundDeliveryObservation {
    return effect.carrier === 'ws' && effect.payload.kind === 'dispatch-local' &&
        observed?.msg.payload.typeId === AppTopics.rtcSignaling &&
        resolveALInboundStoreDurability(observed.msg) === 'volatile';
}

export function observeRtcDispatch(
    worker: Pick<ALInboundAdmittedDelivery, 'deliver'>,
    mode: 'dispatch-control' | 'sustained',
    write: (line: string) => void
): void {
    const deliver = worker.deliver;
    let count = 0;
    worker.deliver = async function (effect, observed, claim) {
        if (!isRtcDispatch(effect, observed)) {
            return deliver.call(this, effect, observed, claim);
        }

        const { traceId, senderId, msgId } = observed.msg.id;
        const ordinal = ++count;
        const requestedMs = mode === 'sustained' ? RTC_DISPATCH_GAPS_MS[ordinal - 1] ?? 0 : 0;
        const startedAtEpochMs = Date.now();
        const start = performance.now();
        // Status distinguishes returned (including retry) from thrown. Receipt requires separate evidence.
        let status = 'error';
        try {
            const result = await rtcDelivery.run(true, () => deliver.call(this, effect, observed, claim));
            status = 'ok';
            return result;
        }
        finally {
            const returnedAtEpochMs = Date.now();
            const returned = performance.now();
            const remainder = requestedMs - (returned - start);
            if (remainder > 0) {
                await new Promise((resolve) => setTimeout(resolve, Math.ceil(remainder)));
            }
            const end = performance.now();
            const heldMs = remainder > 0 ? end - returned : 0;
            try {
                write(JSON.stringify({
                    type: 'rallar.timing',
                    component: 'rtc-signaling-dispatch',
                    operation: 'deliver',
                    status,
                    durationMs: end - start,
                    atEpochMs: Date.now(),
                    traceId,
                    details: { ordinal, senderId, msgId, startedAtEpochMs, returnedAtEpochMs, requestedMs, heldMs }
                }));
            }
            catch {
                // Missing records fail the experiment separately. Preserve the worker's result or exception.
            }
        }
    };
}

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
const RTC_DISPATCH_GAPS_MS: readonly number[] = [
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

// #1194, concurrent/coordinated PostgreSQL run login75-concurrent.GEG89bko.
// In API A/B/C order, rtc-signaling-dispatch ordinals 1..100, returnedAtEpochMs - startedAtEpochMs.
// Replay occupancy floors only. These intervals exclude inter-dispatch gaps and do not identify the cause.
// dprint-ignore
const LOGIN75_HANDLER_MS: readonly (readonly number[])[] = [
    [
        367, 929, 495, 120, 486, 60, 37, 572, 406, 87,
        203, 782, 28, 245, 53, 26, 351, 91, 39, 34,
        51, 21, 18, 7, 16, 27, 282, 15, 75, 59,
        53, 23, 8, 20, 15, 5, 4, 19, 357, 194,
        67, 302, 181, 1175, 109, 865, 90, 590, 494, 891,
        1160, 866, 483, 672, 128, 128, 61, 316, 81, 142,
        88, 11, 722, 184, 726, 824, 1104, 2135, 391, 493,
        3200, 395, 1510, 1678, 0, 0, 2841, 2, 311, 0,
        0, 177, 878, 2530, 925, 4054, 349, 287, 294, 529,
        696, 710, 244, 1842, 1800, 0, 0, 1598, 1034, 1024
    ],
    [
        345, 50, 21, 25, 315, 28, 273, 124, 82, 40,
        50, 98, 17, 8, 8, 235, 368, 38, 349, 280,
        47, 174, 627, 45, 57, 377, 21, 178, 201, 801,
        77, 466, 1440, 655, 88, 299, 163, 90, 70, 32,
        379, 6, 6, 86, 219, 557, 24, 407, 182, 32,
        20, 18, 587, 598, 42, 6, 168, 127, 64, 998,
        412, 558, 446, 74, 115, 333, 198, 76, 774, 23,
        187, 31, 297, 382, 485, 173, 556, 1022, 3857, 938,
        609, 103, 26, 268, 319, 715, 1521, 1296, 1736, 493,
        1635, 617, 485, 598, 1595, 3360, 1161, 321, 196, 384
    ],
    [
        541, 478, 500, 107, 22, 8, 176, 40, 279, 269,
        38, 25, 730, 179, 35, 239, 39, 276, 176, 48,
        225, 250, 21, 6, 13, 322, 19, 25, 145, 94,
        19, 37, 24, 320, 49, 10, 33, 440, 32, 365,
        180, 316, 216, 257, 399, 259, 230, 505, 40, 407,
        329, 346, 137, 130, 34, 334, 237, 4, 4, 17,
        23, 132, 36, 29, 10, 10, 23, 53, 100, 48,
        74, 94, 14, 11, 15, 19, 6, 105, 31, 71,
        17, 6, 75, 189, 46, 187, 98, 73, 35, 227,
        353, 16, 241, 385, 362, 21, 163, 376, 66, 143
    ]
];

export function readRtcDispatchFloors(env: NodeJS.ProcessEnv, apiUrl: string): readonly number[] {
    const replay = env.RALLAR_BLACK_BOX_DISPATCH_REPLAY;
    const mode = env.RALLAR_BLACK_BOX_SCHEDULING_DELAY;
    if (replay === undefined) {
        return mode === 'sustained' && apiUrl === env.VITE_RALLAR_API_BASE_URL ? RTC_DISPATCH_GAPS_MS : [];
    }

    const replicas = [env.VITE_RALLAR_API_BASE_URL, env.VITE_RALLAR_API_BASE_URL_B, env.VITE_RALLAR_API_BASE_URL_C];
    const index = replicas.indexOf(apiUrl);
    const incompatible = [
        'ANSWER_DELAY',
        'RETRY_REPLAY',
        'RTC_RESERVE',
        'RENEWAL_RESERVE',
        'FORMATION_PRESSURE',
        'GROUP_READ_REPLAY',
        'WRITE_PRESSURE',
        'HEARTBEAT_DELAY',
        'INJECT_CLOSING_FAILURE'
    ];
    if (
        replay !== 'login75' || mode !== 'dispatch-control' || env.RALLAR_BLACK_BOX_CAPTURE_LIVENESS !== 'true' ||
        env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE !== 'concurrent' ||
        (env.RALLAR_BLACK_BOX_SIGNALING_VARIANT ?? 'coordinated') !== 'coordinated' ||
        env.RALLAR_BLACK_BOX_RESTART_C === 'true' ||
        incompatible.some((key) => env['RALLAR_BLACK_BOX_' + key] !== undefined) ||
        index < 0 || new Set(replicas).size !== 3
    ) {
        throw new Error('Dispatch replay requires an isolated login75 concurrent liveness experiment');
    }
    return LOGIN75_HANDLER_MS[index];
}

export function resolveMinimumRtcDispatches(index: number, floors: readonly number[]): number {
    return index === 0 && floors.length === 0 ? RTC_DISPATCH_GAPS_MS.length : floors.length;
}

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
    floors: readonly number[],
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
        const requestedMs = floors[ordinal - 1] ?? 0;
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
